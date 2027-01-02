"use server";
import { headers } from "next/headers";

import { maskUid, normalizeUid } from "@/lib/cards";
import { isCurrentBindCode, tapCard } from "@/lib/data/card-dto";
import { currentDevice, getKioskMembers, KioskMemberDTO, pairingState, startPairing } from "@/lib/data/kiosk-dto";

export type KioskTap =
  | { result: "clockedIn"; name: string; at?: Date }
  | { result: "clockedOut"; name: string; at?: Date; seconds?: number }
  | { result: "locked" | "tooShort" | "pinRequired" | "noPin" | "wrongPin" | "pinLocked"; name: string }
  | { result: "unbound"; card: string; code: string; bindUrl: string; msLeft: number }
  | { result: "invalid" | "forbidden" | "failed" };

async function publicOrigin(): Promise<string> {
  const configured = process.env.AUTH_URL?.replace(/\/+$/, "");
  if (configured) return configured;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  return `${h.get("x-forwarded-proto") ?? "http"}://${host}`;
}

/**
 * A card read on the /kiosk page, by an account that may tap cards or an approved device. A card from a keyboard-style
 * reader (`source: "keyboard"`) also needs its user's PIN: `pin` is null until they entered it.
 */
export async function kioskTap(raw: string, source: "nfc" | "keyboard" = "keyboard", pin: string | null = null): Promise<KioskTap> {
  const device = await currentDevice();
  if (!device) return { result: "forbidden" };

  const uid = normalizeUid(raw);
  if (!uid) return { result: "invalid" };

  try {
    const now = new Date();
    const tap = await tapCard(uid, now, source === "keyboard" ? pin : undefined, device.name);
    if (tap.result === "unbound") {
      const bindUrl = `${await publicOrigin()}/cards/bind?code=${tap.code}`;
      return { result: "unbound", card: maskUid(uid), code: tap.code, bindUrl, msLeft: tap.expiresAt.getTime() - now.getTime() };
    }
    if (tap.result === "clockedIn") return { result: tap.result, name: tap.user.name, at: tap.inTime };
    if (tap.result === "clockedOut") {
      const seconds = tap.inTime && tap.outTime ? Math.round((tap.outTime.getTime() - tap.inTime.getTime()) / 1000) : undefined;
      return { result: tap.result, name: tap.user.name, at: tap.outTime, seconds };
    }
    return { result: tap.result, name: tap.user.name };
  } catch (error) {
    console.error("Kiosk tap failed", error);
    return { result: "failed" };
  }
}

/** Whether the QR code on the kiosk can still be used; it can't once someone linked the card with it. */
export async function kioskBindCodeActive(code: string): Promise<boolean> {
  try {
    return await isCurrentBindCode(code);
  } catch {
    return false;
  }
}

/** Starts pairing this device as a kiosk; returns the code, and the link for the QR code an admin scans. */
export async function kioskStartPairing(): Promise<{ code: string; url: string }> {
  const code = await startPairing();
  return { code, url: `${await publicOrigin()}/kiosk/approve?code=${code}` };
}

/** Who is clocked in now or was lately; null when it couldn't be read, or this device isn't a kiosk any more. */
export async function kioskMembers(): Promise<KioskMemberDTO[] | null> {
  try {
    return await getKioskMembers();
  } catch {
    return null;
  }
}

export async function kioskPairingState() {
  return pairingState();
}
