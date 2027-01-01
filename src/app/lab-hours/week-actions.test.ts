import { beforeEach, expect, it, vi } from "vitest";

import { resolveDay } from "@/lib/lab-hours";
import { saveLabWeek } from "./week-actions";

const db = vi.hoisted(() => ({ role: "admin", upsert: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), create: vi.fn() }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { role: db.role } }), Role: { ADMIN: "admin" } }));
vi.mock("@/lib/data/attendance-dto", () => ({ getToday: () => "2027-01-04" }));
vi.mock("@/lib/prisma", () => ({
  default: { $transaction: (run: (tx: { labSession: typeof db; labSchedule: typeof db; labScheduleLock: typeof db }) => Promise<string>) => run({ labSession: db, labSchedule: db, labScheduleLock: db }) },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const id = "a".repeat(24);
const date = "2027-01-04";
const row = { id, date, status: "OPEN" as const, opens: "10:00", closes: "13:00", note: "Build", layer: "single" as const, start: date, end: date, weekdays: [0] };
const change = { date, expected: { id, status: row.status }, status: "CLOSED" as const };
const fresh = { date: "2027-01-05", expected: null, status: "ON_REQUEST" as const };

beforeEach(() => {
  vi.resetAllMocks();
  db.role = "admin";
  db.findMany.mockResolvedValue([row]);
});

it("restricts weekly changes to admins", async () => {
  db.role = "member";
  await expect(saveLabWeek([change])).rejects.toThrow("Forbidden");
});

it("rejects past dates, duplicates and mixed weeks", async () => {
  expect(await saveLabWeek([{ ...fresh, date: "2027-01-03" }])).toBe("invalid");
  expect(await saveLabWeek([fresh, fresh])).toBe("invalid");
  expect(await saveLabWeek([change, { ...fresh, date: "2027-01-11" }])).toBe("invalid");
  expect(db.findMany).not.toHaveBeenCalled();
});

it("checks the full batch before making changes", async () => {
  expect(await saveLabWeek([fresh, { ...change, expected: null }])).toBe("conflict");
  expect(db.create).not.toHaveBeenCalled();
  expect(db.update).not.toHaveBeenCalled();
});

it("keeps hours for reopening and leaves assignments and layers untouched", async () => {
  expect(await saveLabWeek([fresh, change])).toBe("saved");
  expect(db.create).toHaveBeenCalledWith({ data: { layer: "single", start: fresh.date, end: fresh.date, weekdays: [1], status: fresh.status, note: "", opens: null, closes: null } });
  expect(db.update).toHaveBeenCalledWith({ where: { id }, data: { status: "CLOSED" } });
  expect(resolveDay([{ ...row, status: "CLOSED" }], date)?.opens).toBeNull();
});

it("cancels one date without changing the underlying rule or its assignments", async () => {
  db.findMany.mockResolvedValue([{ ...row, layer: "regular", end: null }]);
  expect(await saveLabWeek([change])).toBe("saved");
  expect(db.create).toHaveBeenCalledWith({ data: {
    layer: "single", start: date, end: date, weekdays: [0], status: "CLOSED", opens: "10:00", closes: "13:00", note: "Build",
  } });
  expect(db.update).not.toHaveBeenCalled();
});

it("rejects an entire stale week if today was reported after loading", async () => {
  db.findUnique.mockResolvedValue({ reports: [{ kind: "open" }, { kind: "undo" }] });
  expect(await saveLabWeek([change, fresh])).toBe("conflict");
  expect(db.create).not.toHaveBeenCalled();
  expect(db.update).not.toHaveBeenCalled();
});
