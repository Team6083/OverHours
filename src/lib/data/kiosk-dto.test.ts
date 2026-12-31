import { beforeEach, describe, expect, it, vi } from "vitest";

type Device = { id: string; name: string; approvedBy: string; tokenHash: string; userId?: string | null; expiresAt: Date; revokedAt: Date | null; lastSeenAt: Date | null; createdAt: Date };
type PairRequest = { id: string; code: string; tokenHash: string; userId?: string; createdAt: Date };

const db = vi.hoisted(() => ({
  session: null as { user: { id?: string; name?: string; role?: string; canTapCards?: boolean } } | null,
  cookie: undefined as string | undefined,
  devices: [] as Device[],
  requests: [] as PairRequest[],
  now: new Date(),
  teams: [] as { id: string; name: string; parentTeamId: string | null; skipDraws: boolean }[],
  teamIds: [] as string[],
  cameBefore: ["a", "b"],
  cameLately: null as string[] | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: async () => db.session, Role: { ADMIN: "admin", USER: "user" } }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (db.cookie ? { value: db.cookie } : undefined),
    set: (_name: string, value: string) => { db.cookie = value; },
  }),
}));

vi.mock("./leaderboard-dto", () => ({ getLeaderboard: async () => [{ id: "x", name: "X", duration: 100 }, { id: "a", name: "A", duration: 50 }] }));
vi.mock("../prisma", () => {
  const match = <T extends object>(row: T, where: Partial<T>) =>
    Object.entries(where).every(([key, value]) => row[key as keyof T] === value);
  const prisma = {
    kioskDevice: {
      findUnique: async ({ where }: { where: Partial<Device> }) => db.devices.find(d => match(d, where)) ?? null,
      findMany: async () => db.devices,
      create: async ({ data }: { data: Omit<Device, "id" | "revokedAt" | "lastSeenAt" | "createdAt"> }) => {
        db.devices.push({ id: `d${db.devices.length + 1}`, revokedAt: null, lastSeenAt: null, createdAt: db.now, ...data });
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Device> }) => {
        Object.assign(db.devices.find(d => d.id === where.id)!, data);
      },
      updateMany: async ({ where, data }: { where: Partial<Device>; data: Partial<Device> }) => {
        db.devices.filter(d => match(d, where)).forEach(d => Object.assign(d, data));
      },
      deleteMany: async ({ where }: { where: { id: string } }) => {
        db.devices = db.devices.filter(d => d.id !== where.id);
      },
    },
    kioskPairRequest: {
      deleteMany: async ({ where }: { where: { createdAt: { lt: Date } } }) => {
        db.requests = db.requests.filter(r => r.createdAt >= where.createdAt.lt);
      },
      create: async ({ data }: { data: Omit<PairRequest, "id" | "createdAt"> }) => {
        db.requests.push({ id: `r${db.requests.length + 1}`, createdAt: db.now, ...data });
      },
      findUnique: async ({ where }: { where: Partial<PairRequest> }) => db.requests.find(r => match(r, where)) ?? null,
      delete: async ({ where }: { where: { id: string } }) => {
        db.requests = db.requests.filter(r => r.id !== where.id);
      },
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ name: where.id.toUpperCase() }),
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map(id => ({ id, name: id.toUpperCase(), image: null, teamIds: db.teamIds })),
    },
    timeLog: {
      findMany: async () => [{ userId: "a", inTime: db.now }],
      groupBy: async ({ where, take }: { where: { inTime: { gte?: Date } }; take: number }) =>
        ((where.inTime.gte && db.cameLately) || db.cameBefore).slice(0, take).map(userId => ({ userId, _max: { outTime: userId === "a" ? null : db.now } })),
    },
    team: { findMany: async () => db.teams },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  return { default: prisma };
});

import {
  approvePairing, blockedPersonalDevice, getKioskDevices, getKioskMembers, isDeviceExpired, isKioskRequest, KIOSK_DEVICE_DAYS, pairingState, renewKioskDevice, revokeKioskDevice, startPairing,
} from "./kiosk-dto";

const NOW = new Date("2027-01-13T09:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const admin = { user: { id: "admin", name: "Admin", role: "admin" } };

/** A device shows its QR code (no session on it), then an admin scans it. */
async function pairDevice() {
  db.session = null;
  const code = await startPairing(NOW);
  const deviceCookie = db.cookie;

  db.session = admin;
  db.cookie = undefined;
  const approved = await approvePairing(code, "Door tablet", NOW);

  db.session = null;
  db.cookie = deviceCookie;
  return { code, approved };
}

beforeEach(() => {
  db.session = null;
  db.cookie = undefined;
  db.devices = [];
  db.requests = [];
  db.teams = [];
  db.teamIds = [];
  db.cameBefore = ["a", "b"];
  db.cameLately = null;
  db.now = NOW;
});

describe("pairing", () => {
  it("makes a device a kiosk once an admin approves its code, and only once", async () => {
    const { code, approved } = await pairDevice();
    expect(approved).toBe(true);
    await expect(pairingState(NOW)).resolves.toBe("approved");
    await expect(isKioskRequest(NOW)).resolves.toBe(true);
    expect(db.devices[0]).toMatchObject({ name: "Door tablet", approvedBy: "Admin", expiresAt: new Date(NOW.getTime() + KIOSK_DEVICE_DAYS * DAY) });
    expect(db.devices[0].tokenHash).not.toBe(db.cookie);

    db.session = admin;
    await expect(approvePairing(code, "Again", NOW)).resolves.toBe(false);
  });

  it("waits until approved, and expires after 10 minutes", async () => {
    await startPairing(NOW);
    await expect(pairingState(NOW)).resolves.toBe("waiting");
    await expect(isKioskRequest(NOW)).resolves.toBe(false);
    await expect(pairingState(new Date(NOW.getTime() + 11 * 60 * 1000))).resolves.toBe("expired");
  });

  it("lets only admins approve", async () => {
    const code = await startPairing(NOW);
    db.session = { user: { id: "m", role: "user" } };
    await expect(approvePairing(code, "Mine", NOW)).rejects.toThrow("Forbidden");
    expect(db.devices).toHaveLength(0);
  });

  it("doesn't let an account that may tap cards skip approval", async () => {
    db.session = { user: { id: "k", canTapCards: true } };
    await expect(isKioskRequest(NOW)).resolves.toBe(false);
  });

  it("makes a phone paired while signed in a reader for that account only", async () => {
    const owner = { user: { id: "k", canTapCards: true } };
    db.session = owner;
    const code = await startPairing(NOW);
    const phoneCookie = db.cookie;

    db.session = admin;
    db.cookie = undefined;
    await expect(approvePairing(code, "K's phone", NOW)).resolves.toBe(true);
    expect(db.devices[0]).toMatchObject({ userId: "k" });

    db.cookie = phoneCookie;
    db.session = owner;
    await expect(isKioskRequest(NOW)).resolves.toBe(true);
    db.session = null;
    await expect(isKioskRequest(NOW)).resolves.toBe(false);
    db.session = { user: { id: "someone", canTapCards: true } };
    await expect(isKioskRequest(NOW)).resolves.toBe(false);
    db.session = { user: { id: "k", canTapCards: false } };
    await expect(isKioskRequest(NOW)).resolves.toBe(false);
  });

  it("approves someone's own phone for a day at a time", async () => {
    const owner = { user: { id: "k", canTapCards: true } };
    db.session = owner;
    const code = await startPairing(NOW);
    const phoneCookie = db.cookie;
    db.session = admin;
    db.cookie = undefined;
    await approvePairing(code, "K's phone", NOW);
    expect(db.devices[0].expiresAt).toEqual(new Date(NOW.getTime() + DAY));

    const nextDay = new Date(NOW.getTime() + DAY + 1);
    db.cookie = phoneCookie;
    db.session = owner;
    await expect(isKioskRequest(nextDay)).resolves.toBe(false);

    db.session = admin;
    await renewKioskDevice("d1", nextDay);
    expect(db.devices[0].expiresAt).toEqual(new Date(nextDay.getTime() + DAY));
    db.session = owner;
    await expect(isKioskRequest(nextDay)).resolves.toBe(true);
  });

  it("asks the owner to sign in again rather than pairing their phone afresh", async () => {
    db.session = { user: { id: "k", canTapCards: true } };
    const code = await startPairing(NOW);
    const phoneCookie = db.cookie;
    db.session = admin;
    db.cookie = undefined;
    await approvePairing(code, "K's phone", NOW);

    db.cookie = phoneCookie;
    db.session = null;
    await expect(blockedPersonalDevice(NOW)).resolves.toEqual({ owner: "K", signedIn: false });
    await expect(pairingState(NOW)).resolves.toBe("approved");
    db.session = { user: { id: "b", canTapCards: true } };
    await expect(blockedPersonalDevice(NOW)).resolves.toEqual({ owner: "K", signedIn: true });
    db.session = { user: { id: "k", canTapCards: true } };
    await expect(blockedPersonalDevice(NOW)).resolves.toBeNull();
  });
});

describe("managing devices", () => {
  it("stops a revoked device at once, and renew doesn't bring it back", async () => {
    await pairDevice();
    db.session = admin;
    await revokeKioskDevice("d1", NOW);
    await renewKioskDevice("d1", NOW);

    db.session = null;
    await expect(isKioskRequest(NOW)).resolves.toBe(false);
  });

  it("stops an expired device until it is renewed", async () => {
    await pairDevice();
    const afterExpiry = new Date(NOW.getTime() + (KIOSK_DEVICE_DAYS + 1) * DAY);
    await expect(isKioskRequest(afterExpiry)).resolves.toBe(false);
    await expect(isDeviceExpired(afterExpiry)).resolves.toBe(true);
    await expect(isDeviceExpired(NOW)).resolves.toBe(false);

    db.session = admin;
    await renewKioskDevice("d1", afterExpiry);
    db.session = null;
    await expect(isKioskRequest(afterExpiry)).resolves.toBe(true);
    expect(db.devices[0].lastSeenAt).toEqual(afterExpiry);
  });

  it("is for admins only", async () => {
    db.session = { user: { id: "m", role: "user" } };
    await expect(getKioskDevices()).rejects.toThrow("Forbidden");
    await expect(revokeKioskDevice("d1")).rejects.toThrow("Forbidden");
    await expect(renewKioskDevice("d1")).rejects.toThrow("Forbidden");
  });
});

describe("getKioskMembers", () => {
  it("lists who is in and who was lately, each once, for kiosks only", async () => {
    await expect(getKioskMembers(NOW)).rejects.toThrow("Unauthorized");
    await pairDevice();
    await expect(getKioskMembers(NOW)).resolves.toEqual([
      { id: "a", name: "A", image: null, inTime: NOW, outTime: null, rank: 2, drawTeams: [] },
      { id: "b", name: "B", image: null, inTime: null, outTime: NOW, rank: undefined, drawTeams: [] },
    ]);
  });

  it("stops at 50 people, whoever is in included", async () => {
    await pairDevice();
    db.cameBefore = Array.from({ length: 80 }, (_, i) => `m${i}`);
    const ids = (await getKioskMembers(NOW)).map(member => member.id);
    expect(ids).toEqual(["a", ...db.cameBefore.slice(0, 49)]);
  });

  it("fills a quiet month with those who came before it, newest first", async () => {
    await pairDevice();
    const later = new Date(NOW.getTime() + 10 * 60_000);
    db.cameLately = ["new"];
    db.cameBefore = Array.from({ length: 50 }, (_, i) => `m${i}`);
    const ids = (await getKioskMembers(later)).map(member => member.id);
    expect(ids).toEqual(["a", "new", ...db.cameBefore.slice(0, 48)]);
  });

  it("gives each person the teams to draw them from, unless one leaves its members out", async () => {
    await pairDevice();
    db.teams = [
      { id: "all", name: "All", parentTeamId: null, skipDraws: false },
      { id: "mech", name: "Mechanical", parentTeamId: "all", skipDraws: false },
      { id: "mentors", name: "Mentors", parentTeamId: null, skipDraws: true },
      { id: "senior", name: "Senior mentors", parentTeamId: "mentors", skipDraws: false },
    ];
    db.teamIds = ["mech"];
    expect((await getKioskMembers(NOW))[0].drawTeams?.map(team => team.id)).toEqual(["all", "mech"]);
    db.teamIds = ["mech", "senior"];
    expect((await getKioskMembers(NOW))[0].drawTeams).toBeNull();
  });
});
