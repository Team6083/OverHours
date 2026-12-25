import { beforeEach, expect, it, vi } from "vitest";

import { saveHours } from "./actions";

const db = vi.hoisted(() => ({
  findFirst: vi.fn(), createMany: vi.fn(), update: vi.fn(), role: "admin",
}));

vi.mock("@/auth", () => ({ auth: async () => ({ user: { role: db.role } }), Role: { ADMIN: "admin" } }));
vi.mock("@/lib/prisma", () => ({
  default: {
    labSession: { update: db.update },
    $transaction: (run: (tx: { labSession: typeof db }) => Promise<boolean>) => run({ labSession: db }),
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

function form(fields: Record<string, string | undefined>, weekdays: string[] = []) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) data.set(key, value);
  weekdays.forEach(day => data.append("weekdays", day));
  return data;
}

const hours = { status: "OPEN", note: "After school" };
const range = { ...hours, start: "2027-01-04", end: "2027-01-17" };
const first = "000000000000000000000001";
const second = "000000000000000000000002";

beforeEach(() => {
  vi.clearAllMocks();
  db.role = "admin";
});

it("delays Monday and cancels Wednesday without replacing IDs or touching the next week", async () => {
  expect(await saveHours(null, form(range, ["0", "2"]))).toBe(range.start);
  const rows = db.createMany.mock.calls[0][0].data;
  expect(rows).toEqual(["04", "06", "11", "13"].map(day => ({
    ...hours, opens: null, closes: null, date: "2027-01-" + day, seriesId: rows[0].seriesId,
  })));

  const delayed = { ...hours, date: range.start, opens: "11:30", closes: "21:00" };
  const wednesday = { status: "CLOSED", note: "", date: "2027-01-06" };
  await saveHours(first, form(delayed));
  await saveHours(second, form(wednesday));
  expect(db.update.mock.calls).toEqual([
    [{ where: { id: first }, data: { ...delayed } }],
    [{ where: { id: second }, data: { ...wednesday, opens: null, closes: null } }],
  ]);
  expect(db.createMany).toHaveBeenCalledTimes(1);
});

it("moves and restores a single session with its original ID", async () => {
  const moved = { ...hours, date: "2027-01-19", opens: "10:00", closes: "22:00" };
  expect(await saveHours(second, form(moved))).toBe(moved.date);
  expect(db.update).toHaveBeenCalledWith({ where: { id: second }, data: { ...moved } });
});

it("supports a single holiday and rejects invalid or empty schedules", async () => {
  const holiday = { ...range, end: range.start };
  expect(await saveHours(null, form(holiday, ["0"]))).toBe(range.start);
  for (const fields of [{ opens: "21:00" }, { closes: "24:00" }, { start: "2027-02-30" },
    { end: "2026-12-31" }, { end: "2030-01-01" }]) {
    expect(await saveHours(null, form({ ...range, ...fields }, ["0"]))).toBe("invalid");
  }
  expect(await saveHours(null, form(holiday, ["1"]))).toBe("invalid");
  expect(db.createMany).toHaveBeenCalledTimes(1);
});

it("blocks non-admin writes on the server", async () => {
  db.role = "member";
  await expect(saveHours(null, form(range, ["0"]))).rejects.toThrow("Forbidden");
  await expect(saveHours(first, form({ ...hours, date: range.start }))).rejects.toThrow("Forbidden");
  expect(db.createMany).not.toHaveBeenCalled();
  expect(db.update).not.toHaveBeenCalled();
});

it("allows a pending day without hours and clears any previous time", async () => {
  const day = { date: range.start, status: "PENDING" };
  expect(await saveHours(first, form(day))).toBe(range.start);
  expect(db.update).toHaveBeenCalledWith({ where: { id: first }, data: { ...day, note: "", opens: null, closes: null } });
  for (const status of ["PENDING", "CLOSED", "UNKNOWN"]) {
    expect(await saveHours(first, form({ ...day, status, opens: "09:00", closes: "17:00" }))).toBe("invalid");
  }
});

it("does not overwrite a scheduled day when creating a series", async () => {
  db.findFirst.mockResolvedValueOnce({ date: range.start });
  expect(await saveHours(null, form(range, ["0"]))).toBe("conflict");
  expect(db.createMany).not.toHaveBeenCalled();
});

it("reports a conflict when a concurrent insert wins after the date check", async () => {
  db.createMany.mockRejectedValueOnce(Object.assign(new Error("Duplicate date"), { code: "P2002" }));
  expect(await saveHours(null, form(range, ["0", "2"]))).toBe("conflict");
  expect(db.createMany).toHaveBeenCalledOnce();
});

it("checks dates again after a transaction write conflict", async () => {
  db.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ date: range.start });
  db.createMany.mockRejectedValueOnce(Object.assign(new Error("Write conflict"), { code: "P2034" }));
  expect(await saveHours(null, form(range, ["0", "2"]))).toBe("conflict");
  expect(db.findFirst).toHaveBeenCalledTimes(2);
  expect(db.createMany).toHaveBeenCalledOnce();
});
