import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { CalendarDay } from "@/lib/data/lab-schedules";
import { labStatus, type ReportInput } from "@/lib/lab-status";
import { reportKey } from "@/lib/report-key";
import { reportLab } from "./report-actions";

const db = vi.hoisted(() => ({
  role: "user", labScheduleLock: { upsert: vi.fn() }, labSchedule: { findMany: vi.fn() }, labSession: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
}));
vi.mock("@/auth", () => ({
  auth: () => ({ user: { id: "member", role: db.role } }), Role: { ADMIN: "admin" },
}));
vi.mock("@/lib/prisma", () => ({ default: { $transaction: (fn: (tx: typeof db) => unknown) => fn(db) } }));
vi.mock("@/lib/config", () => ({ getTimeZone: () => "Asia/Taipei" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const date = "2027-01-04";
const at = (time: string) => new Date(date + "T" + time + ":00+08:00");
const snapshot = { date, revision: "" };
const row = { ...snapshot, id: "2".repeat(24), layer: "regular", fallback: null, note: "", remindOpen: null, remindClose: null, cancelled: false, stored: true, opener: { userId: "member", teamId: null, policy: "ADMIN", anyoneCanOpen: false }, status: "OPEN", opens: "09:00", closes: "21:00", updatedAt: new Date(123), reports: [] } as unknown as CalendarDay;
vi.mock("@/lib/data/closing-checklist", () => ({
  getChecklist: () => ({ version: 1, labels: ["Power", "Windows"], block: false }),
}));
const close = { kind: "close", checked: true, version: 1, states: ["done", "na"], confirmed: false } satisfies ReportInput["action"];
const opened = { checklist: null, kind: "open", actorId: "member", at: at("09:12"), reason: null };
const closed = { ...opened, kind: "close", at: at("21:05") };
const submit = (action: ReportInput["action"]) => reportLab({ ...snapshot, action });
const state = (time: string, changes: Partial<CalendarDay> = {}) =>
  labStatus({ ...row, ...changes }, at(time), "Asia/Taipei").status;

function useRow(value: CalendarDay) {
  snapshot.revision = reportKey(value);
  db.labSchedule.findMany.mockResolvedValue([{ ...value, start: date, end: date, weekdays: [0] }]);
  db.labSession.findMany.mockResolvedValue([value]);
}

it("ignores unrelated writes but detects changes to the plan and reports", () => {
  expect(reportKey({ ...row, updatedAt: new Date() })).toBe(reportKey(row));
  expect(reportKey({ ...row, reports: [opened] })).not.toBe(reportKey(row));
  expect(reportKey({ ...row, note: "new" })).not.toBe(reportKey(row));
  expect(state("22:00", { status: "ON_REQUEST" })).toBe("onRequest");
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(at("10:00"));
  db.role = "user";
  useRow(row);
});

afterEach(() => {
  vi.useRealTimers();
});

it("uses the lab time zone for the schedule, actual reports and overdue boundaries", () => {
  expect(state("22:00", { date: "2027-01-05" })).toBe("scheduled");
  expect(state("08:30")).toBe("scheduled");
  expect(state("09:00")).toBe("lateOpen");
  expect(state("09:12", { reports: [opened] })).toBe("open");
  expect(state("21:01", { reports: [opened] })).toBe("lateClose");
  expect(state("21:05", { reports: [opened, closed] })).toBe("closed");
  expect(state("21:05", { reports: [opened, { ...closed, at: at("20:59") }] })).toBe("early");
});

it("distinguishes a cancellation from a normal day off", () => {
  expect(state("10:00", { status: "CLOSED" })).toBe("off");
  expect(state("10:00", { status: "CLOSED", cancelled: true })).toBe("cancelled");
});

it("uses reminders only for untimed sessions and never infers an early close from one", () => {
  const day = { opens: null, closes: null, remindOpen: "11:00", remindClose: "22:00" };
  expect(state("10:00", day)).toBe("scheduled");
  expect(state("11:00", day)).toBe("lateOpen");
  expect(state("22:00", { ...day, reports: [opened] })).toBe("lateClose");
  expect(state("22:00", { ...day, reports: [opened, closed] })).toBe("closed");
});

it("checks the current opener even when the plan and reports have not changed", async () => {
  const other = { ...row.opener!, userId: "someone-else" };
  db.labSession.findMany.mockResolvedValue([{ ...row, opener: other }]);
  expect(await submit({ kind: "open" })).toBe("forbidden");
  useRow({ ...row, opener: null });
  expect(await submit({ kind: "open" })).toBe("forbidden");
  expect(db.labSession.update).not.toHaveBeenCalled();
  db.role = "admin";
  expect(await submit({ kind: "open" })).toBe("saved");
  db.role = "user";
  useRow({ ...row, opener: { ...other, anyoneCanOpen: true } });
  expect(await submit({ kind: "open" })).toBe("saved");
  useRow({ ...row, opener: other, reports: [{ ...opened, actorId: "someone-else" }] });
  expect(await submit(close)).toBe("saved");
});

it("allows a member to report once and rejects stale or out-of-order actions", async () => {
  expect(await submit(close)).toBe("changed");
  expect(await submit({ kind: "open" })).toBe("saved");
  useRow({ ...row, reports: [opened] });
  expect(await submit({ kind: "open" })).toBe("changed");
  expect(await submit(close)).toBe("saved");
  expect(await reportLab({ ...snapshot, revision: "0".repeat(64), action: close })).toBe("changed");
  vi.setSystemTime(new Date("2027-01-06T00:00:00+08:00"));
  expect(await submit(close)).toBe("changed");
  expect(db.labSession.update).toHaveBeenCalledTimes(2);
});

it("takes a closing until 04:00 the next morning in the lab zone", async () => {
  const night = new Date("2027-01-05T03:59:00+08:00");
  vi.setSystemTime(night);
  useRow({ ...row, reports: [opened] });
  expect(labStatus({ ...row, reports: [opened] }, night, "Asia/Taipei")).toMatchObject({ status: "lateClose", next: "close" });
  expect(labStatus({ ...row, opens: null, closes: null, reports: [opened] }, night, "Asia/Taipei").status).toBe("open");
  expect(labStatus(row, night, "Asia/Taipei")).toMatchObject({ status: "unopened", next: null });
  expect(await submit(close)).toBe("saved");
  db.labSession.update.mockClear();
  const afterMidnight = new Date("2027-01-05T04:00:00+08:00");
  vi.setSystemTime(afterMidnight);
  useRow({ ...row, reports: [opened] });
  expect(labStatus({ ...row, reports: [opened] }, afterMidnight, "Asia/Taipei")).toMatchObject({
    status: "unclosed", next: null,
  });
  expect(await submit(close)).toBe("changed");
  const closedNextDay = { ...closed, at: afterMidnight };
  expect(labStatus({ ...row, reports: [opened, closedNextDay] }, afterMidnight, "Asia/Taipei").status).toBe("closed");
  useRow({ ...row, reports: [opened, closedNextDay] });
  expect(await submit({ kind: "undo", reason: "Mistake" })).toBe("saved");
  // Retracting a close that happened on the session's own day is not allowed the next day.
  useRow({ ...row, reports: [opened, closed] });
  expect(await submit({ kind: "undo", reason: "Too late" })).toBe("changed");
  // Cannot open yesterday's session or set reminders on it.
  useRow(row);
  expect(await submit({ kind: "open" })).toBe("changed");
  db.role = "admin";
  expect(await submit({ kind: "reminders", start: "08:00", end: "20:00" })).toBe("changed");
});

it("returns terminal statuses for past sessions", () => {
  const daysLater = new Date("2027-01-07T10:00:00+08:00");
  expect(labStatus(row, daysLater, "Asia/Taipei")).toMatchObject({ status: "unopened", next: null });
  expect(labStatus({ ...row, reports: [opened] }, daysLater, "Asia/Taipei")).toMatchObject({ status: "unclosed", next: null });
  expect(labStatus({ ...row, status: "PENDING" }, daysLater, "Asia/Taipei")).toMatchObject({ status: "pending", next: null });
  expect(labStatus({ ...row, status: "CLOSED" }, daysLater, "Asia/Taipei")).toMatchObject({ status: "off", next: null });
});

it("does not wait for an opening nobody has to report", async () => {
  const exempt = { ...row, opener: { policy: "NOT_REQUIRED", userId: null, teamId: null } } as CalendarDay;
  expect(labStatus(exempt, at("10:00"), "Asia/Taipei")).toMatchObject({ status: "scheduled", next: "open" });
  expect(labStatus(exempt, new Date("2027-01-07T10:00:00+08:00"), "Asia/Taipei")).toMatchObject({ status: "scheduled", next: null });
  expect(labStatus({ ...exempt, reports: [opened] }, at("22:00"), "Asia/Taipei").status).toBe("lateClose");
});

it("defaults exempt sessions to member reports but respects an explicit restriction", async () => {
  const opener = { ...row.opener!, policy: "NOT_REQUIRED" as const, userId: null, anyoneCanOpen: null };
  useRow({ ...row, opener });
  expect(await submit({ kind: "open" })).toBe("saved");
  useRow({ ...row, opener: { ...opener, anyoneCanOpen: false } });
  expect(await submit({ kind: "open" })).toBe("forbidden");
  db.role = "admin";
  expect(await submit({ kind: "open" })).toBe("saved");
});

it("allows reporting an opening on a pending day", async () => {
  const pendingRow = { ...row, status: "PENDING", opens: null, closes: null } as unknown as CalendarDay;
  expect(labStatus(pendingRow, at("10:00"), "Asia/Taipei")).toMatchObject({ status: "pending", next: "open" });
  useRow(pendingRow);
  expect(await submit({ kind: "open" })).toBe("saved");
  expect(labStatus({ ...pendingRow, reports: [opened] }, at("11:00"), "Asia/Taipei")).toMatchObject({ status: "open", next: "close" });
});

it("keeps the original when the reporter or admin retracts a mistake", async () => {
  const undo = { kind: "undo", reason: "Wrong button" } as const;
  useRow({ ...row, reports: [opened] });
  expect(await submit({ ...undo, reason: " " })).toBe("invalid");
  expect(await submit(undo)).toBe("saved");
  const reports = db.labSession.update.mock.calls[0][0].data.reports.set;
  expect(reports).toEqual([opened, { ...undo, checklist: null, actorId: "member", at: expect.any(Date) }]);
  expect(state("10:00", { reports })).toBe("lateOpen");
  useRow({ ...row, reports: [opened, { ...closed, actorId: "other" }] });
  expect(await submit(undo)).toBe("forbidden");
  db.role = "admin";
  expect(await submit(undo)).toBe("saved");
});

it("limits reminders to admins and handles a concurrent write", async () => {
  useRow({ ...row, opens: null, closes: null });
  const reminders = { kind: "reminders", start: "08:00", end: "20:00" } as const;
  expect(await submit(reminders)).toBe("forbidden");
  db.role = "admin";
  expect(await submit({ ...reminders, start: "21:00" })).toBe("invalid");
  expect(await submit(reminders)).toBe("saved");
  db.labSession.update.mockRejectedValue(Object.assign(new Error(), { code: "P2034" }));
  expect(await submit({ kind: "open" })).toBe("changed");
});

it("checks the current template and stores the answers only after a warning is acknowledged", async () => {
  useRow({ ...row, reports: [opened] });
  expect(await submit({ ...close, version: 0 })).toBe("checklistChanged");
  expect(await submit({ ...close, states: ["done"] })).toBe("checklistChanged");
  expect(await submit({ ...close, states: ["na", "unchecked"] })).toBe("incomplete");
  expect(await reportLab({ ...snapshot, action: { kind: "close", checked: true } } as ReportInput)).toBe("invalid");
  expect(db.labSession.update).not.toHaveBeenCalled();
  expect(await submit({ ...close, states: ["na", "unchecked"], confirmed: true })).toBe("saved");
  const reports = db.labSession.update.mock.calls[0][0].data.reports.set;
  expect(reports[1].checklist).toEqual({ labels: ["Power", "Windows"], states: ["na", "unchecked"], block: false });
  useRow({ ...row, reports });
  expect(await submit({ kind: "undo", reason: "Mistake" })).toBe("saved");
  expect(db.labSession.update.mock.calls[1][0].data.reports.set[1]).toEqual(reports[1]);
});

it("creates the date record for the first report on an unassigned day", async () => {
  db.role = "admin";
  db.labSession.findMany.mockResolvedValue([]);
  expect(await submit({ kind: "open" })).toBe("saved");
  expect(db.labSession.create).toHaveBeenCalledWith({ data: { date, reports: [expect.objectContaining({ kind: "open" })] } });
});
