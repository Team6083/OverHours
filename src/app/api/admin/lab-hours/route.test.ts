import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LabReport } from "@/generated/prisma";
import { type CalendarDay, singleDay } from "@/lib/data/lab-schedules";
import { labStatus } from "@/lib/lab-status";
import { GET } from "./route";

const db = vi.hoisted(() => ({
  labSchedule: { findMany: vi.fn() },
  labSession: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ getTimeZone: () => "Asia/Taipei" }));
vi.mock("@/lib/prisma", () => ({ default: db }));

const ZONE = "Asia/Taipei";
const SESSION_ID = "2027-01-11";
const OTHER_SESSION_ID = "2027-01-13";
const OPENER_ID = "1".repeat(24);
const CLOSER_ID = "2".repeat(24);
const ACTOR_ID = "3".repeat(24);
const ADMIN_ID = "4".repeat(24);
const TEAM_ID = "5".repeat(24);

const taipei = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`);

function makeSession(overrides: Partial<CalendarDay> = {}): CalendarDay {
  return {
    id: SESSION_ID,
    date: SESSION_ID, layer: "single", fallback: null, cancelled: false, stored: true,
    roster: null,
    opener: null,
    closer: null,
    status: "OPEN",
    opens: "09:00",
    closes: "21:00",
    note: "",
    remindOpen: null,
    remindClose: null,
    reports: [],
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    ...overrides,
  };
}

function seed(rows: CalendarDay[]) {
  db.labSchedule.findMany.mockResolvedValue(rows.map(row => ({ ...singleDay(row.date, row), id: "internal-series-id" })));
  db.labSession.findMany.mockResolvedValue(rows);
}

const call = (query: string, key?: string) => GET(new NextRequest(`http://localhost/api/admin/lab-hours${query}`, {
  headers: key === undefined ? {} : { Authorization: `Bearer ${key}` },
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(taipei("2027-01-11", "08:30"));
  vi.stubEnv("ADMIN_API_KEY", "secret");
  db.labSchedule.findMany.mockReset().mockResolvedValue([]);
  db.labSession.findMany.mockReset().mockResolvedValue([]);
  db.user.findMany.mockReset().mockResolvedValue([]);
  vi.spyOn(console, "error").mockImplementation(() => { });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/admin/lab-hours", () => {
  it("rejects missing or wrong credentials without querying data", async () => {
    const missing = await call("?start=2027-01-11&end=2027-01-17");
    expect(missing.status).toBe(401);
    await expect(missing.json()).resolves.toEqual({
      error: { code: "unauthenticated", message: "Unauthorized" },
    });

    const wrong = await call("?start=2027-01-11&end=2027-01-17", "wrong");
    expect(wrong.status).toBe(401);
    expect(db.labSession.findMany).not.toHaveBeenCalled();
  });

  it("is unavailable without a configured key", async () => {
    vi.stubEnv("ADMIN_API_KEY", "");
    const response = await call("?start=2027-01-11&end=2027-01-17", "secret");
    expect(response.status).toBe(503);
    expect(db.labSession.findMany).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "?start=2027-01-11",
    "?end=2027-01-17",
    "?start=garbage&end=2027-01-12",
    "?start=2027-02-30&end=2027-03-01",
    "?start=2027-01-12&end=2027-01-11",
    "?start=2027-01-01&end=2027-04-03",
    "?start=2027-01-01&end=2027-12-31",
    "?start=2027-01-11&start=2027-01-12&end=2027-01-13",
    "?start=2027-01-11&end=2027-01-12&end=2027-01-13",
    "?session=",
    "?session=not-a-date",
    "?session=2027-02-30",
    `?session=${"A".repeat(24)}`,
    `?session=${SESSION_ID}&start=2027-01-11`,
    `?session=${SESSION_ID}&end=2027-01-17`,
    `?session=${SESSION_ID}&start=2027-01-11&end=2027-01-17`,
    `?session=${SESSION_ID}&session=${OTHER_SESSION_ID}`,
  ])("rejects invalid query %j with 400", async (query) => {
    const response = await call(query, "secret");
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("invalid_request");
    expect(db.labSession.findMany).not.toHaveBeenCalled();
  });

  it("accepts a 92-day boundary range and returns an empty week without querying users", async () => {
    const response = await call("?start=2027-01-01&end=2027-04-02", "secret");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({
      data: {
        timeZone: ZONE,
        asOf: taipei("2027-01-11", "08:30").toISOString(),
        sessions: [],
      },
    });
    expect(db.labSession.findMany).toHaveBeenCalledWith({
      where: { date: { in: expect.arrayContaining(["2027-01-01", "2027-04-02"]) } },
    });
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it("queries sessions sorted by date ascending and handles vacancies and missing users", async () => {
    const missingUserId = "9".repeat(24);
    const first = makeSession({
      id: SESSION_ID,
      date: "2027-01-11",
      opener: { anyoneCanOpen: null, policy: "ALL", teamId: null, userId: OPENER_ID },
      closer: { anyoneCanOpen: null, policy: "ADMIN", teamId: null, userId: null },
      note: "Morning build",
    });
    const second = makeSession({
      id: OTHER_SESSION_ID,
      date: "2027-01-13",
      opens: null,
      closes: null,
      remindOpen: "10:00",
      remindClose: "18:00",
      opener: null,
      closer: { anyoneCanOpen: null, policy: "TEAM", teamId: TEAM_ID, userId: missingUserId },
    });
    seed([first, second]);
    db.user.findMany.mockResolvedValue([{ id: OPENER_ID, name: "Alex" }]);

    const response = await call("?start=2027-01-11&end=2027-01-17", "secret");

    expect(response.status).toBe(200);
    expect(db.labSession.findMany).toHaveBeenCalledWith({
      where: { date: { in: expect.arrayContaining(["2027-01-11", "2027-01-17"]) } },
    });
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: { id: { in: [OPENER_ID, missingUserId] } },
      select: { id: true, name: true },
    });

    const body = await response.json();
    expect(body.data.sessions).toEqual([
      {
        id: SESSION_ID,
        date: "2027-01-11",
        plan: "OPEN",
        opens: "09:00",
        closes: "21:00",
        note: "Morning build",
        status: "scheduled",
        cancelled: false,
        remindOpen: null,
        remindClose: null,
        openedAt: null,
        closedAt: null,
        openerRequired: true,
        opener: { id: OPENER_ID, name: "Alex" },
        closer: null,
        updatedAt: "2027-01-10T12:00:00.000Z",
        claimPath: `/lab-hours?session=${SESSION_ID}`,
      },
      {
        id: OTHER_SESSION_ID,
        date: "2027-01-13",
        plan: "OPEN",
        opens: null,
        closes: null,
        note: "",
        status: "scheduled",
        cancelled: false,
        remindOpen: "10:00",
        remindClose: "18:00",
        openedAt: null,
        closedAt: null,
        openerRequired: true,
        opener: null,
        closer: { id: missingUserId, name: null },
        updatedAt: "2027-01-10T12:00:00.000Z",
        claimPath: `/lab-hours?session=${OTHER_SESSION_ID}`,
      },
    ]);
  });

  it("returns 404 for a date without a schedule", async () => {
    const response = await call(`?session=${SESSION_ID}`, "secret");
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: { code: "not_found", message: "Lab session not found" },
    });
    expect(db.labSession.findMany).toHaveBeenCalledWith({
      where: { date: { in: [SESSION_ID] } },
    });
  });

  it("resolves a recurring rule before any date record exists", async () => {
    db.labSchedule.findMany.mockResolvedValue([{ ...singleDay(SESSION_ID, makeSession()), id: "rule", layer: "regular", end: null }]);
    const response = await call("?session=2027-01-18", "secret");
    expect((await response.json()).data.sessions).toMatchObject([{
      id: "2027-01-18", date: "2027-01-18", updatedAt: null, claimPath: "/lab-hours?session=2027-01-18",
    }]);
  });

  it("omits internal audit fields, actor IDs and lower-layer details", async () => {
    const reports: LabReport[] = [
      { checklist: null, kind: "open", actorId: ACTOR_ID, at: taipei("2027-01-11", "09:05"), reason: null },
      { checklist: null, kind: "undo", actorId: ADMIN_ID, at: taipei("2027-01-11", "09:10"), reason: "internal-audit-reason" },
      { checklist: null, kind: "open", actorId: CLOSER_ID, at: taipei("2027-01-11", "09:15"), reason: null },
    ];
    const row = makeSession({
      status: "OPEN",
      opens: "09:00",
      closes: "21:00",
      note: "Public day note",
      remindOpen: "08:00",
      remindClose: "20:00",
      opener: { anyoneCanOpen: null, policy: "TEAM", teamId: TEAM_ID, userId: OPENER_ID },
      closer: { anyoneCanOpen: null, policy: "ADMIN", teamId: null, userId: null },
      reports,
    });
    vi.setSystemTime(taipei("2027-01-11", "10:00"));
    seed([row]);
    db.labSchedule.findMany.mockResolvedValue([
      { ...singleDay(row.date, row), id: "internal-series-id" },
      ...["period", "regular"].map(layer => ({ ...singleDay(row.date, row), layer, id: layer + "-series", note: layer + "-private-note" })),
    ]);
    db.user.findMany.mockResolvedValue([{ id: OPENER_ID, name: "Member One" }]);

    const response = await call(`?session=${SESSION_ID}`, "secret");
    expect(response.status).toBe(200);
    const body = await response.json();
    const session = body.data.sessions[0];

    expect(Object.keys(session).sort()).toEqual([
      "cancelled",
      "claimPath",
      "closedAt",
      "closer",
      "closes",
      "date",
      "id",
      "note",
      "openedAt",
      "opener",
      "openerRequired",
      "opens",
      "plan",
      "remindClose",
      "remindOpen",
      "status",
      "updatedAt",
    ]);
    expect(session.note).toBe("Public day note");
    expect(session.remindOpen).toBeNull();
    expect(session.remindClose).toBeNull();
    expect(session.openedAt).toBe(taipei("2027-01-11", "09:15").toISOString());
    expect(session.closedAt).toBeNull();
    expect(session.status).toBe("open");

    const serialized = JSON.stringify(body);
    for (const secret of [
      "internal-series-id",
      "regular-series",
      "period-series",
      "regular-private-note",
      "period-private-note",
      "internal-audit-reason",
      ACTOR_ID,
      ADMIN_ID,
      TEAM_ID,
      "\"reports\"",
      "\"policy\"",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("distinguishes explicit cancellation from a regular day off and pending plan", async () => {
    const cancelledRow = makeSession({
      id: SESSION_ID,
      date: "2027-01-11",
      status: "CLOSED",
      opens: null,
      closes: null,
      note: "Weather closure",
    });
    const offRow = makeSession({
      id: OTHER_SESSION_ID,
      date: "2027-01-12",
      status: "CLOSED",
      opens: null,
      closes: null,
      note: "",
    });
    const pendingId = "c".repeat(24);
    const pendingRow = makeSession({
      id: pendingId,
      date: "2027-01-13",
      status: "PENDING",
      opens: null,
      closes: null,
      remindOpen: "09:00",
      remindClose: "21:00",
      note: "TBD",
    });
    seed([cancelledRow, offRow, pendingRow]);
    db.labSchedule.findMany.mockResolvedValue([
      ...[cancelledRow, offRow, pendingRow].map(row => singleDay(row.date, row)),
      { ...singleDay(SESSION_ID, makeSession()), layer: "regular", note: "hidden-regular-note" },
    ]);

    const response = await call("?start=2027-01-11&end=2027-01-13", "secret");
    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.data.sessions).toMatchObject([
      { id: SESSION_ID, plan: "CLOSED", status: "cancelled", cancelled: true, opens: null, closes: null, note: "Weather closure" },
      { id: offRow.date, plan: "CLOSED", status: "off", cancelled: false, opens: null, closes: null },
      { id: pendingRow.date, plan: "PENDING", status: "pending", cancelled: false, remindOpen: null, remindClose: null },
    ]);
    expect(JSON.stringify(body)).not.toContain("hidden-regular-note");
  });

  it("reflects retracted close reports after an undo correction", async () => {
    const openAt = taipei("2027-01-11", "09:05");
    const mistakenCloseAt = taipei("2027-01-11", "16:30");
    const row = makeSession({
      reports: [
        { checklist: null, kind: "open", actorId: ACTOR_ID, at: openAt, reason: null },
        { checklist: null, kind: "close", actorId: ACTOR_ID, at: mistakenCloseAt, reason: null },
        { checklist: null, kind: "undo", actorId: ACTOR_ID, at: taipei("2027-01-11", "16:35"), reason: "Clicked by mistake" },
      ],
    });
    vi.setSystemTime(taipei("2027-01-11", "17:00"));
    seed([row]);

    const response = await call(`?session=${SESSION_ID}`, "secret");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.sessions[0]).toMatchObject({
      status: "open",
      openedAt: openAt.toISOString(),
      closedAt: null,
    });
    expect(JSON.stringify(body)).not.toContain("Clicked by mistake");
  });

  it("matches shared labStatus across before/at opening, open, late closing, early close and normal close", async () => {
    const opened: LabReport = { checklist: null, kind: "open", actorId: ACTOR_ID, at: taipei("2027-01-11", "09:12"), reason: null };
    const earlyClosed: LabReport = { checklist: null, kind: "close", actorId: CLOSER_ID, at: taipei("2027-01-11", "20:59"), reason: null };
    const onTimeClosed: LabReport = { checklist: null, kind: "close", actorId: CLOSER_ID, at: taipei("2027-01-11", "21:00"), reason: null };

    const cases: { time: string; reports: LabReport[]; expected: string }[] = [
      { time: "08:59", reports: [], expected: "scheduled" },
      { time: "09:00", reports: [], expected: "lateOpen" },
      { time: "09:15", reports: [opened], expected: "open" },
      { time: "21:00", reports: [opened], expected: "lateClose" },
      { time: "21:05", reports: [opened, earlyClosed], expected: "early" },
      { time: "21:05", reports: [opened, onTimeClosed], expected: "closed" },
    ];

    for (const { time, reports, expected } of cases) {
      const now = taipei("2027-01-11", time);
      vi.setSystemTime(now);
      const row = makeSession({ reports });
      seed([row]);

      const response = await call(`?session=${SESSION_ID}`, "secret");
      expect(response.status).toBe(200);
      const body = await response.json();
      const shared = labStatus(row, now, ZONE);
      expect(body.data.asOf).toBe(now.toISOString());
      expect(body.data.sessions[0].status).toBe(expected);
      expect(body.data.sessions[0].status).toBe(shared.status);
    }
  });

  it("returns terminal statuses for past sessions", async () => {
    const opened: LabReport = { kind: "open", actorId: ACTOR_ID, at: taipei("2027-01-11", "09:12"), reason: null, checklist: null };
    vi.setSystemTime(taipei("2027-01-14", "10:00"));
    seed([
      makeSession({ id: SESSION_ID, date: "2027-01-11", reports: [opened] }),
      makeSession({ id: OTHER_SESSION_ID, date: "2027-01-12", reports: [] }),
    ]);

    const response = await call("?start=2027-01-11&end=2027-01-12", "secret");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.sessions).toMatchObject([
      { id: SESSION_ID, status: "unclosed" },
      { id: "2027-01-12", status: "unopened" },
    ]);
  });

  it("does not leak internal errors on failure", async () => {
    db.labSession.findMany.mockRejectedValue(new Error("mongodb://internal-secret"));

    const response = await call("?start=2027-01-11&end=2027-01-17", "secret");

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("internal-secret");
  });
});

it("omits orphan date records from ranges and returns 404 for a single orphan date", async () => {
  const orphan = makeSession();
  const valid = makeSession({ date: OTHER_SESSION_ID, status: "ON_REQUEST" });
  seed([valid]);
  db.labSession.findMany.mockResolvedValueOnce([orphan, valid]);
  const response = await call("?start=2027-01-11&end=2027-01-17", "secret");
  expect((await response.json()).data.sessions).toMatchObject([{ date: valid.date, status: "onRequest", openerRequired: false }]);
  db.labSchedule.findMany.mockResolvedValue([]);
  db.labSession.findMany.mockResolvedValue([orphan]);
  expect((await call(`?session=${SESSION_ID}`, "secret")).status).toBe(404);
});
