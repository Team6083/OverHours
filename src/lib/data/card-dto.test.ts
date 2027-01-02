import { beforeEach, describe, expect, it, vi } from "vitest";

type CardRow = { id: string; uid: string; userId: string; lastUsedAt: Date | null; createdAt: Date };
type RequestRow = { id: string; uid: string; code: string; createdAt: Date };
type UserRow = { id: string; name: string; kioskPinHash: string | null; kioskPinFailures: number; kioskPinLockedUntil: Date | null };

const db = vi.hoisted(() => ({
  session: null as { user: { id?: string; role?: string; canTapCards?: boolean } } | null,
  cards: [] as CardRow[],
  requests: [] as RequestRow[],
  now: new Date(),
  currentlyIn: new Set<string>(),
  users: {} as Record<string, UserRow>,
}));

const timelog = vi.hoisted(() => ({ clockInUser: vi.fn(), clockOutUser: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: async () => db.session, Role: { ADMIN: "admin", USER: "user" } }));
vi.mock("./kiosk-dto", () => ({ isKioskRequest: async () => !!db.session?.user.canTapCards }));
vi.mock("./timelog-dto", () => {
  class AutoLockedError extends Error { }
  class TimeLogTooShortError extends Error { }
  class AlreadyClockedInError extends Error { }
  class NotClockedInError extends Error { }
  return { ...timelog, AutoLockedError, TimeLogTooShortError, AlreadyClockedInError, NotClockedInError };
});

const applyUserData = vi.hoisted(() => (user: UserRow, data: Record<string, unknown>) => {
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    const increment = (value as { increment?: number } | null)?.increment;
    Object.assign(user, { [key]: increment === undefined ? value : (user[key as keyof UserRow] as number) + increment });
  }
  return { ...user };
});

vi.mock("../prisma", () => {
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => db.users[where.id] ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => applyUserData(db.users[where.id], data),
      // Understands the PIN claim and lock filters: a failure-count bound and "not locked at `lte`".
      updateMany: async ({ where, data }: {
        where: { id: string; kioskPinFailures: { lt?: number; gte?: number }; OR: { kioskPinLockedUntil?: { lte?: Date } | null }[] };
        data: Record<string, unknown>;
      }) => {
        const user = db.users[where.id];
        const at = where.OR.find(c => c.kioskPinLockedUntil?.lte)?.kioskPinLockedUntil?.lte;
        const { lt, gte } = where.kioskPinFailures;
        const matches = user && (!user.kioskPinLockedUntil || (at && user.kioskPinLockedUntil <= at))
          && (lt === undefined || user.kioskPinFailures < lt) && (gte === undefined || user.kioskPinFailures >= gte);
        if (!matches) return { count: 0 };
        applyUserData(user, data);
        return { count: 1 };
      },
    },
    card: {
      findUnique: async ({ where }: { where: { uid?: string; id?: string } }) => {
        const card = db.cards.find(c => (where.uid ? c.uid === where.uid : c.id === where.id));
        return card ? { ...card, user: { ...db.users[card.userId] } } : null;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<CardRow> }) => {
        Object.assign(db.cards.find(c => c.id === where.id)!, data);
      },
      create: async ({ data }: { data: { uid: string; userId: string } }) => {
        db.cards.push({ id: `c${db.cards.length + 1}`, lastUsedAt: null, createdAt: new Date(), ...data });
      },
      delete: async ({ where }: { where: { id: string } }) => {
        db.cards = db.cards.filter(c => c.id !== where.id);
      },
    },
    cardBindRequest: {
      deleteMany: async ({ where }: { where: { OR: [{ uid: string }, { createdAt: { lt: Date } }] } }) => {
        const [{ uid }, { createdAt }] = where.OR;
        db.requests = db.requests.filter(r => r.uid !== uid && r.createdAt >= createdAt.lt);
      },
      create: async ({ data }: { data: Omit<RequestRow, "id" | "createdAt"> }) => {
        db.requests.push({ id: `r${db.requests.length + 1}`, createdAt: db.now, ...data });
      },
      findUnique: async ({ where }: { where: { code: string } | { uid: string } }) =>
        db.requests.find(r => ("code" in where ? r.code === where.code : r.uid === where.uid)) ?? null,
      count: async ({ where }: { where: { code: string; createdAt: { gte: Date } } }) =>
        db.requests.filter(r => r.code === where.code && r.createdAt >= where.createdAt.gte).length,
      delete: async ({ where }: { where: { id: string } }) => {
        db.requests = db.requests.filter(r => r.id !== where.id);
      },
    },
    timeLog: {
      findFirst: async ({ where }: { where: { userId: string } }) => (db.currentlyIn.has(where.userId) ? { id: "log" } : null),
    },
    $transaction: async (arg: unknown) => (typeof arg === "function" ? arg(prisma) : Promise.all(arg as Promise<unknown>[])),
  };
  return { default: prisma };
});

import { hashPin, PIN_LOCK_MS } from "../kiosk-pin";
import { bindCard, getBindRequest, hasKioskPin, isCurrentBindCode, removeCard, setKioskPin, tapCard } from "./card-dto";
import { AlreadyClockedInError, AutoLockedError, NotClockedInError } from "./timelog-dto";

const NOW = new Date("2027-01-13T09:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);
const card = (userId: string, lastUsedAt: Date | null = null): CardRow =>
  ({ id: "c1", uid: "04A1B2C3", userId, lastUsedAt, createdAt: NOW });

beforeEach(() => {
  db.session = { user: { id: "a", role: "user" } };
  db.cards = [];
  db.requests = [];
  db.now = NOW;
  const user = (id: string, name: string): UserRow => ({ id, name, kioskPinHash: null, kioskPinFailures: 0, kioskPinLockedUntil: null });
  db.users = { a: user("a", "A"), b: user("b", "B") };
  db.currentlyIn = new Set();
  timelog.clockInUser.mockReset().mockResolvedValue({});
  timelog.clockOutUser.mockReset().mockResolvedValue({});
});

describe("tapCard", () => {
  it("gives each unknown card its own short code, the same one when tapped again until it expires", async () => {
    const first = await tapCard("04A1B2C3", NOW);
    expect(first).toMatchObject({ result: "unbound", code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{6}$/), expiresAt: later(10 * 60_000) });
    await tapCard("0A0B0C0D", NOW);
    expect(db.requests.map(r => r.uid)).toEqual(["04A1B2C3", "0A0B0C0D"]);

    await expect(tapCard("04A1B2C3", later(9 * 60_000))).resolves.toEqual(first);
    expect(db.requests.map(r => r.uid)).toEqual(["04A1B2C3", "0A0B0C0D"]);

    db.now = later(11 * 60_000);
    const fresh = await tapCard("04A1B2C3", db.now);
    expect(fresh).not.toEqual(first);
    expect(db.requests.map(r => r.uid)).toEqual(["04A1B2C3"]);
  });

  it("stops a bind code working after 10 minutes", async () => {
    const tap = await tapCard("04A1B2C3", NOW);
    const code = (tap as { code: string }).code;
    await expect(getBindRequest(code, later(9 * 60_000))).resolves.toEqual({ uid: "04A1B2C3" });
    await expect(getBindRequest(code, later(11 * 60_000))).resolves.toBeNull();
    await expect(bindCard(code, undefined, later(11 * 60_000))).rejects.toMatchObject({ reason: "replaced" });
  });

  it("leaves the code on screen alone when a linked card is tapped", async () => {
    db.requests = [{ id: "r1", uid: "0A0B0C0D", code: "code", createdAt: NOW }];
    db.cards = [card("a")];
    await tapCard("04A1B2C3", NOW);
    expect(db.requests).toHaveLength(1);
  });

  it("clocks a bound card's user in, then out on a later tap", async () => {
    db.cards = [card("a")];

    await expect(tapCard("04A1B2C3", NOW)).resolves.toEqual({ result: "clockedIn", user: { id: "a", name: "A" } });
    expect(timelog.clockInUser).toHaveBeenCalledWith("a", { via: "Card", card: "B2C3" });

    db.currentlyIn.add("a");
    await expect(tapCard("04A1B2C3", later(60_000))).resolves.toMatchObject({ result: "clockedOut" });
    expect(timelog.clockOutUser).toHaveBeenCalledWith("a", undefined, { via: "Card", card: "B2C3" });
  });

  it("passes on the name of the kiosk the card was tapped on", async () => {
    db.cards = [card("a")];
    await tapCard("04A1B2C3", NOW, undefined, "Door tablet");
    expect(timelog.clockInUser).toHaveBeenCalledWith("a", { via: "Card", card: "B2C3", reader: "Door tablet" });

    db.currentlyIn.add("a");
    await tapCard("04A1B2C3", later(60_000), undefined, "Workshop");
    expect(timelog.clockOutUser).toHaveBeenCalledWith("a", undefined, { via: "Card", card: "B2C3", reader: "Workshop" });
  });

  it("counts a tap right after the last one, and records when the card was used", async () => {
    db.cards = [card("a", NOW)];
    await expect(tapCard("04A1B2C3", later(1000))).resolves.toMatchObject({ result: "clockedIn" });
    expect(db.cards[0].lastUsedAt).toEqual(later(1000));
  });

  it("reports clocked in or out when someone else did it at the same moment", async () => {
    db.cards = [card("a")];
    timelog.clockInUser.mockRejectedValue(new AlreadyClockedInError("in"));
    await expect(tapCard("04A1B2C3", NOW)).resolves.toMatchObject({ result: "clockedIn" });

    db.currentlyIn.add("a");
    timelog.clockOutUser.mockRejectedValue(new NotClockedInError("out"));
    await expect(tapCard("04A1B2C3", later(60_000))).resolves.toMatchObject({ result: "clockedOut" });
  });

  it("reports a clock-out past the cut-off as locked", async () => {
    db.cards = [card("a")];
    db.currentlyIn.add("a");
    timelog.clockOutUser.mockRejectedValue(new AutoLockedError("locked"));
    await expect(tapCard("04A1B2C3", NOW)).resolves.toMatchObject({ result: "locked" });
  });
});

describe("binding", () => {
  beforeEach(() => {
    db.requests = [{ id: "r1", uid: "04A1B2C3", code: "code", createdAt: NOW }];
  });

  it("binds the card to the signed-in member and uses up the code", async () => {
    await expect(getBindRequest("code", NOW)).resolves.toMatchObject({ uid: "04A1B2C3" });
    await expect(bindCard("code", undefined, NOW)).resolves.toEqual({ uid: "04A1B2C3", userId: "a" });
    expect(db.cards).toMatchObject([{ uid: "04A1B2C3", userId: "a" }]);
    expect(db.requests).toEqual([]);
  });

  it("lets only an admin bind the card to someone else", async () => {
    await expect(bindCard("code", "b", NOW)).rejects.toThrow("Forbidden");

    db.session = { user: { id: "a", role: "admin" } };
    await expect(bindCard("code", "b", NOW)).resolves.toEqual({ uid: "04A1B2C3", userId: "b" });
  });

  it("refuses a code that was used or expired, and a card that is already bound", async () => {
    db.requests = [{ id: "r1", uid: "04A1B2C3", code: "code", createdAt: later(-11 * 60_000) }];
    await tapCard("04A1B2C3", NOW);
    await expect(getBindRequest("code", NOW)).resolves.toBeNull();
    await expect(bindCard("code", undefined, NOW)).rejects.toMatchObject({ reason: "replaced" });

    db.requests = [{ id: "r1", uid: "04A1B2C3", code: "code", createdAt: NOW }];
    db.cards = [card("b")];
    await expect(bindCard("code", undefined, NOW)).rejects.toMatchObject({ reason: "taken" });
  });

  it("requires sign-in", async () => {
    db.session = null;
    await expect(getBindRequest("code", NOW)).rejects.toThrow("Unauthorized");
    await expect(bindCard("code", undefined, NOW)).rejects.toThrow("Unauthorized");
  });
});

describe("removeCard", () => {
  it("lets the owner or an admin remove a card, nobody else", async () => {
    db.cards = [card("b")];
    await expect(removeCard("c1")).rejects.toThrow("Forbidden");

    db.session = { user: { id: "b", role: "user" } };
    await removeCard("c1");
    expect(db.cards).toEqual([]);
  });
});

describe("isCurrentBindCode", () => {
  it("is true until the code is used, and only for kiosk accounts", async () => {
    db.requests = [{ id: "r1", uid: "04A1B2C3", code: "code", createdAt: NOW }];
    await expect(isCurrentBindCode("code", NOW)).rejects.toThrow("Unauthorized");

    db.session = { user: { id: "k", canTapCards: true } };
    await expect(isCurrentBindCode("code", NOW)).resolves.toBe(true);
    db.requests = [];
    await expect(isCurrentBindCode("code", NOW)).resolves.toBe(false);
  });
});

describe("tapCard with a PIN (keyboard-style readers)", () => {
  beforeEach(() => {
    db.cards = [card("a")];
    db.users.a.kioskPinHash = hashPin("2468");
  });

  it("asks for the PIN only in the directions KIOSK_PIN_REQUIRED_FOR covers", async () => {
    try {
      process.env.KIOSK_PIN_REQUIRED_FOR = "clock-in";
      await expect(tapCard("04A1B2C3", NOW, null)).resolves.toMatchObject({ result: "pinRequired" });
      db.currentlyIn.add("a");
      await expect(tapCard("04A1B2C3", NOW, null)).resolves.toMatchObject({ result: "clockedOut" });

      process.env.KIOSK_PIN_REQUIRED_FOR = "clock-out";
      await expect(tapCard("04A1B2C3", NOW, null)).resolves.toMatchObject({ result: "pinRequired" });
      db.currentlyIn.delete("a");
      await expect(tapCard("04A1B2C3", NOW, null)).resolves.toMatchObject({ result: "clockedIn" });

      // Nobody is asked, not even a member without a PIN.
      process.env.KIOSK_PIN_REQUIRED_FOR = "none";
      db.users.a.kioskPinHash = null;
      await expect(tapCard("04A1B2C3", NOW, null)).resolves.toMatchObject({ result: "clockedIn" });
    } finally {
      delete process.env.KIOSK_PIN_REQUIRED_FOR;
    }
  });

  it("asks for the PIN first, then clocks in with the right one", async () => {
    await expect(tapCard("04A1B2C3", NOW, null)).resolves.toEqual({ result: "pinRequired", user: { id: "a", name: "A" } });
    expect(timelog.clockInUser).not.toHaveBeenCalled();

    await expect(tapCard("04A1B2C3", NOW, "2468")).resolves.toMatchObject({ result: "clockedIn" });
    expect(timelog.clockInUser).toHaveBeenCalledWith("a", { via: "Card", card: "B2C3" });
  });

  it("tells a member without a PIN to set one, without clocking", async () => {
    db.users.a.kioskPinHash = null;
    await expect(tapCard("04A1B2C3", NOW, "2468")).resolves.toMatchObject({ result: "noPin" });
    expect(timelog.clockInUser).not.toHaveBeenCalled();
  });

  it("locks the PIN for a while after 5 wrong tries, and a right one resets the count", async () => {
    await expect(tapCard("04A1B2C3", NOW, "0000")).resolves.toMatchObject({ result: "wrongPin" });
    await tapCard("04A1B2C3", NOW, "2468");
    expect(db.users.a.kioskPinFailures).toBe(0);

    for (let i = 0; i < 4; i++) await expect(tapCard("04A1B2C3", NOW, "0000")).resolves.toMatchObject({ result: "wrongPin" });
    await expect(tapCard("04A1B2C3", NOW, "0000")).resolves.toMatchObject({ result: "pinLocked" });
    await expect(tapCard("04A1B2C3", later(1000), "2468")).resolves.toMatchObject({ result: "pinLocked" });
    await expect(tapCard("04A1B2C3", later(PIN_LOCK_MS + 1000), "2468")).resolves.toMatchObject({ result: "clockedIn" });
  });

  it("checks at most 5 PINs when many are sent at once (#200)", async () => {
    const pins = [...Array(9).fill("0000"), "2468"];
    const results = await Promise.all(pins.map(pin => tapCard("04A1B2C3", NOW, pin)));

    // The right PIN came 10th: no try was left for it.
    expect(results.at(-1)).toMatchObject({ result: "pinLocked" });
    expect(timelog.clockInUser).not.toHaveBeenCalled();
    expect(db.users.a.kioskPinLockedUntil).toEqual(later(PIN_LOCK_MS));
  });

  it("doesn't ask for a PIN without one being asked for (NFC on the device)", async () => {
    await expect(tapCard("04A1B2C3", NOW)).resolves.toMatchObject({ result: "clockedIn" });
  });
});

describe("kiosk PIN", () => {
  it("sets a 4–8 digit PIN for the signed-in member only", async () => {
    await expect(hasKioskPin()).resolves.toBe(false);
    await expect(setKioskPin("12")).rejects.toThrow();
    await expect(setKioskPin("12ab")).rejects.toThrow();
    await setKioskPin("1234");
    await expect(hasKioskPin()).resolves.toBe(true);
    expect(db.users.a.kioskPinHash).not.toContain("1234");

    db.session = null;
    await expect(setKioskPin("1234")).rejects.toThrow("Unauthorized");
  });
});
