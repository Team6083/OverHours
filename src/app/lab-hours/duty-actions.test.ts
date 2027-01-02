import { beforeEach, expect, it, vi } from "vitest";

import { type Duty, type DutyChange, vacant } from "@/lib/lab-duties";
import { changeDuty } from "./duty-actions";

const db = vi.hoisted(() => ({
  role: "member", viewer: "1".repeat(24),
  labScheduleLock: { upsert: vi.fn() }, labSchedule: { findMany: vi.fn() },
  labSession: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn() }, team: { findUnique: vi.fn() }, tree: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: db.viewer, role: db.role } }), Role: { ADMIN: "admin" } }));
vi.mock("@/lib/prisma", () => ({ default: { $transaction: (run: (tx: typeof db) => Promise<string>) => run(db) } }));
vi.mock("@/lib/data/team-dto", () => ({ getTeamTree: db.tree }));
vi.mock("@/lib/data/attendance-dto", () => ({ getToday: () => "2027-01-04" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const id = "2".repeat(24);
const other = "3".repeat(24);
const teamId = "4".repeat(24);
const child = "5".repeat(24);
const date = "2027-01-04";
const all: Duty = { ...vacant, policy: "ALL" };
const team: Duty = { ...vacant, policy: "TEAM", teamId };
const row = { date, id, status: "OPEN", opener: all };
const rule = { id, layer: "regular", start: date, end: date, weekdays: [0], status: "OPEN" };
const claim: DutyChange = { date, key: "opener", expected: all, action: { type: "claim" } };
const manage = (next: Duty) => changeDuty({ ...claim, action: { type: "manage", next } });

beforeEach(() => {
  vi.resetAllMocks();
  db.role = "member";
  db.labSchedule.findMany.mockResolvedValue([rule]);
  db.labSession.findUnique.mockResolvedValue(row);
  db.user.findUnique.mockResolvedValue({ teamIds: [child] });
  db.team.findUnique.mockResolvedValue({ id: teamId });
  db.tree.mockResolvedValue([{ id: teamId }, { id: child, parentTeamId: teamId }]);
});

it("binds claims to the signed-in member and leaves the other slot intact", async () => {
  expect(await changeDuty({ ...claim, action: { ...claim.action, ...{ userId: other } } })).toBe("saved");
  expect(db.labSession.update).toHaveBeenCalledWith({ where: { date }, data: { opener: { ...all, userId: db.viewer } } });
});

it("defaults missing duties to admin only and rejects member delegation", async () => {
  expect(await changeDuty({ ...claim, key: "closer", expected: vacant })).toBe("forbidden");
  expect(await manage({ ...all, userId: other })).toBe("forbidden");
  expect(db.labSession.update).not.toHaveBeenCalled();
});

it("includes subteams but rejects outsiders and deleted teams", async () => {
  db.labSession.findUnique.mockResolvedValue({ ...row, opener: team });
  const request = { ...claim, expected: team };
  expect(await changeDuty(request)).toBe("saved");
  db.user.findUnique.mockResolvedValueOnce({ teamIds: [] });
  expect(await changeDuty(request)).toBe("forbidden");
  db.tree.mockResolvedValue([]);
  expect(await changeDuty(request)).toBe("forbidden");
});

it.each([all, vacant, team])("allows admins to set $policy and reassign", async policy => {
  db.role = "admin";
  const next = { ...policy, userId: other };
  expect(await manage(next)).toBe("saved");
  expect(db.labSession.update).toHaveBeenCalledWith({ where: { date }, data: { opener: next } });
});

it("checks policy and references before assigning", async () => {
  db.role = "admin";
  expect(await manage({ ...team, teamId: null })).toBe("invalid");
  db.team.findUnique.mockResolvedValue(null);
  expect(await manage(team)).toBe("invalid");
  db.user.findUnique.mockResolvedValue(null);
  expect(await manage({ ...all, userId: other })).toBe("invalid");
  expect(db.labSession.update).not.toHaveBeenCalled();
});

it.each(["PENDING", "CLOSED"])("blocks new assignments for effective %s plans", async status => {
  db.labSchedule.findMany.mockResolvedValue([rule, { ...rule, layer: "period", status }]);
  expect(await changeDuty(claim)).toBe("changed");
  db.role = "admin";
  expect(await manage({ ...all, userId: other })).toBe("changed");
  expect(db.labSession.update).not.toHaveBeenCalled();
});

it("only lets the owner release a duty, even after cancellation", async () => {
  for (const userId of [other, db.viewer]) {
    const expected = { ...all, userId };
    db.labSession.findUnique.mockResolvedValue({ ...row, status: "CLOSED", closer: expected });
    expect(await changeDuty({ ...claim, key: "closer", expected, action: { type: "release" } }))
      .toBe(userId === other ? "forbidden" : "saved");
  }
  expect(db.labSession.update).toHaveBeenCalledExactlyOnceWith({ where: { date }, data: { closer: all } });
});

it("rejects stale dates, changed policies and attempts to take occupied duties", async () => {
  expect(await changeDuty({ ...claim, date: "2027-01-05" })).toBe("changed");
  expect(await changeDuty({ ...claim, expected: vacant })).toBe("changed");
  const expected = { ...all, userId: other };
  db.labSession.findUnique.mockResolvedValue({ ...row, opener: expected });
  expect(await changeDuty(claim)).toBe("changed");
  expect(await changeDuty({ ...claim, expected })).toBe("changed");
  expect(db.labSession.update).not.toHaveBeenCalled();
});

it("keeps members from changing past duties but still lets admins fix them", async () => {
  const past = "2027-01-03";
  db.labSchedule.findMany.mockResolvedValue([{ ...rule, start: past, weekdays: [6] }]);
  db.labSession.findUnique.mockResolvedValue({ ...row, date: past });
  expect(await changeDuty({ ...claim, date: past })).toBe("changed");
  expect(db.labSession.update).not.toHaveBeenCalled();
  db.role = "admin";
  expect(await changeDuty({ ...claim, date: past, action: { type: "manage", next: { ...all, userId: other } } })).toBe("saved");
});

it.each(["P2034", "P2002", "P2028"])("retries %s when another duty changed but the requested slot is still free", async code => {
  db.labScheduleLock.upsert.mockRejectedValueOnce(Object.assign(new Error("Transaction with { txnNumber: 2 } has been aborted."), { code }));
  db.labSession.findUnique.mockResolvedValue({ ...row, closer: { ...all, userId: other } });
  expect(await changeDuty(claim)).toBe("saved");
  expect(db.labScheduleLock.upsert).toHaveBeenCalledTimes(2);
  expect(db.labSession.update).toHaveBeenCalledExactlyOnceWith({ where: { date }, data: { opener: { ...all, userId: db.viewer } } });
});

it("does not retry a transaction error with an unknown outcome", async () => {
  const error = Object.assign(new Error("Transaction not found"), { code: "P2028" });
  db.labScheduleLock.upsert.mockRejectedValueOnce(error);
  await expect(changeDuty(claim)).rejects.toBe(error);
  expect(db.labScheduleLock.upsert).toHaveBeenCalledTimes(1);
});

it("stops after three retries when writes keep conflicting", async () => {
  db.labScheduleLock.upsert.mockRejectedValue(Object.assign(new Error(), { code: "P2034" }));
  expect(await changeDuty(claim)).toBe("changed");
  expect(db.labScheduleLock.upsert).toHaveBeenCalledTimes(4);
});

it("does not replay a conflicting write over a simultaneous claim", async () => {
  db.labSession.findUnique.mockResolvedValueOnce(row).mockResolvedValue({ ...row, opener: { ...all, userId: other } });
  db.labSession.update.mockRejectedValueOnce(Object.assign(new Error(), { code: "P2034" }));
  expect(await changeDuty(claim)).toBe("changed");
  expect(db.labSession.findUnique).toHaveBeenCalledTimes(2);
  expect(db.labSession.update).toHaveBeenCalledTimes(1);
});

it("prevents claiming an unnecessary opener and keeps the closer mandatory", async () => {
  db.role = "admin";
  const exempt = { ...vacant, policy: "NOT_REQUIRED" } as const;
  expect(await manage(exempt)).toBe("saved");
  db.labSession.findUnique.mockResolvedValue({ ...row, opener: exempt, closer: all });
  expect(await changeDuty({ ...claim, expected: exempt })).toBe("changed");
  expect(await changeDuty({ ...claim, key: "closer", action: { type: "manage", next: exempt } })).toBe("invalid");
  expect(db.labSession.update).toHaveBeenCalledTimes(1);
});

it("creates the first date record only on a successful assignment", async () => {
  db.labSession.findUnique.mockResolvedValue(null);
  const request = { ...claim, expected: vacant };
  expect(await changeDuty(request)).toBe("forbidden");
  expect(db.labSession.create).not.toHaveBeenCalled();
  db.role = "admin";
  expect(await changeDuty(request)).toBe("saved");
  expect(db.labSession.create).toHaveBeenCalledWith({ data: { date, opener: { ...vacant, userId: db.viewer } } });
  db.labSession.create.mockRejectedValue(Object.assign(new Error(), { code: "P2002" }));
  expect(await changeDuty(request)).toBe("changed");
});

it("lets only admins change the opening report rule and rejects stale settings", async () => {
  const enabled = { ...all, anyoneCanOpen: true };
  expect(await manage(enabled)).toBe("forbidden");
  db.role = "admin";
  expect(await manage(enabled)).toBe("saved");
  db.labSession.findUnique.mockResolvedValue({ ...row, opener: enabled });
  expect(await manage(all)).toBe("changed");
  expect(db.labSession.update).toHaveBeenCalledTimes(1);
});

it("rejects stale updates after restricting an exempt opening to admins", async () => {
  db.role = "admin";
  const expected: Duty = { ...vacant, policy: "NOT_REQUIRED", anyoneCanOpen: null };
  const restricted = { ...expected, anyoneCanOpen: false };
  db.labSession.findUnique.mockResolvedValue({ ...row, opener: restricted });
  expect(await changeDuty({ ...claim, expected, action: { type: "manage", next: all } })).toBe("changed");
  expect(db.labSession.update).not.toHaveBeenCalled();
});
