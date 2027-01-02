import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  session: null as { user: { id: string; role: string } } | null,
  users: [] as string[],
  logs: [] as { id: string; userId: string; status: string; inTime: Date; outTime?: Date | null; createdAt: Date; updatedAt: Date; [key: string]: unknown }[],
  locks: [] as string[],
  conflicts: [] as string[],
  userWrites: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: async () => db.session, Role: { ADMIN: "admin", USER: "user" } }));
vi.mock("../prisma", () => {
  type Where = { userId: string; status: string; id?: { not: string } };
  const matches = (where: Where) => (log: (typeof db.logs)[number]) =>
    log.userId === where.userId && log.status === where.status && log.id !== where.id?.not;
  const countLogs = ({ where }: { where: Where }) => db.logs.filter(matches(where)).length;
  const tx = {
    user: {
      count: async ({ where }: { where: { id: string } }) => db.users.filter(id => id === where.id).length,
      update: async () => { db.userWrites++; },
    },
    clockInLock: {
      upsert: async ({ where }: { where: { userId: string } }) => {
        if (!db.locks.includes(where.userId)) db.locks.push(where.userId);
      },
    },
    timeLog: {
      findFirst: async ({ where }: { where: Where }) => db.logs.find(matches(where)) ?? null,
      create: async ({ data }: { data: { userId: string; status: string; inTime: Date } }) => {
        const log = { ...data, id: `l${db.logs.length + 1}`, createdAt: data.inTime, updatedAt: data.inTime };
        db.logs.push(log);
        return log;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<(typeof db.logs)[number]> }) =>
        Object.assign(db.logs.find(log => log.id === where.id)!, data),
      findUnique: async ({ where }: { where: { id: string } }) => db.logs.find(log => log.id === where.id) ?? null,
    },
  };
  return {
    default: {
      timeLog: { ...tx.timeLog, count: async (args: { where: Where }) => countLogs(args) },
      $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => {
        const code = db.conflicts.shift();
        if (code) {
          // Another clock-in for the same user committed first.
          if (db.logs.length === 0) await tx.timeLog.create({ data: { userId: "u1", status: "CurrentlyIn", inTime: new Date() } });
          throw Object.assign(new Error("Transaction failed"), { code });
        }
        return fn(tx);
      },
    },
  };
});

import { adminCreateTimeLog, AlreadyClockedInError, clockIn, createTimeLog, updateTimeLog } from "./timelog-dto";

beforeEach(() => {
  db.session = { user: { id: "u1", role: "user" } };
  db.users = ["u1", "u2"];
  db.logs = [];
  db.locks = [];
  db.conflicts = [];
  db.userWrites = 0;
});

describe("clockIn", () => {
  it("creates one CurrentlyIn log behind the user's lock, without writing the user", async () => {
    await expect(clockIn("u1")).resolves.toMatchObject({ userId: "u1", status: "CURRENTLY_IN", inVia: "Web" });
    expect(db.logs).toHaveLength(1);
    expect(db.locks).toEqual(["u1"]);
    expect(db.userWrites).toBe(0);
  });

  it("refuses when the user is already clocked in", async () => {
    await clockIn("u1");
    await expect(clockIn("u1")).rejects.toBeInstanceOf(AlreadyClockedInError);
    expect(db.logs).toHaveLength(1);
  });

  it("retries a write conflict, then sees the other clock-in", async () => {
    db.conflicts = ["P2034"];
    await expect(clockIn("u1")).rejects.toBeInstanceOf(AlreadyClockedInError);
    expect(db.logs).toHaveLength(1);
  });

  it("treats two first-time lock inserts hitting the unique index as a conflict too", async () => {
    db.conflicts = ["P2002"];
    await expect(clockIn("u1")).rejects.toBeInstanceOf(AlreadyClockedInError);
    expect(db.logs).toHaveLength(1);
  });

  it("after the last conflict, reports the other clock-in as already clocked in", async () => {
    db.conflicts = ["P2034", "P2034", "P2034"];
    await expect(clockIn("u1")).rejects.toBeInstanceOf(AlreadyClockedInError);
    expect(db.logs).toHaveLength(1);
  });

  it("refuses a user that doesn't exist instead of creating a lock or log for it", async () => {
    db.session = { user: { id: "admin", role: "admin" } };
    await expect(clockIn("gone")).rejects.toThrow("User not found");
    expect(db.locks).toEqual([]);
    expect(db.logs).toEqual([]);
  });

  it("only lets the user or an admin clock in", async () => {
    await expect(clockIn("u2")).rejects.toThrow("Unauthorized");
    db.session = { user: { id: "admin", role: "admin" } };
    await expect(clockIn("u2")).resolves.toMatchObject({ userId: "u2", inVia: "Admin" });
  });
});

describe("admin log writes", () => {
  const open = { status: "CURRENTLY_IN" as const, inTime: new Date("2026-11-16T10:00:00Z"), notes: null };

  beforeEach(() => {
    db.session = { user: { id: "admin", role: "admin" } };
  });

  it("refuses a second open log for someone already clocked in, from the form and the API", async () => {
    await clockIn("u1");
    await expect(createTimeLog({ userId: "u1", ...open })).rejects.toBeInstanceOf(AlreadyClockedInError);
    await expect(adminCreateTimeLog({ userId: "u1", ...open })).rejects.toBeInstanceOf(AlreadyClockedInError);
    expect(db.logs).toHaveLength(1);
    expect(db.locks).toEqual(["u1"]);
  });

  it("lets a finished log become open again, without its clock-out time, unless another log is open", async () => {
    db.logs = [{ id: "done", userId: "u1", status: "Done", inTime: open.inTime, outTime: new Date("2026-11-16T12:00:00Z"), createdAt: open.inTime, updatedAt: open.inTime }];

    await expect(updateTimeLog("done", { userId: "u1", ...open })).resolves.toMatchObject({ status: "CURRENTLY_IN" });
    expect(db.logs[0].outTime).toBeNull();

    // Saving the open log again is fine: it doesn't count against itself.
    await expect(updateTimeLog("done", { userId: "u1", ...open })).resolves.toMatchObject({ status: "CURRENTLY_IN" });

    db.logs.push({ ...db.logs[0], id: "other", status: "Done", outTime: open.inTime });
    await expect(updateTimeLog("other", { userId: "u1", ...open })).rejects.toBeInstanceOf(AlreadyClockedInError);
  });

  it("keeps how a log was clocked only for the times and owner an edit leaves alone", async () => {
    const inTime = new Date("2026-11-16T10:00:00Z");
    const outTime = new Date("2026-11-16T12:00:00Z");
    const card = { inVia: "Card", inCard: "B2C3", inReader: "Door tablet", outVia: "Card", outCard: "B2C3", outReader: "Workshop" };
    const done = { status: "DONE" as const, inTime, outTime, notes: "edited" };
    // Stored times carry milliseconds; the edit form only sends whole seconds.
    const stored = { inTime: new Date("2026-11-16T10:00:00.456Z"), outTime: new Date("2026-11-16T12:00:00.789Z") };
    const reset = () => { db.logs = [{ id: "c", userId: "u1", status: "Done", ...stored, createdAt: inTime, updatedAt: inTime, ...card }]; };

    reset();
    await updateTimeLog("c", { userId: "u1", ...done });
    expect(db.logs[0]).toMatchObject(card);

    reset();
    await updateTimeLog("c", { userId: "u1", ...done, outTime: new Date("2026-11-16T13:00:00Z") });
    expect(db.logs[0]).toMatchObject({ inVia: "Card", inReader: "Door tablet", outVia: null, outCard: null, outReader: null });

    reset();
    await updateTimeLog("c", { userId: "u1", ...done, inTime: new Date("2026-11-16T09:00:00Z") });
    expect(db.logs[0]).toMatchObject({ inVia: null, inCard: null, inReader: null, outVia: "Card", outReader: "Workshop" });

    reset();
    await updateTimeLog("c", { userId: "u2", ...done });
    expect(db.logs[0]).toMatchObject({ inVia: null, inCard: null, inReader: null, outVia: null, outCard: null, outReader: null });
  });
});
