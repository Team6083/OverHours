import { beforeEach, expect, it, vi } from "vitest";

import { weekdayOf } from "@/lib/attendance";
import { planKey, type RosterInput, rosterView } from "@/lib/lab-shifts";
import { rosterKey } from "@/lib/roster-key";
import { saveRoster } from "./shift-actions";

const db = vi.hoisted(() => ({
  role: "admin", labScheduleLock: { upsert: vi.fn() }, labSchedule: { findMany: vi.fn() },
  labSession: { create: vi.fn(), findMany: vi.fn(), update: vi.fn() }, user: { count: vi.fn() },
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "a", role: db.role } }), Role: { ADMIN: "admin" } }));
vi.mock("@/lib/prisma", () => ({ default: { $transaction: (run: (tx: typeof db) => Promise<string>) => run(db) } }));
vi.mock("@/lib/data/attendance-dto", () => ({ getToday: () => "2027-01-04" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const id = "1".repeat(24);
const a = "2".repeat(24);
const b = "3".repeat(24);
const day = { date: "2027-01-04", status: "OPEN", opens: "09:00", closes: "18:00", note: "" } as const;
const row = { id, ...day, layer: "regular" as const, fallback: null, updatedAt: new Date(100) };
const rule = { ...row, start: day.date, weekdays: [weekdayOf(day.date)], end: null };
const shift = (start: string, end: string, userId: string | null) => ({ start, end, userId });
const mentor = { name: "Mentor", continuous: true, shifts: [shift("12:00", "18:00", b), shift("09:00", "12:00", a)] };
const patrol = { name: "安全巡查", continuous: true, shifts: [shift("09:00", "18:00", null)] };
const input: RosterInput = { date: day.date, revision: rosterKey(row), duties: [mentor, patrol] };
const roster = { plan: planKey(day), duties: input.duties };
const members = new Map([[a, "Alex"], [b, "Jamie"]]);

beforeEach(() => {
  vi.resetAllMocks();
  db.role = "admin";
  db.labSchedule.findMany.mockResolvedValue([rule]);
  db.labSession.findMany.mockResolvedValue([row]);
  db.user.count.mockResolvedValue(2);
});

it("stores sorted bilingual duties without touching reports, attendance or door assignments", async () => {
  db.labSession.findMany.mockResolvedValue([{ ...row, updatedAt: new Date(200) }]);
  expect(await saveRoster(input)).toBe("saved");
  expect(db.labSession.update).toHaveBeenCalledWith({ where: { date: day.date }, data: { roster: { set: {
    plan: planKey(day), duties: [{ ...mentor, shifts: [...mentor.shifts].reverse() }, patrol],
  } } } });
  expect(await saveRoster({ ...input, duties: [] })).toBe("saved");
  expect(db.labSession.update).toHaveBeenLastCalledWith({ where: { date: day.date }, data: { roster: { set: null } } });
});

it("only permits administrators to write", async () => {
  db.role = "member";
  await expect(saveRoster(input)).rejects.toThrow("Forbidden");
  expect(db.labSession.findMany).not.toHaveBeenCalled();
});

it("rejects blank and duplicate labels, malformed hours, reversed shifts and out-of-session shifts", async () => {
  for (const duties of [[{ ...mentor, name: "  " }], [mentor, { ...mentor, name: " mentor " }],
    [{ ...mentor, shifts: [] }], [{ ...mentor, shifts: [shift("25:00", "26:00", null)] }],
    [{ ...mentor, shifts: [shift("11:00", "09:00", null)] }]]) {
    expect(await saveRoster({ ...input, duties })).toBe("invalid");
  }
  expect(await saveRoster({ ...input, duties: [{ ...mentor, shifts: [shift("08:00", "10:00", null)] }] })).toBe("outside");
  expect(db.labSession.update).not.toHaveBeenCalled();
});

it("does not overwrite changed, past or cancelled plans, competing writes or deleted assignees", async () => {
  for (const change of [{ status: "CLOSED" }, { status: "PENDING" }, { note: "New schedule" }]) {
    db.labSchedule.findMany.mockResolvedValueOnce([{ ...rule, ...change }]);
    expect(await saveRoster(input)).toBe("changed");
  }
  db.labSession.findMany.mockResolvedValueOnce([{ ...row, roster }]);
  expect(await saveRoster(input)).toBe("changed");
  expect(await saveRoster({ ...input, date: "2027-01-03" })).toBe("changed");
  db.user.count.mockResolvedValueOnce(1);
  expect(await saveRoster(input)).toBe("missing");
  expect(db.labSession.update).not.toHaveBeenCalled();
  db.labSession.update.mockRejectedValueOnce(Object.assign(new Error(), { code: "P2034" }));
  expect(await saveRoster(input)).toBe("changed");
});

it("keeps duty coverage separate and shows only true handoffs", () => {
  const [first, second] = rosterView(day, roster, members);
  expect(first.lines.map(l => [l.kind, l.member])).toEqual([["assigned", "Alex"], ["handoff", "Jamie"]]);
  expect(second.lines.map(l => l.kind)).toEqual(["vacant"]);
  expect(rosterView(day, null, members)).toEqual([]);
});

it("checks continuity only where required, respecting overlaps and unknown opening hours", () => {
  const shifts = [shift("10:00", "12:00", a), shift("11:00", "11:30", b), shift("14:00", "17:00", b)];
  const duties = [{ ...mentor, shifts }, { ...patrol, shifts, continuous: false }];
  const list = rosterView(day, { ...roster, duties }, members);
  const gaps = (lines: typeof list[number]["lines"]) => lines.filter(l => l.kind === "gap").map(l => [l.start, l.end]);
  expect(gaps(list[0].lines)).toEqual([["09:00", "10:00"], ["12:00", "14:00"], ["17:00", "18:00"]]);
  expect(gaps(list[1].lines)).toEqual([]);
  const untimed = rosterView({ ...day, opens: null, closes: null }, { ...roster, duties }, members);
  expect(gaps(untimed[0].lines)).toEqual([["12:00", "14:00"]]);
});

it("flags reschedules and missing members, omits cancellations and ignores unrelated updates", () => {
  expect(rosterView(day, roster, members)[0].review).toBe(false);
  for (const change of [{ date: "2027-01-05" }, { opens: "10:00" }, { closes: "20:00" }, { note: "after school" }]) {
    expect(rosterView({ ...day, ...change }, roster, members).every(d => d.review)).toBe(true);
  }
  expect(rosterView(day, roster, new Map())[0].review).toBe(true);
  expect(rosterView({ ...day, status: "CLOSED" }, roster, members)).toEqual([]);
  expect(rosterView({ ...day, status: "PENDING" }, roster, members)).toEqual([]);
});

it("does not label explicit vacancies a second time as gaps", () => {
  const shifts = [shift("09:00", "11:00", null), shift("11:00", "13:00", null), shift("14:00", "18:00", b)];
  const [result] = rosterView(day, { ...roster, duties: [{ ...mentor, shifts }] }, members);
  expect(result.lines.map(l => l.kind)).toEqual(["vacant", "vacant", "gap", "assigned"]);
  expect(result.lines[2]).toMatchObject({ start: "13:00", end: "14:00" });
});

it("recognizes simultaneous handoffs even when another member stays longer", () => {
  const c = "4".repeat(24);
  const shifts = [shift("09:00", "12:00", a), shift("09:00", "15:00", b),
    shift("12:00", "18:00", c), shift("12:00", "18:00", "d")];
  const names = new Map(members).set(c, "Taylor").set("d", "Sam");
  const [result] = rosterView(day, { ...roster, duties: [{ ...mentor, shifts }] }, names);
  expect(result.lines.map(l => l.kind)).toEqual(["assigned", "assigned", "handoff", "handoff"]);
});

it("ends gaps at the new closing time while retaining stale shifts for review", () => {
  const shifts = [shift("14:00", "15:00", a), shift("17:00", "18:00", b)];
  const [result] = rosterView({ ...day, closes: "13:00" }, { ...roster, duties: [{ ...mentor, shifts }] }, members);
  expect(result.review).toBe(true);
  expect(result.lines.filter(l => l.kind === "gap")).toEqual([
    { start: "09:00", end: "13:00", member: null, kind: "gap" },
  ]);
});

it("creates the first roster on a recurring date without any door assignments", async () => {
  db.labSession.findMany.mockResolvedValue([]);
  expect(await saveRoster(input)).toBe("saved");
  expect(db.labSession.create).toHaveBeenCalledWith({ data: { date: day.date, roster: expect.objectContaining({ plan: planKey(day) }) } });
});
