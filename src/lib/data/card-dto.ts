import "server-only";
import { auth, Role } from "@/auth";
import { Prisma } from "@/generated/prisma";
import { BIND_MS } from "@/lib/cards";
import { kioskPinRequired } from "../config";
import { hashPin, PIN_LOCK_MS, PIN_MAX_FAILURES, PIN_PATTERN, verifyPin } from "../kiosk-pin";
import prisma from "../prisma";
import { shortCode } from "../short-code";
import { isKioskRequest } from "./kiosk-dto";
import { AlreadyClockedInError, AutoLockedError, clockInUser, clockOutUser, NotClockedInError, TimeLogTooShortError } from "./timelog-dto";

export type TapResult =
  | { result: "clockedIn" | "clockedOut"; user: { id: string; name: string }; inTime?: Date; outTime?: Date }
  | { result: "locked" | "tooShort"; user: { id: string; name: string } }
  | { result: "pinRequired" | "noPin" | "wrongPin" | "pinLocked"; user: { id: string; name: string } }
  | { result: "unbound"; code: string; expiresAt: Date };

const bindCutoff = (now: Date) => new Date(now.getTime() - BIND_MS);

/**
 * What a card reader does when a card is tapped: a bound card clocks its user in, or out if they are clocked in;
 * an unbound card gets a bind code for `BIND_MS`, the same one until it expires. The caller must have checked the reader's `cards:tap` permission.
 * With `pin`, a bound card also needs its user's kiosk PIN (`null`: not entered yet) for the directions
 * `KIOSK_PIN_REQUIRED_FOR` covers; for readers anyone could type into. `reader` is the kiosk device's name, kept on the log.
 */
export async function tapCard(uid: string, now = new Date(), pin?: string | null, reader?: string): Promise<TapResult> {
  const card = await prisma.card.findUnique({
    where: { uid },
    include: { user: { select: { id: true, name: true, kioskPinHash: true, kioskPinLockedUntil: true } } },
  });

  if (!card) {
    // Tapped again (or read twice) while its code still works: keep it, so a phone that already scanned it can still bind.
    const open = await prisma.cardBindRequest.findUnique({ where: { uid }, select: { code: true, createdAt: true } });
    if (open && open.createdAt >= bindCutoff(now)) {
      return { result: "unbound", code: open.code, expiresAt: new Date(open.createdAt.getTime() + BIND_MS) };
    }

    // Several people can bind new cards at once, each with their own code.
    const code = shortCode();
    await prisma.$transaction([
      prisma.cardBindRequest.deleteMany({ where: { OR: [{ uid }, { createdAt: { lt: bindCutoff(now) } }] } }),
      prisma.cardBindRequest.create({ data: { uid, code } }),
    ]);
    return { result: "unbound", code, expiresAt: new Date(now.getTime() + BIND_MS) };
  }

  const { kioskPinHash, kioskPinLockedUntil } = card.user;
  const user = { id: card.user.id, name: card.user.name };

  // Whether this tap clocks in or out decides whether it needs the PIN (KIOSK_PIN_REQUIRED_FOR).
  const clockedIn = await prisma.timeLog.findFirst({ where: { userId: user.id, status: "CurrentlyIn" }, select: { id: true } });
  if (pin !== undefined && kioskPinRequired(clockedIn ? "clock-out" : "clock-in")) {
    if (!kioskPinHash) return { result: "noPin", user };
    if (kioskPinLockedUntil && kioskPinLockedUntil > now) return { result: "pinLocked", user };
    if (pin === null) return { result: "pinRequired", user };

    // Claim a try in one write before checking the PIN, so PINs sent at the same time can't all slip past the lock (#200).
    const notLocked = { OR: [{ kioskPinLockedUntil: { isSet: false } }, { kioskPinLockedUntil: null }, { kioskPinLockedUntil: { lte: now } }] };
    const claimed = await prisma.user.updateMany({
      where: { id: user.id, kioskPinFailures: { lt: PIN_MAX_FAILURES }, ...notLocked },
      data: { kioskPinFailures: { increment: 1 } },
    });
    if (claimed.count === 0) {
      // Out of tries: lock now if the try that used the last one hasn't yet (or never will, if it failed midway).
      await lockPin(user.id, now, notLocked);
      return { result: "pinLocked", user };
    }

    if (!verifyPin(pin, kioskPinHash)) {
      const failures = (await prisma.user.findUnique({ where: { id: user.id }, select: { kioskPinFailures: true } }))?.kioskPinFailures ?? 0;
      if (failures < PIN_MAX_FAILURES) return { result: "wrongPin", user };
      await lockPin(user.id, now, notLocked);
      return { result: "pinLocked", user };
    }
    await prisma.user.update({ where: { id: user.id }, data: { kioskPinFailures: 0 } });
  }

  // Every tap counts; a session that ends too soon is handled like any clock-out (OVERHOURS_TIMELOG_MIN_DURATION_SEC).
  await prisma.card.update({ where: { id: card.id }, data: { lastUsedAt: now } });

  const by = { via: "Card" as const, card: uid.slice(-4), reader };
  if (!clockedIn) {
    try {
      const log = await clockInUser(user.id, by);
      return { result: "clockedIn", user, inTime: log.inTime };
    } catch (error) {
      // Clocked in by someone else (the web, an admin) in the meantime: they are in, which is what the tap wanted.
      if (!(error instanceof AlreadyClockedInError)) throw error;
      return { result: "clockedIn", user };
    }
  }

  try {
    const log = await clockOutUser(user.id, undefined, by);
    return { result: "clockedOut", user, inTime: log.inTime, outTime: log.outTime };
  } catch (error) {
    if (error instanceof AutoLockedError) return { result: "locked", user };
    if (error instanceof TimeLogTooShortError) return { result: "tooShort", user };
    // Clocked out by someone else in the meantime.
    if (error instanceof NotClockedInError) return { result: "clockedOut", user };
    throw error;
  }
}

/** Locks the user's PIN for `PIN_LOCK_MS` and starts their tries again, unless it is locked already. */
async function lockPin(userId: string, now: Date, notLocked: Prisma.UserWhereInput) {
  await prisma.user.updateMany({
    where: { id: userId, kioskPinFailures: { gte: PIN_MAX_FAILURES }, ...notLocked },
    data: { kioskPinFailures: 0, kioskPinLockedUntil: new Date(now.getTime() + PIN_LOCK_MS) },
  });
}

export type BindRequestDTO = { uid: string };

/** The bind request behind a reader's code, if it can still be used. Needs a signed-in user. */
export async function getBindRequest(code: string, now = new Date()): Promise<BindRequestDTO | null> {
  const session = await auth();
  if (!session?.user.id) throw new Error("Unauthorized");

  const request = await prisma.cardBindRequest.findUnique({ where: { code }, select: { uid: true, createdAt: true } });
  return request && request.createdAt >= bindCutoff(now) ? { uid: request.uid } : null;
}

/** Whether the code a kiosk is showing can still be used; false once it was used or expired. For kiosks only. */
export async function isCurrentBindCode(code: string, now = new Date()): Promise<boolean> {
  if (!(await isKioskRequest())) throw new Error("Unauthorized");
  return (await prisma.cardBindRequest.count({ where: { code, createdAt: { gte: bindCutoff(now) } } })) > 0;
}

export class CardBindError extends Error {
  constructor(public reason: "replaced" | "taken") {
    super(reason === "replaced" ? "The bind link was replaced or already used" : "The card is already bound");
    this.name = "CardBindError";
  }
}

/** Binds the card behind `code` to the signed-in user, or to `userId` when an admin chooses someone else. */
export async function bindCard(code: string, userId?: string, now = new Date()): Promise<{ uid: string; userId: string }> {
  const session = await auth();
  if (!session?.user.id) throw new Error("Unauthorized");
  const targetId = userId ?? session.user.id;
  if (targetId !== session.user.id && session.user.role !== Role.ADMIN) throw new Error("Forbidden");

  return prisma.$transaction(async tx => {
    const request = await tx.cardBindRequest.findUnique({ where: { code } });
    if (!request || request.createdAt < bindCutoff(now)) throw new CardBindError("replaced");
    if (await tx.card.findUnique({ where: { uid: request.uid }, select: { id: true } })) throw new CardBindError("taken");

    await tx.card.create({ data: { uid: request.uid, userId: targetId } });
    await tx.cardBindRequest.delete({ where: { id: request.id } });
    return { uid: request.uid, userId: targetId };
  });
}

export type CardDTO = { id: string; uid: string; createdAt: Date; lastUsedAt: Date | null };

/** A user's cards: their own, or anyone's for an admin. */
export async function getUserCards(userId: string): Promise<CardDTO[]> {
  const session = await auth();
  if (session?.user.id !== userId && session?.user.role !== Role.ADMIN) throw new Error("Unauthorized");

  return prisma.card.findMany({
    where: { userId },
    select: { id: true, uid: true, createdAt: true, lastUsedAt: true },
    orderBy: { createdAt: "asc" },
  });
}

/** Removes a card from its user: the owner or an admin. */
export async function removeCard(cardId: string): Promise<void> {
  const session = await auth();
  if (!session?.user.id) throw new Error("Unauthorized");

  const card = await prisma.card.findUnique({ where: { id: cardId }, select: { userId: true } });
  if (!card) return;
  if (card.userId !== session.user.id && session.user.role !== Role.ADMIN) throw new Error("Forbidden");

  await prisma.card.delete({ where: { id: cardId } });
}

/** Whether the signed-in user has a kiosk PIN. */
export async function hasKioskPin(): Promise<boolean> {
  const session = await auth();
  if (!session?.user.id) throw new Error("Unauthorized");
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { kioskPinHash: true } });
  return !!user?.kioskPinHash;
}

/** Sets the signed-in user's kiosk PIN, 4–8 digits, and clears any lock from wrong tries. */
export async function setKioskPin(pin: string): Promise<void> {
  const session = await auth();
  if (!session?.user.id) throw new Error("Unauthorized");
  if (!PIN_PATTERN.test(pin)) throw new Error("Invalid PIN");

  await prisma.user.update({
    where: { id: session.user.id },
    data: { kioskPinHash: hashPin(pin), kioskPinFailures: 0, kioskPinLockedUntil: null },
  });
}
