/**
 * A card UID as readers report it (hex, any case, optionally split by spaces, colons or dashes) turned into
 * uppercase hex, or null when it isn't 4–10 bytes of hex. Many USB readers type the number in decimal instead, so
 * 8–20 digits are kept as they are; the same reader always gives the same card the same number.
 */
export function normalizeUid(raw: string): string | null {
  const hex = raw.trim().replace(/[\s:-]/g, "").toUpperCase();
  return /^([0-9A-F]{2}){4,10}$/.test(hex) || /^\d{8,20}$/.test(hex) ? hex : null;
}

/** How long the code for an unbound card can be used. */
export const BIND_MS = 10 * 60 * 1000;

/** Shows only the end of a UID, enough to tell cards apart without printing the whole number. */
export const maskUid = (uid: string) => `••••${uid.slice(-4)}`;
