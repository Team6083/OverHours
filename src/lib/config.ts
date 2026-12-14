/**
 * Runtime, server-side configuration.
 *
 * Values are read from `process.env` on each call (not NEXT_PUBLIC_* build-time inlining) so a single
 * container image can be configured per environment. Use this module on the server only: server
 * components read what they need here and pass it down to client components as props.
 */

import { isValidTimeZone } from "./zoned-time";

/** Display name of the organisation running this instance (`ORG_NAME`). Empty when unset. */
export function getOrgName(): string {
  return process.env.ORG_NAME?.trim() ?? "";
}

/**
 * IANA time zone used to interpret the daily auto-lock time and to format exported times: the server
 * process's own zone, set with the standard `TZ` variable (usually UTC in containers when unset).
 */
export function getTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** Audience an Admin API access token must contain (`OIDC_AUDIENCE`, default `AUTH_KEYCLOAK_ID`). */
export function getOidcAudience(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.OIDC_AUDIENCE || env.AUTH_KEYCLOAK_ID || undefined;
}

const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;

/**
 * How many days without a clock-in make a user drop off the all-time leaderboard
 * (`LEADERBOARD_INACTIVE_DAYS`). Returns null (nobody is hidden) when unset; a malformed value is rejected at
 * startup by `validateConfig`.
 */
export function getLeaderboardInactiveDays(env: Record<string, string | undefined> = process.env): number | null {
  const value = env.LEADERBOARD_INACTIVE_DAYS?.trim() ?? "";
  return POSITIVE_INTEGER_PATTERN.test(value) ? parseInt(value, 10) : null;
}

const KIOSK_PIN_SETTINGS = ["both", "clock-in", "clock-out", "none"] as const;
export type KioskPinSetting = (typeof KIOSK_PIN_SETTINGS)[number];

/**
 * When a card from a keyboard-style kiosk reader needs its member's PIN (`KIOSK_PIN_REQUIRED_FOR`): `both` (default),
 * `clock-in`, `clock-out` or `none`. A device's own NFC never asks. A malformed value is rejected at startup by
 * `validateConfig`.
 */
export function getKioskPinRequiredFor(env: Record<string, string | undefined> = process.env): KioskPinSetting {
  const value = env.KIOSK_PIN_REQUIRED_FOR?.trim().toLowerCase() || "both";
  return (KIOSK_PIN_SETTINGS as readonly string[]).includes(value) ? value as KioskPinSetting : "both";
}

/** Which taps the PIN copy should name: `clockIn` or `clockOut` when only one direction asks, `other` for both. */
export function kioskPinWhen(env: Record<string, string | undefined> = process.env): "clockIn" | "clockOut" | "other" {
  const setting = getKioskPinRequiredFor(env);
  return setting === "clock-in" ? "clockIn" : setting === "clock-out" ? "clockOut" : "other";
}

/** Whether a keyboard-style reader's tap in this direction needs the member's PIN. */
export function kioskPinRequired(direction: "clock-in" | "clock-out", env: Record<string, string | undefined> = process.env): boolean {
  const setting = getKioskPinRequiredFor(env);
  return setting === "both" || setting === direction;
}

export type AutoLockConfig = {
  hour: number;
  minute: number;
  timeZone: string;
};

const AUTO_LOCK_TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/**
 * Daily cut-off for clocked-in sessions (`AUTO_LOCK_TIME`, `HH:mm` in `TZ`). A session still clocked in
 * when the cut-off passes is locked as an abnormal clock-out. Returns null (auto-lock disabled) when
 * unset; a malformed value is rejected at startup by `validateConfig`.
 */
export function getAutoLockConfig(): AutoLockConfig | null {
  const match = AUTO_LOCK_TIME_PATTERN.exec(process.env.AUTO_LOCK_TIME?.trim() ?? "");
  if (!match) return null;

  return { hour: parseInt(match[1], 10), minute: parseInt(match[2], 10), timeZone: getTimeZone() };
}

/**
 * Checks the settings this module owns, returning every problem at once (empty when valid), warnings
 * about settings that start but likely do not work as intended, and a one-line summary of the effective
 * values. Called at startup, which exits on errors and logs warnings.
 */
export function validateConfig(env: Record<string, string | undefined> = process.env): { errors: string[]; warnings: string[]; summary: string } {
  const errors: string[] = [];
  const warnings: string[] = [];

  const tz = env.TZ?.trim();
  if (tz && !isValidTimeZone(tz)) {
    errors.push(`TZ "${tz}" is not a valid IANA time zone (e.g. Asia/Taipei)`);
  }

  const autoLockTime = env.AUTO_LOCK_TIME?.trim();
  if (autoLockTime && !AUTO_LOCK_TIME_PATTERN.test(autoLockTime)) {
    errors.push(`AUTO_LOCK_TIME "${autoLockTime}" is not a time of day (expected HH:mm, e.g. 23:00)`);
  }

  const inactiveDays = env.LEADERBOARD_INACTIVE_DAYS?.trim();
  if (inactiveDays && !POSITIVE_INTEGER_PATTERN.test(inactiveDays)) {
    errors.push(`LEADERBOARD_INACTIVE_DAYS "${inactiveDays}" is not a whole number of days (expected e.g. 90)`);
  }

  // A typo must not silently drop the PIN check, so anything but the four values stops startup.
  const kioskPin = env.KIOSK_PIN_REQUIRED_FOR?.trim();
  if (kioskPin && !(KIOSK_PIN_SETTINGS as readonly string[]).includes(kioskPin.toLowerCase())) {
    errors.push(`KIOSK_PIN_REQUIRED_FOR "${kioskPin}" is not one of ${KIOSK_PIN_SETTINGS.join(", ")}`);
  }

  // CRON_SECRET exists so the scheduler holds nothing that can change data; the same value as
  // ADMIN_API_KEY would hand it the full Admin API again.
  const cronSecret = env.CRON_SECRET;
  if (cronSecret && cronSecret === env.ADMIN_API_KEY) {
    errors.push("CRON_SECRET must differ from ADMIN_API_KEY");
  }

  if (env.AUTH_KEYCLOAK_ISSUER && !getOidcAudience(env)) {
    errors.push("OIDC_AUDIENCE or AUTH_KEYCLOAK_ID must be set to accept Admin API tokens");
  }

  if (autoLockTime && !cronSecret) {
    warnings.push("AUTO_LOCK_TIME is set but CRON_SECRET is not: the auto-lock endpoint answers 503, so sessions nobody clocks out of are never locked");
  }

  const timeZone = tz || getTimeZone();
  const summary = `config: TZ=${timeZone}${tz ? "" : " (unset)"} AUTO_LOCK_TIME=${autoLockTime || "off"} LEADERBOARD_INACTIVE_DAYS=${inactiveDays || "off"} KIOSK_PIN_REQUIRED_FOR=${getKioskPinRequiredFor(env)}`;

  return { errors, warnings, summary };
}
