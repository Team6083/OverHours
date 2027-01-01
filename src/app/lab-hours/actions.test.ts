import { beforeEach, expect, it, vi } from "vitest";

import { listPlans, planKey, repeatKey, resolveDay } from "@/lib/lab-hours";
import { saveHours } from "./actions";

const db = vi.hoisted(() => ({
  findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn(), createMany: vi.fn(), update: vi.fn(),
  deleteMany: vi.fn(), role: "admin",
}));

vi.mock("@/auth", () => ({ auth: async () => ({ user: { role: db.role } }), Role: { ADMIN: "admin" } }));
vi.mock("@/lib/prisma", () => ({
  default: {
    $transaction: (run: (tx: { labSession: typeof db }) => Promise<boolean>) => run({ labSession: db }),
  },
}));
vi.mock("@/lib/data/attendance-dto", () => ({ getToday: () => "2027-01-04" }));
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
const single = (id: string, date: string) => ({
  ...hours, status: "OPEN" as const, opens: null, closes: null, id, date, regular: null, period: null,
});
const seen = (row: Parameters<typeof resolveDay>[0]) => ({ expected: planKey(resolveDay(row)) });
const rev = seen(single(first, range.start));

beforeEach(() => {
  vi.clearAllMocks();
  db.role = "admin";
  db.findMany.mockResolvedValue([]);
  db.findUnique.mockResolvedValue(single(first, range.start));
});

it("delays Monday and cancels Wednesday without replacing IDs or touching the next week", async () => {
  expect(await saveHours(null, form(range, ["0", "2"]))).toBe(range.start);
  const rows = db.createMany.mock.calls[0][0].data;
  expect(rows).toEqual(["04", "06", "11", "13"].map(day => ({
    date: "2027-01-" + day, regular: { ...hours, opens: null, closes: null, seriesId: rows[0].regular.seriesId },
  })));

  const delayed = { ...hours, date: range.start, opens: "11:30", closes: "21:00" };
  const wednesday = { status: "CLOSED", note: "", date: "2027-01-06" };
  await saveHours(first, form({ ...delayed, ...rev }));
  const before = single(second, wednesday.date);
  db.findUnique.mockResolvedValueOnce(before);
  await saveHours(second, form({ ...wednesday, ...seen(before) }));
  expect(db.update.mock.calls).toEqual([
    [{ where: { id: first }, data: { ...delayed } }],
    [{ where: { id: second }, data: { ...wednesday, opens: null, closes: null } }],
  ]);
  expect(db.createMany).toHaveBeenCalledTimes(1);
});

it("keeps reports on their original date when changing a schedule", async () => {
  const reported = { ...day(first), reports: [{ kind: "open" }] };
  db.findUnique.mockResolvedValue(reported);
  db.findMany.mockResolvedValue([reported]);
  expect(await saveHours(first, form({ ...hours, date: "2027-02-02", ...seen(reported) }))).toBe("conflict");
  expect(await saveHours(first, form({ following: "regular", remove: "1", ...seen(reported) }))).toBe(range.start);
  expect(db.update).toHaveBeenCalledExactlyOnceWith({ where: { id: first }, data: { ...term, seriesId: null, regular: null } });
  expect(db.deleteMany).not.toHaveBeenCalled();
});

it("moves the session with its original ID and clears date-specific reminders", async () => {
  const moved = { ...hours, date: "2027-01-19", opens: "10:00", closes: "22:00" };
  expect(await saveHours(second, form({ ...moved, ...rev }))).toBe(moved.date);
  expect(db.update).toHaveBeenCalledWith({ where: { id: second }, data: { ...moved, regular: null, period: null, remindOpen: null, remindClose: null } });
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

it("allows an on-request day without hours and clears any previous time", async () => {
  const day = { date: range.start, status: "ON_REQUEST" };
  expect(await saveHours(first, form({ ...day, ...rev }))).toBe(range.start);
  expect(db.update).toHaveBeenCalledWith({ where: { id: first }, data: { ...day, note: "", opens: null, closes: null } });
  for (const status of ["PENDING", "ON_REQUEST", "CLOSED", "UNKNOWN"]) {
    expect(await saveHours(first, form({ ...day, ...rev, status, opens: "09:00", closes: "17:00" }))).toBe("invalid");
  }
});

it("rejects stale single-day edits when another admin already saved", async () => {
  const row = single(first, range.start);
  for (const change of [{ note: "Exams" }, { status: "PENDING" }, { opens: "09:00", closes: "17:00" }, { date: "2027-01-05" }]) {
    db.findUnique.mockResolvedValueOnce({ ...row, ...change });
    expect(await saveHours(first, form({ ...hours, date: range.start, ...rev }))).toBe("conflict");
  }
  expect(await saveHours(first, form({ ...hours, date: range.start }))).toBe("invalid");
  expect(db.update).not.toHaveBeenCalled();
});

it("saves the plan after a duty changed while the form was open", async () => {
  const opener = { policy: "ALL", teamId: null, userId: second };
  db.findUnique.mockResolvedValueOnce({ ...single(first, range.start), opener, updatedAt: new Date(2000) });
  expect(await saveHours(first, form({ ...hours, note: "Exams", date: range.start, ...rev }))).toBe(range.start);
  expect(db.update).toHaveBeenCalledWith({
    where: { id: first }, data: { date: range.start, status: "OPEN", opens: null, closes: null, note: "Exams" },
  });
});

it("does not overwrite a scheduled day when creating a series", async () => {
  db.findMany.mockResolvedValueOnce([{ date: range.start, regular: hours }]);
  expect(await saveHours(null, form(range, ["0"]))).toBe("conflict");
  expect(db.createMany).not.toHaveBeenCalled();
});

it("reports a conflict when a concurrent insert wins after the date check", async () => {
  db.createMany.mockRejectedValueOnce(Object.assign(new Error("Duplicate date"), { code: "P2002" }));
  expect(await saveHours(null, form(range, ["0", "2"]))).toBe("conflict");
  expect(db.createMany).toHaveBeenCalledOnce();
});

it("checks dates again after a transaction write conflict", async () => {
  db.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ date: range.start, regular: hours }]);
  db.createMany.mockRejectedValueOnce(Object.assign(new Error("Write conflict"), { code: "P2034" }));
  expect(await saveHours(null, form(range, ["0", "2"]))).toBe("conflict");
  expect(db.findMany).toHaveBeenCalledTimes(2);
  expect(db.createMany).toHaveBeenCalledOnce();
});

const regular = { ...hours, status: "OPEN" as const, opens: null, closes: null, seriesId: "term" };
const period = { ...regular, seriesId: "season", opens: "09:00", closes: "21:00", note: "Build season" };
const layered = {
  id: first, date: range.start, regular, period,
  status: null, opens: null, closes: null, note: "",
};

it("keeps the original ID and uses regular hours after a special period", async () => {
  db.findMany.mockResolvedValueOnce([{ ...layered, period: null }]);
  const schedule = { ...range, end: "2027-01-10", layer: "period", opens: "09:00", closes: "21:00" };
  expect(await saveHours(null, form(schedule, ["0", "2"]))).toBe(range.start);
  const data = db.updateMany.mock.calls[0][0].data;
  expect(db.updateMany).toHaveBeenCalledWith({ where: { id: { in: [first] } }, data: {
    period: { ...hours, opens: "09:00", closes: "21:00", seriesId: expect.any(String) },
  } });
  expect(db.createMany).toHaveBeenCalledWith({ data: [{ date: "2027-01-06", ...data }] });
  expect(resolveDay(layered)).toMatchObject({ id: first, layer: "period", note: "Build season", fallback: "regular" });
  expect(resolveDay({ ...layered, period: null, date: "2027-01-11" })).toMatchObject({
    layer: "regular", note: "After school", opens: null, fallback: null,
  });
});

it("preserves a day exception even if the regular series is added last", async () => {
  const closure = { ...layered, status: "CLOSED" as const, note: "Holiday" };
  db.findMany.mockResolvedValueOnce([{ ...closure, regular: null }]);
  await saveHours(null, form(range, ["0"]));
  expect(Object.keys(db.updateMany.mock.calls[0][0].data)).toEqual(["regular"]);
  expect(resolveDay(closure)).toMatchObject({ status: "CLOSED", note: "Holiday", layer: "single", fallback: "period" });
  db.findUnique.mockResolvedValueOnce(closure).mockResolvedValueOnce(layered);
  expect(await saveHours(first, form({ restore: "single", ...seen(closure) }))).toBe(range.start);
  expect(await saveHours(first, form({ restore: "period", ...seen(layered) }))).toBe(range.start);
  expect(db.update.mock.calls.map(([arg]) => arg.data)).toEqual([
    { status: null, opens: null, closes: null, note: "", seriesId: null }, { period: null },
  ]);
});

it("refuses to restore or bulk edit when the layer below or the repeat was replaced", async () => {
  const closure = { ...layered, status: "CLOSED" as const };
  db.findUnique.mockResolvedValueOnce(closure);
  expect(await saveHours(first, form({ restore: "single", ...seen({ ...closure, period: null }) }))).toBe("conflict");
  db.findUnique.mockResolvedValueOnce({ ...layered, period: { ...period, seriesId: "new" } });
  expect(await saveHours(first, form({ following: "period", remove: "1", ...seen(layered) }))).toBe("conflict");
  expect(db.update).not.toHaveBeenCalled();
  expect(db.updateMany).not.toHaveBeenCalled();
});

it("rejects stale restores, invalid layers, and overlapping periods without partially writing", async () => {
  db.findUnique.mockResolvedValueOnce(layered);
  expect(await saveHours(first, form({ restore: "single", ...seen(layered) }))).toBe("conflict");
  for (const layer of ["single", "unknown"]) {
    expect(await saveHours(null, form({ ...range, layer }, ["0"]))).toBe("invalid");
  }
  db.findMany.mockResolvedValueOnce([layered]);
  expect(await saveHours(null, form({ ...range, layer: "period" }, ["0"]))).toBe("conflict");
  expect(db.updateMany).not.toHaveBeenCalled();
  expect(db.createMany).not.toHaveBeenCalled();
  expect(db.update).not.toHaveBeenCalled();
});

it("leaves both lower layers behind when a single override moves", async () => {
  const override = { ...layered, status: "PENDING" as const };
  db.findUnique.mockResolvedValueOnce(override);
  expect(await saveHours(first, form({ ...hours, date: "2027-02-02", ...seen(override) }))).toBe("2027-02-02");
  expect(db.create).toHaveBeenCalledWith({ data: { date: range.start, regular, period } });
});

const term = { status: "OPEN" as const, opens: null, closes: null, note: "Term", seriesId: "term" };
const camp = { ...term, note: "Camp", seriesId: "camp" };
const day = (id: string, rest = {}) => ({ id, date: range.start, status: null, opens: null, closes: null, note: "", regular: term, period: null, ...rest });

it("edits a repeat from the chosen day on without touching other layers", async () => {
  db.findUnique.mockResolvedValue(day(first));
  db.findMany.mockResolvedValueOnce([day(first), day(second, { period: camp })]);
  expect(await saveHours(first, form({ status: "ON_REQUEST", note: "Exams", following: "regular", ...seen(day(first)) }))).toBe(range.start);
  expect(db.findMany).toHaveBeenCalledWith({ where: { date: { gte: range.start }, regular: { is: { seriesId: "term" } } } });
  expect(db.updateMany).toHaveBeenCalledExactlyOnceWith({ where: { id: { in: [first, second] } }, data: {
    regular: { status: "ON_REQUEST", opens: null, closes: null, note: "Exams", seriesId: "term" },
  } });
  expect(db.deleteMany).not.toHaveBeenCalled();
});

it("removes a repeat but keeps days that still have another plan", async () => {
  const third = "000000000000000000000003";
  db.findUnique.mockResolvedValue(day(first));
  db.findMany.mockResolvedValueOnce([day(first), day(second, { period: camp }), day(third, { status: "CLOSED" })]);
  expect(await saveHours(first, form({ following: "regular", remove: "1", ...seen(day(first)) }))).toBe(range.start);
  expect(db.updateMany).toHaveBeenCalledWith({ where: { id: { in: [second, third] } }, data: { regular: null } });
  expect(db.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [first] } } });
});

it.each([{ period: camp }, { status: "CLOSED" }, { regular: { ...term, seriesId: null } }])(
  "refuses a bulk change when the day no longer uses that repeat: %j", async rest => {
    db.findUnique.mockResolvedValue(day(first, rest));
    expect(await saveHours(first, form({ following: "regular", remove: "1", ...seen(day(first, rest)) }))).toBe("conflict");
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(db.deleteMany).not.toHaveBeenCalled();
  });

it("deletes only standalone days with a current snapshot", async () => {
  expect(await saveHours(first, form({ ...rev, remove: "1" }))).toBe(range.start);
  expect(db.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { id: first } });
  db.findUnique.mockResolvedValueOnce(layered);
  expect(await saveHours(first, form({ ...seen(layered), remove: "1" }))).toBe("conflict");
  expect(db.deleteMany).toHaveBeenCalledTimes(1);
});

const covered = [day(first, { status: "CLOSED" }), day(second, { date: "2027-01-06" })];
const whole = { whole: "regular", expected: repeatKey(listPlans(covered)[0]) };

it("edits the whole repeat under an override, retains other layers and changes weekdays", async () => {
  db.findUnique.mockResolvedValueOnce(covered[0]);
  db.findMany.mockResolvedValueOnce(covered).mockResolvedValueOnce([day("third", { date: "2027-01-05", regular: null, period: camp })]);
  expect(await saveHours(first, form({ ...whole, ...range, end: "2027-01-12" }, ["0", "1"]))).toBe(range.start);
  expect(db.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["third", first] } }, data: {
    regular: { ...term, note: hours.note },
  } });
  expect(db.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [second] } } });
  expect(db.createMany.mock.calls[0][0].data.map((r: { date: string }) => r.date)).toEqual(["2027-01-11", "2027-01-12"]);
});

it("deletes a repeat without deleting an overridden day or querying past days", async () => {
  db.findUnique.mockResolvedValueOnce(covered[0]);
  db.findMany.mockResolvedValueOnce(covered);
  expect(await saveHours(first, form({ ...whole, remove: "1" }))).toBe(range.start);
  expect(db.findMany.mock.calls[0][0].where.date).toEqual({ gte: range.start });
  expect(db.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [second] } } });
});

it("rejects collisions and stale whole-repeat edits before writing", async () => {
  db.findUnique.mockResolvedValue(covered[0]);
  db.findMany.mockResolvedValueOnce(covered).mockResolvedValueOnce([day("third")]).mockResolvedValueOnce(covered.slice(0, 1));
  expect(await saveHours(first, form({ ...whole, ...range }, ["1"]))).toBe("conflict");
  expect(await saveHours(first, form({ ...whole, remove: "1" }))).toBe("conflict");
  expect(db.updateMany).not.toHaveBeenCalled();
  expect(db.deleteMany).not.toHaveBeenCalled();
});

it("refuses to delete a reported standalone day", async () => {
  db.findUnique.mockResolvedValueOnce({ ...single(first, range.start), reports: [{ kind: "open" }] });
  expect(await saveHours(first, form({ ...rev, remove: "1" }))).toBe("conflict");
  expect(db.deleteMany).not.toHaveBeenCalled();
});

it.each(["delete", "reschedule"])("keeps today's report when admins %s the whole repeat", async action => {
  const regular = { ...term, opens: "09:00", closes: "19:00" };
  const today = { ...day(first), regular, reports: [{ kind: "open" }] };
  const rows = [today, { ...day(second), regular, date: "2027-01-06" }];
  db.findUnique.mockResolvedValueOnce(today);
  db.findMany.mockResolvedValueOnce(rows);
  const change = action === "delete" ? { remove: "1" } : { ...range, start: "2027-01-05", end: "2027-01-05" };
  const input = form({ whole: "regular", expected: repeatKey(listPlans(rows)[0]), ...change }, ["1"]);
  expect(await saveHours(first, input)).toBe(action === "delete" ? range.start : "2027-01-05");
  expect(db.update).toHaveBeenCalledExactlyOnceWith({
    where: { id: first }, data: { ...regular, seriesId: null, regular: null },
  });
  expect(db.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { id: { in: [second] } } });
  expect(db.updateMany).not.toHaveBeenCalled();
});

it("preserves the reported period's hours over the regular fallback", async () => {
  const row = { ...day(first), period: camp, reports: [{ kind: "open" }] };
  db.findUnique.mockResolvedValueOnce(row);
  db.findMany.mockResolvedValueOnce([row]);
  expect(await saveHours(first, form({ following: "period", remove: "1", ...seen(row) }))).toBe(range.start);
  expect(db.update).toHaveBeenCalledWith({ where: { id: first }, data: { ...camp, period: null, seriesId: null } });
  expect(db.deleteMany).not.toHaveBeenCalled();
});
