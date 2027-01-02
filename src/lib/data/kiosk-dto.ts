import "server-only";
import { createHash, randomBytes } from "crypto";
import { cookies } from "next/headers";

import { auth, Role } from "@/auth";
import prisma from "../prisma";
import { shortCode } from "../short-code";
import { LocalizedNames, parseLocalizedNames } from "../team-names";
import { getTeamAncestors } from "../team-tree";
import { getLeaderboard } from "./leaderboard-dto";

export const KIOSK_COOKIE = "overhours-kiosk";
export const KIOSK_DEVICE_DAYS = 90;
/** Someone's own phone is approved for a day at a time, since it leaves with them. */
export const PERSONAL_DEVICE_DAYS = 1;
const deviceDays = (userId: string | null) => (userId ? PERSONAL_DEVICE_DAYS : KIOSK_DEVICE_DAYS);
const PAIR_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

async function deviceToken() {
  return (await cookies()).get(KIOSK_COOKIE)?.value;
}

/** The approved, unexpired and unrevoked device this request comes from, if any, whoever is signed in. */
async function approvedDevice(now: Date) {
  const token = await deviceToken();
  if (!token) return null;

  const device = await prisma.kioskDevice.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, name: true, expiresAt: true, revokedAt: true, userId: true },
  });
  return !device || device.revokedAt || device.expiresAt <= now ? null : device;
}

/** Whether the owner of this approved phone is signed in on it and may still tap cards. */
async function ownerPresent(device: { userId: string | null }) {
  if (!device.userId) return true;
  const session = await auth();
  return session?.user.id === device.userId && session.user.canTapCards;
}

/** The device this request comes from, if it may read cards now. Someone's own phone needs its owner signed in on it. */
export async function currentDevice(now = new Date()) {
  const device = await approvedDevice(now);
  if (!device || !(await ownerPresent(device))) return null;

  await prisma.kioskDevice.update({ where: { id: device.id }, data: { lastSeenAt: now } });
  return device;
}

/** Whether this request comes from a kiosk: a device an admin approved. */
export async function isKioskRequest(now = new Date()): Promise<boolean> {
  return (await currentDevice(now)) !== null;
}

/**
 * Starts pairing on a device that isn't a kiosk: a new secret goes in its cookie, and the code goes in its QR code.
 * Signed in with an account that may tap cards, it becomes that account's own reader.
 */
export async function startPairing(now = new Date()): Promise<string> {
  const session = await auth();
  const userId = session?.user.canTapCards ? session.user.id : undefined;
  const token = randomBytes(32).toString("base64url");
  const code = shortCode();

  await prisma.kioskPairRequest.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - PAIR_MS) } } });
  await prisma.kioskPairRequest.create({ data: { code, tokenHash: hashToken(token), userId } });

  (await cookies()).set(KIOSK_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.AUTH_URL?.startsWith("https://") ?? false,
    path: "/",
    maxAge: 400 * 24 * 60 * 60,
  });
  return code;
}

/**
 * If this is someone's approved phone that can't read cards right now, whose it is and whether anyone is signed in on
 * it (someone else, or the owner without the right to tap cards any more). It shouldn't start pairing again, which
 * would drop its approval.
 */
export async function blockedPersonalDevice(now = new Date()): Promise<{ owner: string; signedIn: boolean } | null> {
  const device = await approvedDevice(now);
  if (!device?.userId || await ownerPresent(device)) return null;
  return { owner: await userName(device.userId), signedIn: !!(await auth()) };
}

/** Whether this device was approved and has run out of time without being revoked; an admin can still renew it. */
export async function isDeviceExpired(now = new Date()): Promise<boolean> {
  const token = await deviceToken();
  if (!token) return false;
  const device = await prisma.kioskDevice.findUnique({ where: { tokenHash: hashToken(token) }, select: { expiresAt: true, revokedAt: true } });
  return !!device && !device.revokedAt && device.expiresAt <= now;
}

/** Where this device's pairing stands, for the kiosk to poll. */
export async function pairingState(now = new Date()): Promise<"waiting" | "approved" | "expired"> {
  if (await approvedDevice(now)) return "approved";

  const token = await deviceToken();
  if (!token) return "expired";
  const request = await prisma.kioskPairRequest.findUnique({ where: { tokenHash: hashToken(token) }, select: { createdAt: true } });
  return request && request.createdAt.getTime() > now.getTime() - PAIR_MS ? "waiting" : "expired";
}

async function requireAdmin() {
  const session = await auth();
  if (!session) throw new Error("Unauthorized");
  if (session.user.role !== Role.ADMIN) throw new Error("Forbidden");
  return session;
}

/** The pairing request behind `code` if an admin can still approve it, with the owner's name for someone's own phone. */
export async function getActivePairRequest(code: string, now = new Date()): Promise<{ owner: string | null } | null> {
  await requireAdmin();
  const request = await prisma.kioskPairRequest.findUnique({ where: { code }, select: { createdAt: true, userId: true } });
  if (!request || request.createdAt.getTime() <= now.getTime() - PAIR_MS) return null;
  return { owner: request.userId ? await userName(request.userId) : null };
}

async function userName(id: string) {
  return (await prisma.user.findUnique({ where: { id }, select: { name: true } }))?.name ?? id;
}

/** Makes the device behind `code` a kiosk for `KIOSK_DEVICE_DAYS` days, or someone's own phone for `PERSONAL_DEVICE_DAYS`. False when the code has expired or was used. */
export async function approvePairing(code: string, name: string, now = new Date()): Promise<boolean> {
  const session = await requireAdmin();

  return prisma.$transaction(async tx => {
    const request = await tx.kioskPairRequest.findUnique({ where: { code } });
    if (!request || request.createdAt.getTime() <= now.getTime() - PAIR_MS) return false;

    await tx.kioskDevice.create({
      data: {
        name,
        approvedBy: session.user.name ?? session.user.email ?? "",
        tokenHash: request.tokenHash,
        userId: request.userId,
        expiresAt: new Date(now.getTime() + deviceDays(request.userId) * DAY_MS),
        // Stored as null, not left out, so `revokedAt: null` filters match it on MongoDB.
        revokedAt: null,
      },
    });
    await tx.kioskPairRequest.delete({ where: { id: request.id } });
    return true;
  });
}

export type DrawTeamDTO = { id: string; name: string; localizedNames: LocalizedNames; parentTeamId?: string };

/**
 * `inTime`: since when they are clocked in, or null.
 * `outTime`: when they last clocked out, or null.
 * `rank`: their place on the all-time leaderboard, as on the home page.
 * `drawTeams`: the teams they can be drawn from, those above their own included; null when a team leaves them out.
 */
export type KioskMemberDTO = { id: string; name: string; image: string | null; inTime: Date | null; outTime: Date | null; rank?: number; drawTeams: DrawTeamDTO[] | null };

const SHOWN_MEMBERS = 35;
const LATELY_MS = 30 * DAY_MS;

const lastCame = (since?: Date) =>
  prisma.timeLog.groupBy({ by: ["userId"], where: { inTime: { gte: since } }, _max: { inTime: true, outTime: true }, orderBy: { _max: { inTime: "desc" } }, take: SHOWN_MEMBERS });

const EVER_CAME_MS = 5 * 60 * 1000;
let everCameCache: { at: number; logs: Awaited<ReturnType<typeof lastCame>> } | undefined;

/** Reads every log, so it is kept for a few minutes: only a quiet month needs it, and anyone newer is in `lastCame`. */
async function everCame(now: Date) {
  if (!everCameCache || now.getTime() - everCameCache.at > EVER_CAME_MS) everCameCache = { at: now.getTime(), logs: await lastCame() };
  return everCameCache.logs;
}

/** Everyone who is clocked in now, and those who came last until there are `SHOWN_MEMBERS`, for a kiosk's idle screen. */
export async function getKioskMembers(now = new Date()): Promise<KioskMemberDTO[]> {
  if (!(await isKioskRequest(now))) throw new Error("Unauthorized");
  const [open, lately] = await Promise.all([
    prisma.timeLog.findMany({ where: { status: "CurrentlyIn" }, select: { userId: true, inTime: true } }),
    lastCame(new Date(now.getTime() - LATELY_MS)),
  ]);
  const latelyIds = new Set(lately.map(log => log.userId));
  const recent = lately.length < SHOWN_MEMBERS ? [...lately, ...(await everCame(now)).filter(log => !latelyIds.has(log.userId))] : lately;
  const inTimes = new Map(open.map(log => [log.userId, log.inTime]));
  const outTimes = new Map(recent.map(log => [log.userId, log._max.outTime]));
  const ids = [...new Set([...inTimes.keys(), ...recent.map(log => log.userId)])].slice(0, Math.max(SHOWN_MEMBERS, inTimes.size));
  if (ids.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, image: true, teamIds: true },
    orderBy: { name: "asc" },
  });
  const [ranking, teams] = await Promise.all([
    allTimeRanking(now),
    prisma.team.findMany({ select: { id: true, name: true, localizedNames: true, parentTeamId: true, skipDraws: true }, orderBy: { name: "asc" } }),
  ]);
  const tree = teams.map(team => ({ ...team, parentTeamId: team.parentTeamId ?? undefined }));
  return users.map(({ teamIds, ...user }) => {
    const place = ranking.indexOf(user.id);
    const memberOf = new Set(teamIds.flatMap(teamId => [teamId, ...getTeamAncestors(tree, teamId).map(team => team.id)]));
    const mine = tree.filter(team => memberOf.has(team.id));
    return {
      ...user,
      inTime: inTimes.get(user.id) ?? null,
      outTime: outTimes.get(user.id) ?? null,
      rank: place >= 0 ? place + 1 : undefined,
      drawTeams: mine.some(team => team.skipDraws)
        ? null
        : mine.map(({ id, name, localizedNames, parentTeamId }) => ({ id, name, localizedNames: parseLocalizedNames(localizedNames), parentTeamId })),
    };
  });
}

const RANKING_MS = 5 * 60 * 1000;
let rankingCache: { at: number; ids: string[] } | undefined;

/** User ids by all-time hours, most first; kept for a few minutes since every kiosk polls for it. */
async function allTimeRanking(now: Date): Promise<string[]> {
  if (!rankingCache || now.getTime() - rankingCache.at > RANKING_MS) {
    // The home page's all-time leaderboard, so users hidden there as inactive get no rank here either.
    const ids = (await getLeaderboard()).map(entry => entry.id);
    rankingCache = { at: now.getTime(), ids };
  }
  return rankingCache.ids;
}

export type KioskDeviceDTO = {
  id: string;
  name: string;
  approvedBy: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastSeenAt: Date | null;
  /** The owner's name, for someone's own phone. */
  owner: string | null;
};

export async function getKioskDevices(): Promise<KioskDeviceDTO[]> {
  await requireAdmin();
  const devices = await prisma.kioskDevice.findMany({
    select: { id: true, name: true, approvedBy: true, createdAt: true, expiresAt: true, revokedAt: true, lastSeenAt: true, userId: true },
    orderBy: { createdAt: "desc" },
  });
  return Promise.all(devices.map(async ({ userId, ...device }) => ({ ...device, owner: userId ? await userName(userId) : null })));
}

/** Stops a device working as a kiosk at once; its next tap is refused and it shows a new QR code. */
export async function revokeKioskDevice(id: string, now = new Date()): Promise<void> {
  await requireAdmin();
  await prisma.kioskDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
}

/** Gives a device that wasn't revoked another `KIOSK_DEVICE_DAYS` days from now, or a day for someone's own phone. */
export async function renewKioskDevice(id: string, now = new Date()): Promise<void> {
  await requireAdmin();
  const device = await prisma.kioskDevice.findUnique({ where: { id }, select: { userId: true } });
  if (!device) return;
  await prisma.kioskDevice.updateMany({
    where: { id, revokedAt: null },
    data: { expiresAt: new Date(now.getTime() + deviceDays(device.userId) * DAY_MS) },
  });
}

export async function deleteKioskDevice(id: string): Promise<void> {
  await requireAdmin();
  await prisma.kioskDevice.deleteMany({ where: { id } });
}
