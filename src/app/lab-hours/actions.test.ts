import { beforeEach, expect, it, vi } from "vitest";

import { readCalendar } from "@/lib/data/lab-schedules";
import { listPlans, planKey, repeatKey, resolveDay } from "@/lib/lab-hours";
import { saveHours } from "./actions";

const db = vi.hoisted(() => ({
  role: "admin", labScheduleLock: { upsert: vi.fn() },
  labSchedule: { findMany: vi.fn(), update: vi.fn(), delete: vi.fn(), create: vi.fn() },
  labSession: { findUnique: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { role: db.role } }), Role: { ADMIN: "admin" } }));
vi.mock("@/lib/prisma", () => ({ default: { ...db, $transaction: (run: (tx: typeof db) => Promise<string>) => run(db) } }));
vi.mock("@/lib/data/attendance-dto", () => ({ getToday: () => "2027-01-04" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const today = "2027-01-04";
const plan = { status: "OPEN" as const, opens: null, closes: null, note: "Practice" };
const rule = { ...plan, id: "term", layer: "regular" as const, start: "2026-12-01", end: null, weekdays: [0, 2] };
const period = { ...rule, layer: "period" as const, id: "camp" };
const single = { ...rule, layer: "single" as const, id: "day", start: today, end: today, weekdays: [0] };
const whole = { rule: rule.id, whole: rule.layer, expected: repeatKey(listPlans([rule], today)[0]) };
const expected = planKey(resolveDay([rule], today)!);

function form(values: Record<string, string>, days = ["0", "2"]) {
  const data = new FormData();
  Object.entries(values).forEach(([key, value]) => data.set(key, value));
  days.forEach(day => data.append("weekdays", day));
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  db.role = "admin";
  db.labSchedule.findMany.mockResolvedValue([rule]);
  db.labSession.findMany.mockResolvedValue([]);
});

it("reads a schedule without creating date records and joins only matching sessions", async () => {
  db.labSession.findMany.mockResolvedValue([{ date: today, closer: { userId: "test" } }]);
  const { rows } = await readCalendar([today, today, "2027-01-05", "2027-01-06"]);
  expect(rows).toMatchObject([{ date: today, closer: { userId: "test" } }, { date: "2027-01-06", closer: null }]);
  expect(db.labScheduleLock.upsert).not.toHaveBeenCalled();
});

it("stores a single open-ended rule and never expands sessions", async () => {
  db.labSchedule.findMany.mockResolvedValue([]);
  expect(await saveHours(null, form({ layer: "regular", start: today, end: "", status: "OPEN", note: plan.note }))).toBe(today);
  expect(db.labSchedule.create).toHaveBeenCalledExactlyOnceWith({ data: { ...plan, layer: "regular", start: today, end: null, weekdays: [0, 2] } });
  expect(db.labSession.findMany).not.toHaveBeenCalled();
});

it("requires an end for new and edited periods even when the form submits a regular layer", async () => {
  const fields = { start: today, end: "", status: "OPEN" };
  expect(await saveHours(null, form({ ...fields, layer: "period" }))).toBe("invalid");
  const camp = { ...period, end: "2027-01-31" };
  db.labSchedule.findMany.mockResolvedValue([camp]);
  const edit = { ...fields, layer: "regular", whole: "period", rule: camp.id, expected: repeatKey(listPlans([camp], today)[0]) };
  expect(await saveHours(null, form(edit))).toBe("invalid");
  expect(db.labSchedule.update).not.toHaveBeenCalled();
  expect(db.labSchedule.create).not.toHaveBeenCalled();
  expect(await saveHours(null, form({ ...edit, end: today }))).toBe(today);
});

it("rejects same-layer overlaps even under a single-day override", async () => {
  db.labSchedule.findMany.mockResolvedValue([single, rule]);
  const create = { start: today, end: today, status: "OPEN" };
  expect(await saveHours(null, form({ ...create, layer: "regular" }))).toBe("conflict");
  expect(await saveHours(null, form({ ...create, layer: "period" }))).toBe(today);
  expect(db.labSchedule.create).toHaveBeenCalledTimes(1);
});

it("ends the old rule yesterday, preserves overrides, and drops only orphaned assignments", async () => {
  db.labSchedule.findMany.mockResolvedValue([single, rule]);
  db.labSession.findMany.mockResolvedValue([{ date: today }, { date: "2027-01-06" }]);
  expect(await saveHours(null, form({ ...whole, start: today, end: "", status: "OPEN" }, ["1"]))).toBe("2027-01-05");
  expect(db.labSchedule.update).toHaveBeenCalledWith({ where: { id: rule.id }, data: { end: "2027-01-03" } });
  expect(db.labSchedule.create).toHaveBeenCalledWith({ data: expect.objectContaining({ start: today, weekdays: [1], end: null }) });
  expect(db.labSession.deleteMany).toHaveBeenCalledWith({ where: { date: { in: ["2027-01-06"] } } });
});

it("deletes only the unelapsed portion of a repeat", async () => {
  expect(await saveHours(null, form({ ...whole, remove: "1" }))).toBe(today);
  expect(db.labSchedule.update).toHaveBeenCalledWith({ where: { id: rule.id }, data: { end: "2027-01-03" } });
  expect(db.labSchedule.create).not.toHaveBeenCalled();
});

it("edits the tail from a chosen day and retains its weekdays", async () => {
  const date = "2027-01-06";
  const input = form({ expected: planKey(resolveDay([rule], date)!), following: "regular", status: "CLOSED" });
  expect(await saveHours(date, input)).toBe(date);
  expect(db.labSchedule.update).toHaveBeenCalledWith({ where: { id: rule.id }, data: { end: "2027-01-05" } });
  expect(db.labSchedule.create).toHaveBeenCalledWith({ data: expect.objectContaining({ start: date, status: "CLOSED", weekdays: [0, 2] }) });
});

it("restores the regular plan on only the selected date", async () => {
  db.labSchedule.findMany.mockResolvedValue([rule, period]);
  const key = planKey(resolveDay([rule, period], today)!);
  expect(await saveHours(today, form({ expected: key, restore: "period" }))).toBe(today);
  expect(db.labSchedule.create).toHaveBeenCalledWith({ data: expect.objectContaining({ start: "2027-01-05", layer: "period" }) });
});

it("rejects stale edits, past dates and attempts to create a duplicate day", async () => {
  expect(await saveHours(null, form({ ...whole, expected: "stale", remove: "1" }))).toBe("conflict");
  expect(await saveHours("2027-01-03", form({ status: "OPEN" }))).toBe("invalid");
  expect(await saveHours(today, form({ status: "CLOSED" }))).toBe("conflict");
  expect(await saveHours(null, form({ layer: "period", start: "2026-01-01", end: "", status: "OPEN" }))).toBe("invalid");
  expect(db.labSchedule.create).not.toHaveBeenCalled();
});

it("cancels without moving or clearing duties", async () => {
  expect(await saveHours(today, form({ expected, status: "CLOSED", date: "2027-01-05" }))).toBe(today);
  expect(db.labSchedule.create).toHaveBeenCalledWith({ data: expect.objectContaining({ layer: "single", start: today, end: today }) });
  expect(db.labSession.deleteMany).not.toHaveBeenCalled();
});

it("deletes standalone days and restores overrides", async () => {
  db.labSchedule.findMany.mockResolvedValueOnce([single]).mockResolvedValueOnce([rule, single]);
  expect(await saveHours(today, form({ expected: planKey(resolveDay([single], today)!), remove: "1" }))).toBe(today);
  expect(await saveHours(today, form({ expected: planKey(resolveDay([rule, single], today)!), restore: "single" }))).toBe(today);
  expect(db.labSchedule.delete).toHaveBeenCalledTimes(2);
});

it("rejects racing writes and unauthorized users", async () => {
  db.labScheduleLock.upsert.mockRejectedValueOnce(Object.assign(new Error(), { code: "P2034" }));
  expect(await saveHours(today, form({ expected, status: "OPEN" }))).toBe("conflict");
  db.role = "user";
  await expect(saveHours(today, form({ expected, status: "OPEN" }))).rejects.toThrow("Forbidden");
  expect(db.labSchedule.findMany).not.toHaveBeenCalled();
});

it("splits after a reported today and leaves today's session untouched", async () => {
  db.labSession.findUnique.mockResolvedValue({ reports: [{ kind: "open" }] });
  const tomorrow = "2027-01-05";
  const key = repeatKey(listPlans([rule], tomorrow)[0]);
  expect(await saveHours(today, form({ status: "CLOSED", expected }))).toBe("conflict");
  expect(await saveHours(null, form({ ...whole, expected: key, start: tomorrow, end: "", status: "CLOSED" }))).toBe("2027-01-06");
  expect(db.labSchedule.update).toHaveBeenCalledWith({ where: { id: rule.id }, data: { end: today } });
  expect(db.labSchedule.create).toHaveBeenCalledWith({ data: expect.objectContaining({ start: tomorrow }) });
  expect(db.labSession.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { date: { gte: tomorrow } } }));
});
