import { randomBytes } from "crypto";

// No 0/O or 1/I, so a code read off a screen can be typed back without mix-ups.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A 6-character code someone can type by hand, about a billion possibilities; for requests that expire in minutes. */
export function shortCode(): string {
  return Array.from(randomBytes(6), byte => ALPHABET[byte % ALPHABET.length]).join("");
}

/** A typed code as stored: uppercase, without spaces or dashes. */
export const normalizeCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, "");
