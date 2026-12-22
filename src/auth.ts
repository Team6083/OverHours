import { createRemoteJWKSet, decodeJwt, jwtVerify } from "jose";
import memoize from "memoize";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import NextAuth, { DefaultSession, Profile } from "next-auth";
import { DefaultJWT, getToken, JWT } from "next-auth/jwt";
import Keycloak from "next-auth/providers/keycloak";

import { memberDisplayName } from "@team6083/ui";

import { rolesForScope, rolesGrantScope } from "./lib/api-scopes";
import { describeError, describeErrorDescription, INVALID_TOKEN_ERROR_CODES, isVerifyGraceExpired, parseVerifyGraceSec } from "./lib/auth-errors";
import { evaluateAccess, extractRoles, parseAdminRoles, parseCommaList, parseTokenAlgorithms } from "./lib/auth-roles";
import { syncUserRoleTeams } from "./lib/data/team-role-sync";
import { linkProviderAccount } from "./lib/data/user-account";
import prisma from "./lib/prisma";

export enum Role {
  ADMIN = "admin",
  USER = "user",
}

declare module "next-auth" {
  interface Session {
    user: {
      role: Role;
      // May report card taps from the /kiosk page (an admin role, or a role in API_ROLES_CARDS_TAP).
      canTapCards: boolean;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT extends DefaultJWT {
    userId: string;
    role: string;
    canTapCards?: boolean;
    // Whether `role` was derived from a signature-verified access token (false for sessions issued
    // before roles were verified, which get re-evaluated on their next use).
    rolesVerified?: boolean;
    // Unix seconds of the first transient verification failure since the last success.
    verifyFailedSince?: number;

    accessToken: string;
    accessTokenExpiresAt: number;
    refreshToken?: string;
    idToken?: string;
  }
}

// Optional legacy setting: dot-separated path into the access token payload of the roles array.
// When set it REPLACES the default realm + client role lookup (as before ADMIN_ROLES existed).
const LEGACY_ROLES_CLAIM_PATH = process.env.AUTH_KEYCLOAK_ROLES_CLAIM || undefined;

const TOKEN_ALGORITHMS = parseTokenAlgorithms(process.env.AUTH_KEYCLOAK_ALGORITHMS);

// Fail loudly once at startup if ADMIN_ROLES is set but unusable (it then falls back to the default).
if (process.env.ADMIN_ROLES && parseCommaList(process.env.ADMIN_ROLES).length === 0) {
  console.warn(`ADMIN_ROLES is set but contains no roles, falling back to "${parseAdminRoles(undefined).join(",")}"`);
}

// After a transient verification failure, skip verification for this long (per process) so every
// request does not wait on the JWKS endpoint.
const VERIFY_RETRY_BACKOFF_MS = 30 * 1000;
// How long a session may keep its previous role while verification keeps failing transiently; after
// that the failure is treated like an invalid token (roles dropped, ALLOWED_ROLES enforced).
const VERIFY_GRACE_SEC = parseVerifyGraceSec(process.env.AUTH_KEYCLOAK_VERIFY_GRACE_SEC);
let verifyBackoffUntil = 0;

const CLOCK_TOLERANCE_SEC = 10;

const keycloakIssuer = () => process.env.AUTH_KEYCLOAK_ISSUER!;

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

class InvalidAccessTokenError extends Error {
  code = "ACCESS_TOKEN_AZP_MISMATCH";
}

/**
 * Verifies the access token (signature via the issuer's JWKS, `iss`, `exp`, and `azp` equal to our
 * client id) and returns the user's roles. Throws if verification fails.
 */
async function getVerifiedRoles(accessToken: string): Promise<string[]> {
  jwks ??= createRemoteJWKSet(new URL(`${keycloakIssuer()}/protocol/openid-connect/certs`));

  const { payload } = await jwtVerify(accessToken, jwks, {
    issuer: keycloakIssuer(),
    algorithms: TOKEN_ALGORITHMS,
    clockTolerance: CLOCK_TOLERANCE_SEC,
  });
  if (payload.azp !== process.env.AUTH_KEYCLOAK_ID) {
    throw new InvalidAccessTokenError("Access token was not issued to this client (azp mismatch)");
  }

  return extractRoles(payload, LEGACY_ROLES_CLAIM_PATH);
}

type Access = {
  role: Role;
  allowed: boolean;
  canTapCards: boolean;
  // Roles from a verified token; absent when the token was rejected, so teams are left alone.
  verifiedRoles?: string[];
};

function accessFromRoles(roles: string[]): Access {
  const adminRoles = parseAdminRoles(process.env.ADMIN_ROLES);
  const { isAdmin, allowed } = evaluateAccess(roles, adminRoles, parseCommaList(process.env.ALLOWED_ROLES));
  const canTapCards = rolesGrantScope(roles, adminRoles, rolesForScope("cards:tap", process.env));
  return { role: isAdmin ? Role.ADMIN : Role.USER, allowed, canTapCards };
}

/**
 * Resolves the app role and whether the user may use the app at all.
 * An invalid token fails closed (no roles). Returns null when verification could not be performed
 * (e.g. Keycloak unreachable), in which case callers must keep the previous state and retry later.
 */
async function resolveAccess(accessToken: string): Promise<Access | null> {
  if (Date.now() < verifyBackoffUntil) {
    return null;
  }

  try {
    const roles = await getVerifiedRoles(accessToken);
    return { ...accessFromRoles(roles), verifiedRoles: roles };
  } catch (error) {
    const code = describeError(error);
    if (INVALID_TOKEN_ERROR_CODES.has(code)) {
      console.error(`Access token rejected (${code}), treating user as having no roles`);
      return accessFromRoles([]);
    }

    verifyBackoffUntil = Date.now() + VERIFY_RETRY_BACKOFF_MS;
    console.error(`Could not verify access token (${code}), keeping previous roles`);
    return null;
  }
}

/**
 * Joins and leaves teams by role (Team.autoJoinRoles) from verified roles, at sign-in and on every access
 * token refresh. A failure is logged and does not affect the session; the next refresh tries again.
 */
async function syncRoleTeams(userId: string, roles: string[] | undefined) {
  if (!roles) return;

  try {
    await syncUserRoleTeams(userId, roles);
  } catch (error) {
    console.error(`Could not sync teams from roles for user ${userId}`, describeError(error));
  }
}

function getNameFromProfile(profile: Profile): string | undefined {
  const namePreference = profile.name_preference === "nickname" ? "nickname" : (
    profile.name_preference === "full_name" ? "full_name" : undefined
  );

  const nameOrderPreference = profile.name_order_preference === "family_given" ? "family_given" : (
    profile.name_order_preference === "given_family" ? "given_family" : undefined
  );

  return memberDisplayName({
    ...profile,
    name: profile.name ?? undefined,
    given_name: profile.given_name ?? undefined,
    family_name: profile.family_name ?? undefined,
    middle_name: profile.middle_name ?? undefined,
    nickname: profile.nickname ?? undefined,
    name_preference: namePreference,
    name_order_preference: nameOrderPreference,
  });
}

/**
 * Copies the user's profile as stored in the DB into the token, so the session shows the same name, email
 * and image as the rest of the app instead of the provider's claims. Runs at sign-in and on every access
 * token refresh, so admin edits show up within one refresh. A failure keeps the previous values.
 */
async function syncTokenProfile(token: JWT) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: token.userId },
      select: { name: true, email: true, image: true },
    });
    if (!user) return;

    token.name = user.name;
    token.email = user.email;
    token.picture = user.image;
  } catch (error) {
    console.error(`Could not load profile for user ${token.userId}`, describeError(error));
  }
}

/** Seconds until the (Keycloak, JWT-shaped) refresh token expires, or "unknown" if it has no readable `exp`. */
function refreshTokenRemaining(refreshToken: string): string {
  try {
    const { exp } = decodeJwt(refreshToken);
    return typeof exp === "number" ? `${exp - Math.floor(Date.now() / 1000)}s` : "unknown";
  } catch {
    return "unknown";
  }
}

const refreshAccessToken = memoize(async (refreshToken: string) => {
  const response = await fetch(`${process.env.AUTH_KEYCLOAK_ISSUER}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: process.env.AUTH_KEYCLOAK_ID!,
      client_secret: process.env.AUTH_KEYCLOAK_SECRET!,
      refresh_token: refreshToken,
    }),
  });

  const tokensOrError = await response.json();
  if (!response.ok) throw tokensOrError;

  return tokensOrError;
}, {
  maxAge: 5 * 1000, // 5 seconds
});

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [Keycloak],
  callbacks: {
    signIn: async ({ user, account, profile }) => {
      if (account?.provider !== 'keycloak' || !profile?.email_verified) {
        return '/auth/error?error=EmailNotVerified';
      }

      if (!account.access_token) {
        return '/auth/error?error=MissingRole';
      }

      const access = await resolveAccess(account.access_token);
      if (!access) {
        return '/auth/error?error=VerificationUnavailable';
      }
      if (!access.allowed) {
        return '/auth/error?error=MissingRole';
      }

      if (typeof profile.iss !== 'string' || !account.providerAccountId || !user.email) {
        throw new Error('Missing issuer, subject or email');
      }

      const linked = await linkProviderAccount({
        provider: account.provider,
        subject: account.providerAccountId,
        issuer: profile.iss,
        email: user.email,
        name: getNameFromProfile(profile) || 'Unknown User',
        image: profile.picture || user.image || null,
      });
      if (!linked.ok) {
        return `/auth/error?error=${linked.error}`;
      }

      // Without an adapter Auth.js passes this same object to the jwt callback, which reads the id.
      user.id = linked.userId;

      return true;
    },
    async jwt({
      token, user, account, trigger,
    }) {
      if (trigger === 'signIn') {
        if (account?.provider !== 'keycloak') {
          throw new Error('Unsupported account provider');
        }

        if (!account.access_token || !account.expires_at) {
          throw new Error('Missing access token or expiration time');
        }

        // Set by the signIn callback, which linked (or created) the user. The provider fills `id` with
        // `sub` before that, so still seeing it means the user id was never set.
        if (!user.id || user.id === account.providerAccountId) {
          throw new Error('Signed-in account is not linked to a user');
        }
        token.userId = user.id;

        token.accessToken = account.access_token;
        token.accessTokenExpiresAt = account.expires_at;
        token.refreshToken = account.refresh_token;
        token.idToken = account.id_token;
        token.rolesVerified = false;
      }

      let accessTokenChanged = !token.rolesVerified;

      if (token.accessTokenExpiresAt && Date.now() / 1000 > token.accessTokenExpiresAt) {
        // Access token has expired

        if (!token.refreshToken) {
          console.warn(`Ending session for user ${token.userId}: access token expired and there is no refresh token`);
          return null;
        }

        // Refresh the access token
        const { refreshToken } = token;
        try {
          const tokensOrError = await refreshAccessToken(refreshToken);

          token.accessToken = tokensOrError.access_token;
          token.accessTokenExpiresAt = Math.floor(Date.now() / 1000 + tokensOrError.expires_in);
          token.refreshToken = tokensOrError.refresh_token || token.refreshToken;
          token.idToken = tokensOrError.id_token || token.idToken;
          token.rolesVerified = false;
          accessTokenChanged = true;
        } catch (error) {
          if (typeof error === 'object' && error !== null && 'error' in error && error.error === 'invalid_grant') {
            console.warn(
              `Ending session for user ${token.userId}: refresh token rejected (invalid_grant: ${describeErrorDescription(error)}, ` +
              `refresh token expires in ${refreshTokenRemaining(refreshToken)}, ` +
              `access token expired ${Math.floor(Date.now() / 1000 - token.accessTokenExpiresAt)}s ago)`,
            );
            return null;
          }

          console.error(
            "Error refreshing access_token",
            describeError(error),
            describeErrorDescription(error),
          );
        }
      }

      // Roles only change with the access token, so verify and re-derive them only when it is new
      // (sign-in, refresh) or the session predates verified roles.
      if (accessTokenChanged) {
        await syncTokenProfile(token);

        let access = await resolveAccess(token.accessToken);
        if (!access) {
          const nowSec = Math.floor(Date.now() / 1000);
          token.verifyFailedSince ??= nowSec;
          if (isVerifyGraceExpired(nowSec, token.verifyFailedSince, VERIFY_GRACE_SEC)) {
            // Unverifiable for too long: stop trusting the previous role.
            access = accessFromRoles([]);
          }
        }

        if (access) {
          if (!access.allowed) {
            // Lost the role required by ALLOWED_ROLES: end the session.
            console.warn(`Ending session for user ${token.userId}: user no longer has a role required by ALLOWED_ROLES`);
            return null;
          }

          token.role = access.role;
          token.canTapCards = access.canTapCards;
          token.rolesVerified = true;
          delete token.verifyFailedSince;

          await syncRoleTeams(token.userId, access.verifiedRoles);
        } else {
          // Verification unavailable: keep the previous role (least privilege if there is none) and
          // leave rolesVerified false so the next callback retries.
          token.role ??= Role.USER;
          token.canTapCards ??= false;
        }
      }

      return token;
    },
    session({ session, token }) {
      if ('userId' in token && typeof token.userId === 'string') {
        session.user.id = token.userId;

        if ('role' in token && typeof token.role === 'string' && token.role === 'admin') {
          session.user.role = Role.ADMIN;
        } else {
          session.user.role = Role.USER;
        }
        session.user.canTapCards = token.canTapCards === true;
      }
      return session;
    },
  },
});

/**
 * Signs out of Auth.js (clearing the session cookie if there is one) and then ends the Keycloak SSO
 * session by redirecting to Keycloak's end_session endpoint, which sends the browser back to the app.
 * Also works when no Auth.js session exists, e.g. from the error page after a refused sign-in.
 * Requires the app origin to be a valid post logout redirect URI of the Keycloak client.
 * Must only be called from a POST (server action) so that links cannot log users out.
 */
export async function signOutAndEndKeycloakSession(): Promise<never> {
  const requestHeaders = await headers();
  const forwardedProto = requestHeaders.get("x-forwarded-proto")?.split(",")[0];
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
  const origin = process.env.AUTH_URL
    ? new URL(process.env.AUTH_URL).origin
    : `${forwardedProto ?? "http"}://${host}`;

  // The session cookie is named (and used as the JWT salt) differently depending on whether it is secure.
  const secureCookie = origin.startsWith("https:");
  const salt = secureCookie ? "__Secure-authjs.session-token" : "authjs.session-token";
  const token = await getToken({
    req: { headers: requestHeaders },
    secret: process.env.AUTH_SECRET,
    secureCookie,
    salt,
  });

  await signOut({ redirect: false });

  const logoutUrl = new URL(`${keycloakIssuer()}/protocol/openid-connect/logout`);
  logoutUrl.searchParams.set("post_logout_redirect_uri", origin);
  if (typeof token?.idToken === "string") {
    logoutUrl.searchParams.set("id_token_hint", token.idToken);
  } else {
    // No session or id token (e.g. sign-in was refused so no session exists, or the session predates
    // id token storage): Keycloak accepts client_id instead and asks the user to confirm the logout.
    logoutUrl.searchParams.set("client_id", process.env.AUTH_KEYCLOAK_ID!);
  }

  redirect(logoutUrl.toString());
}
