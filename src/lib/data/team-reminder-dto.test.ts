import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type RuleRow = {
  id: string; teamId: string; enabled: boolean; kind: string; config: unknown; sendTime: string; channel: string;
  target: unknown; createdAt: Date;
};
type DeliveryRow = {
  ruleId: string; runKey: string; result: string; sentAt?: Date; remindedUserIds?: string[]; failures?: number; nextAttemptAt?: Date | null;
};

const db = vi.hoisted(() => ({
  lab: vi.fn(),
  session: null as { user: { id: string; role: string } } | null,
  teams: [] as { id: string; name: string; parentTeamId: string | null }[],
  rules: [] as RuleRow[],
  deliveries: [] as DeliveryRow[],
  users: [] as { id: string; email: string; name: string; teamIds: string[] }[],
  entries: [] as { userId: string; date: string }[],
  entriesFail: false,
  locks: [] as string[],
  saveConflicts: [] as string[],
}));

const CHILD_ID = "0000000000000000000000a2";

vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: async () => db.session, Role: { ADMIN: "admin", USER: "user" } }));
vi.mock("../prisma", () => {
  const ruleMatches = (rule: RuleRow, where: Partial<RuleRow>) =>
    Object.entries(where).every(([key, value]) => rule[key as keyof RuleRow] === value);
  const prisma = {
    labSchedule: { findMany: db.lab },
    labSession: { findMany: async () => [] },
    team: {
      findMany: async () => db.teams,
      findUnique: async ({ where }: { where: { id: string } }) => db.teams.find(team => team.id === where.id) ?? null,
      count: async ({ where }: { where: { id: string } }) => db.teams.filter(team => team.id === where.id).length,
    },
    reminderRuleLock: {
      upsert: async ({ where }: { where: { teamId: string } }) => {
        if (!db.locks.includes(where.teamId)) db.locks.push(where.teamId);
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const code = db.saveConflicts.shift();
      if (code) {
        // Another first save for the same team committed first.
        if (!db.rules.some(rule => rule.teamId === CHILD_ID)) {
          db.rules.push({ id: "other", teamId: CHILD_ID, enabled: false, kind: "unanswered", config: { weekdays: [], daysAhead: 7 },
            sendTime: "20:00", channel: "slack-webhook", target: {}, createdAt: new Date(0) });
        }
        throw Object.assign(new Error("Transaction failed"), { code });
      }
      return fn(prisma);
    },
    reminderRule: {
      findMany: async ({ where }: { where: Partial<RuleRow> }) => db.rules.filter(rule => ruleMatches(rule, where)),
      findFirst: async ({ where }: { where: Partial<RuleRow> }) => db.rules.find(rule => ruleMatches(rule, where)) ?? null,
      create: async ({ data }: { data: Omit<RuleRow, "id" | "createdAt"> }) => {
        const rule = { ...data, id: `r${db.rules.length + 1}`, createdAt: new Date() };
        db.rules.push(rule);
        return rule;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<RuleRow> }) =>
        Object.assign(db.rules.find(rule => rule.id === where.id)!, data),
    },
    reminderDelivery: {
      create: async ({ data }: { data: DeliveryRow }) => {
        if (db.deliveries.some(row => row.ruleId === data.ruleId && row.runKey === data.runKey)) {
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        }
        db.deliveries.push({ remindedUserIds: [], failures: 0, nextAttemptAt: null, ...data });
        return data;
      },
      update: async ({ where, data }: {
        where: { ruleId_runKey: { ruleId: string; runKey: string } };
        data: Omit<Partial<DeliveryRow>, "remindedUserIds"> & { remindedUserIds?: { push: string[] } };
      }) => {
        const { ruleId, runKey } = where.ruleId_runKey;
        const row = db.deliveries.find(r => r.ruleId === ruleId && r.runKey === runKey)!;
        const { remindedUserIds, ...rest } = data;
        if (remindedUserIds) row.remindedUserIds = [...(row.remindedUserIds ?? []), ...remindedUserIds.push];
        return Object.assign(row, rest);
      },
      updateMany: async ({ where, data }: {
        where: { ruleId: string; runKey: string | { startsWith: string }; result: string | { in: string[] }; nextAttemptAt?: { lte: Date }; sentAt?: Date | { lt: Date } };
        data: Omit<Partial<DeliveryRow>, "failures" | "remindedUserIds">
          & { failures?: number | { increment: number }; remindedUserIds?: { push: string[] } };
      }) => {
        const results = typeof where.result === "string" ? [where.result] : where.result.in;
        const { sentAt } = where;
        const rows = db.deliveries.filter(row => row.ruleId === where.ruleId
          && (typeof where.runKey === "string" ? row.runKey === where.runKey : row.runKey.startsWith(where.runKey.startsWith)) && results.includes(row.result)
          && (!where.nextAttemptAt || (row.nextAttemptAt && row.nextAttemptAt <= where.nextAttemptAt.lte))
          && (!sentAt || (sentAt instanceof Date ? row.sentAt?.getTime() === sentAt.getTime() : row.sentAt && row.sentAt < sentAt.lt)));
        const { failures, remindedUserIds, ...rest } = data;
        rows.forEach(row => Object.assign(row, rest, failures === undefined ? {}
          : { failures: typeof failures === "number" ? failures : (row.failures ?? 0) + failures.increment },
        remindedUserIds ? { remindedUserIds: [...(row.remindedUserIds ?? []), ...remindedUserIds.push] } : {}));
        return { count: rows.length };
      },
      findUniqueOrThrow: async ({ where }: { where: { ruleId_runKey: { ruleId: string; runKey: string } } }) => {
        const { ruleId, runKey } = where.ruleId_runKey;
        return db.deliveries.find(row => row.ruleId === ruleId && row.runKey === runKey)!;
      },
    },
    user: {
      findMany: async ({ where }: { where: { teamIds: { hasSome: string[] } } }) =>
        db.users.filter(user => user.teamIds.some(id => where.teamIds.hasSome.includes(id))),
    },
    attendanceEntry: {
      findMany: async ({ where }: { where: { userId: { in: string[] }; date: { in: string[] } } }) => {
        if (db.entriesFail) throw new Error("connection reset");
        return db.entries.filter(entry => where.userId.in.includes(entry.userId) && where.date.in.includes(entry.date));
      },
    },
  };
  return { default: prisma };
});

import { getTeamReminder, saveTeamReminder, sendDueReminders, setTeamReminderWebhook } from "./team-reminder-dto";

const PARENT = "0000000000000000000000a1";
const CHILD = "0000000000000000000000a2";
const rule = (id: string, teamId: string, extra: Partial<RuleRow> = {}): RuleRow => ({
  id, teamId, enabled: true, kind: "unanswered", config: { weekdays: [6], daysAhead: 7 }, sendTime: "20:00",
  channel: "slack-webhook", target: { url: "https://hooks.example.test/robot" }, createdAt: new Date(0), ...extra,
});

const fetchMock = vi.fn();
const evening = new Date("2026-11-13T20:05:00Z");

beforeEach(() => {
  vi.stubEnv("TZ", "UTC");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
  db.session = { user: { id: "000000000000000000000001", role: "admin" } };
  db.entriesFail = false;
  db.locks = [];
  db.saveConflicts = [];
  db.teams = [{ id: PARENT, name: "Robot", parentTeamId: null }, { id: CHILD, name: "Mech", parentTeamId: PARENT }];
  db.rules = [rule("r1", PARENT), rule("r2", CHILD, { enabled: false })];
  db.deliveries = [];
  db.users = [
    { id: "u1", email: "one@example.test", name: "One", teamIds: [PARENT] },
    { id: "u2", email: "two@example.test", name: "Two", teamIds: [CHILD] },
  ];
  // 2026-11-14 is the Saturday after Friday 2026-11-13
  db.entries = [{ userId: "u1", date: "2026-11-14" }];
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("sendDueReminders", () => {
  it("lists sub-team members who haven't answered a required day as Slack blocks, once a day", async () => {
    await expect(sendDueReminders(evening, "https://overhours.example.test"))
      .resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "sent" }]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://hooks.example.test/robot");
    expect(JSON.parse(init.body)).toEqual({
      text: "*Robot*: 1 member hasn't filled in their availability for 11/14 (Sat)",
      blocks: [
        { type: "header", text: { type: "plain_text", text: "Robot" } },
        { type: "section", text: { type: "plain_text", text: "1 member hasn't filled in their availability for 11/14 (Sat)" } },
        { type: "divider" },
        {
          type: "rich_text",
          elements: [{
            type: "rich_text_list",
            style: "bullet",
            elements: [{
              type: "rich_text_section",
              elements: [{ type: "text", text: "11/14 (Sat)", style: { bold: true } }, { type: "text", text: "  " }, { type: "text", text: "Two" }],
            }],
          }],
        },
        { type: "context", elements: [{ type: "mrkdwn", text: "<https://overhours.example.test/attendance|Fill in your availability>" }] },
      ],
    });
    expect(init.body).not.toContain("one@example.test");
    expect(db.deliveries).toEqual([expect.objectContaining({ ruleId: "r1", runKey: "2026-11-13", result: "sent", remindedUserIds: ["u2"], failures: 0 })]);

    await expect(sendDueReminders(new Date("2026-11-13T22:00:00Z"), "https://x.test")).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits for the rule's time", async () => {
    await expect(sendDueReminders(new Date("2026-11-13T19:00:00Z"), "https://x.test")).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("doesn't remind members of an exempt team or its sub-teams", async () => {
    const MENTORS = "0000000000000000000000b1";
    const SENIOR = "0000000000000000000000b2";
    db.teams.push({ id: MENTORS, name: "Mentors", parentTeamId: null }, { id: SENIOR, name: "Senior mentors", parentTeamId: MENTORS });
    db.users.push(
      { id: "u3", email: "three@example.test", name: "Three", teamIds: [CHILD, MENTORS] },
      { id: "u4", email: "four@example.test", name: "Four", teamIds: [PARENT, SENIOR] },
    );
    db.rules[0].config = { weekdays: [6], daysAhead: 7, exemptTeamIds: [MENTORS] };

    await sendDueReminders(evening, "https://x.test");
    const body = fetchMock.mock.calls[0][1].body as string;
    expect(body).toContain("Two");
    expect(body).not.toContain("Three");
    expect(body).not.toContain("Four");
    expect(JSON.parse(body).text).toContain("1 member hasn't");
  });

  it("ignores the team itself or a team above it as exempt, as after a move under the exempt team", async () => {
    const TOP = "0000000000000000000000c1";
    db.teams.push({ id: TOP, name: "Top", parentTeamId: null });
    db.teams.find(team => team.id === PARENT)!.parentTeamId = TOP;
    db.rules[0].config = { weekdays: [6], daysAhead: 7, exemptTeamIds: [PARENT, TOP] };
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "sent" }]);
    expect(fetchMock.mock.calls[0][1].body).toContain("Two");
  });

  it("sends nothing when everyone left is exempt", async () => {
    db.rules[0].config = { weekdays: [6], daysAhead: 7, exemptTeamIds: [CHILD] };
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "nobodyMissing" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends nothing when everyone answered, and records the run", async () => {
    db.entries.push({ userId: "u2", date: "2026-11-14" });
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "nobodyMissing" }]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.deliveries[0].result).toBe("nobodyMissing");
  });

  it("sends each rule of a team", async () => {
    db.rules.push(rule("r3", PARENT, { target: { url: "https://hooks.example.test/other" } }));
    const runs = await sendDueReminders(evening, "https://x.test");
    expect(runs.map(run => run.ruleId)).toEqual(["r1", "r3"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  const at = (minutes: number) => new Date(evening.getTime() + minutes * 60_000);

  it("waits after a failed send, then retries", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "failed" }]);
    expect(db.deliveries[0]).toMatchObject({ result: "failed", failures: 1, nextAttemptAt: at(5) });

    await expect(sendDueReminders(at(3), "https://x.test")).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(sendDueReminders(at(5), "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "sent" }]);
    expect(db.deliveries[0]).toMatchObject({ result: "sent", failures: 1 });
  });

  it("waits longer after each failure and gives up for the day after five", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue({ ok: false, status: 404 });

    const results = [];
    for (const minutes of [0, 5, 15, 35, 75]) results.push((await sendDueReminders(at(minutes), "https://x.test"))[0]?.result);
    expect(results).toEqual(["failed", "failed", "failed", "failed", "gaveUp"]);
    expect(db.deliveries[0]).toMatchObject({ result: "gaveUp", failures: 5 });

    await expect(sendDueReminders(at(300), "https://x.test")).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("skips a run another call claimed moments ago", async () => {
    db.deliveries = [{ ruleId: "r1", runKey: "2026-11-13", result: "claimed", sentAt: at(-1), remindedUserIds: [], failures: 0 }];
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("takes over a run abandoned while claimed, counts it as a failure and leaves out the members it reminded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    team(4);
    db.deliveries = [{ ruleId: "r1", runKey: "2026-11-13", result: "claimed", sentAt: at(-11), remindedUserIds: ["m0", "m1"], failures: 0 }];
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "sent" }]);
    expect(bullets(sent()[0])).toEqual(["11/14 (Sat)  M02, M03"]);
    expect(db.deliveries[0]).toMatchObject({ result: "sent", failures: 1, sentAt: evening, remindedUserIds: ["m0", "m1", "m2", "m3"] });
  });

  it("gives up a run that keeps being abandoned", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.deliveries = [{ ruleId: "r1", runKey: "2026-11-13", result: "claimed", sentAt: at(-11), remindedUserIds: [], failures: 4 }];
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "gaveUp" }]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.deliveries[0]).toMatchObject({ result: "gaveUp", failures: 5 });
  });

  it("stops a run that was taken over while it sent, without writing over the new owner", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const takenOver = { result: "claimed", sentAt: at(11), remindedUserIds: [], failures: 1 };
    fetchMock.mockImplementationOnce(async () => {
      Object.assign(db.deliveries[0], takenOver);
      return { ok: true, status: 200 };
    });
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "failed" }]);
    expect(db.deliveries[0]).toMatchObject(takenOver);
  });

  it("never takes over a run that finished, however old", async () => {
    db.deliveries = [{ ruleId: "r1", runKey: "2026-11-13", result: "sent", sentAt: at(-300), remindedUserIds: ["u2"], failures: 0 }];
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts reading members failing as a failed try, and goes on with the other rules", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.rules[1].enabled = true;
    db.entriesFail = true;

    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([
      { ruleId: "r1", teamId: PARENT, result: "failed" },
      { ruleId: "r2", teamId: CHILD, result: "failed" },
    ]);
    expect(db.deliveries.map(row => row.result)).toEqual(["failed", "failed"]);
  });

  it("doesn't claim a rule without a webhook, so adding one later the same day still sends", async () => {
    db.rules[0].target = {};
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "noWebhook" }]);
    expect(db.deliveries).toEqual([]);

    db.rules[0].target = { url: "https://hooks.example.test/robot" };
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "sent" }]);
  });

  it("fails loudly on an unknown kind or channel without claiming, and goes on", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    db.rules.unshift(rule("r0", CHILD, { kind: "late" }), rule("r9", CHILD, { channel: "email" }));

    const runs = await sendDueReminders(evening, "https://x.test");
    expect(runs).toEqual([
      { ruleId: "r0", teamId: CHILD, result: "failed" },
      { ruleId: "r9", teamId: CHILD, result: "failed" },
      { ruleId: "r1", teamId: PARENT, result: "sent" },
    ]);
    expect(error).toHaveBeenCalledTimes(2);
    expect(db.deliveries.map(row => row.ruleId)).toEqual(["r1"]);
  });

  type Section = { elements: { type: string; text?: string; user_id?: string }[] };
  const bullets = (payload: { blocks: { type: string; elements?: { elements: Section[] }[] }[] }) =>
    payload.blocks.filter(block => block.type === "rich_text").flatMap(block => block.elements![0].elements)
      .map(item => item.elements.map(e => e.text ?? `@${e.user_id}`).join(""));
  const sent = () => fetchMock.mock.calls.map(call => JSON.parse(call[1].body));
  const team = (count: number, answered: (i: number) => string[] = () => []) => {
    db.users = Array.from({ length: count }, (_, i) => ({ id: `m${i}`, email: `m${i}@example.test`, name: `M${String(i).padStart(2, "0")}`, teamIds: [PARENT] }));
    db.entries = db.users.flatMap((user, i) => answered(i).map(date => ({ userId: user.id, date })));
  };

  it("puts members missing the same days on one bullet, most days first", async () => {
    db.rules[0].config = { weekdays: [1, 2, 3, 4, 5, 6, 7], daysAhead: 3 };
    team(5, i => (i < 2 ? [] : i < 4 ? ["2026-11-14"] : ["2026-11-14", "2026-11-15"]));
    await sendDueReminders(evening, "https://x.test");
    const [payload] = sent();
    expect(payload.text).toBe("*Robot*: 5 members haven't filled in their availability for 11/14–11/16");
    expect(bullets(payload)).toEqual([
      "11/14–11/16 (3 days)  M00, M01",
      "11/15–11/16 (2 days)  M02, M03",
      "11/16 (Mon)  M04",
    ]);
  });

  it("lists all 30 missing members, with no cap", async () => {
    team(30);
    await sendDueReminders(evening, "https://x.test");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [payload] = sent();
    expect(payload.blocks[1].text.text).toBe("30 members haven't filled in their availability for 11/14 (Sat)");
    const names = bullets(payload).join(", ");
    for (let i = 0; i < 30; i++) expect(names).toContain(`M${String(i).padStart(2, "0")}`);
    expect(payload.blocks.at(-1).elements[0].text).toContain("/attendance");
  });

  it("splits a list too large for one message into several, the link closing the last", async () => {
    team(1200);
    await sendDueReminders(evening, "https://x.test");
    const payloads = sent();
    expect(payloads.length).toBeGreaterThan(1);
    expect(payloads[0].blocks[0].type).toBe("header");
    expect(payloads[1].blocks[0].type).toBe("rich_text");
    expect(payloads[0].text).toMatch(new RegExp(`\\(1/${payloads.length}\\)$`));
    expect(payloads.filter(payload => JSON.stringify(payload).includes("/attendance"))).toEqual([payloads.at(-1)]);
    for (const payload of payloads) expect(payload.blocks.length).toBeLessThanOrEqual(50);
    expect(payloads.flatMap(bullets).join(", ").match(/M\d+/g)).toHaveLength(1200);
  });

  const names = (payloads: Parameters<typeof bullets>[0][]): string[] => payloads.flatMap(bullets).join(", ").match(/M\d+/g) ?? [];

  it("retries a failed later part without reminding the members of the earlier parts again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    team(1200);
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200 }).mockResolvedValueOnce({ ok: false, status: 500 });
    await expect(sendDueReminders(evening, "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "failed" }]);
    const firstPart = names([sent()[0]]);
    expect(db.deliveries[0]).toMatchObject({ result: "failed", remindedUserIds: firstPart.map(name => `m${Number(name.slice(1))}`) });

    fetchMock.mockClear();
    await expect(sendDueReminders(at(5), "https://x.test")).resolves.toEqual([{ ruleId: "r1", teamId: PARENT, result: "sent" }]);
    const retried = names(sent());
    expect(retried.filter(name => firstPart.includes(name))).toEqual([]);
    expect(new Set([...firstPart, ...retried]).size).toBe(1200);
    expect(db.deliveries[0].remindedUserIds).toHaveLength(1200);
  });

  it("still reminds everyone not yet reminded when someone in an earlier part fills in before the retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    team(1200);
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200 }).mockResolvedValueOnce({ ok: false, status: 500 });
    await sendDueReminders(evening, "https://x.test");
    const firstPart = names([sent()[0]]);

    // A member from the first part answers, so with index-based resuming everyone after them would shift forward.
    db.entries.push({ userId: "m0", date: "2026-11-14" });
    fetchMock.mockClear();
    await sendDueReminders(at(5), "https://x.test");
    const reminded = new Set([...firstPart, ...names(sent())]);
    expect(reminded.size).toBe(1200);
  });

  it("lists names and sends no email unless REMINDER_MENTION is on", async () => {
    for (const value of [undefined, "off", "yes"]) {
      fetchMock.mockClear();
      db.deliveries = [];
      if (value) vi.stubEnv("REMINDER_MENTION", value);
      await sendDueReminders(evening, "https://x.test");
      expect(bullets(sent()[0])).toEqual(["11/14 (Sat)  Two"]);
      expect(fetchMock.mock.calls[0][1].body).not.toContain("@example.test");
    }
  });

  it("tags members as user elements by email when REMINDER_MENTION is on", async () => {
    vi.stubEnv("REMINDER_MENTION", "on");
    db.users.push({ id: "u3", email: "three@example.test", name: "Three", teamIds: [CHILD] });
    await sendDueReminders(evening, "https://x.test");
    const [payload] = sent();
    expect(payload.blocks[3].elements[0].elements[0].elements).toEqual([
      { type: "text", text: "11/14 (Sat)", style: { bold: true } },
      { type: "text", text: "  " },
      { type: "user", user_id: "two@example.test" },
      { type: "text", text: " " },
      { type: "user", user_id: "three@example.test" },
    ]);
    expect(payload.text).not.toContain("@example.test");
  });

  it("escapes Slack control characters in the team name where Slack parses them", async () => {
    db.teams[0].name = "R&D <!channel>";
    await sendDueReminders(evening, "https://x.test");
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.text).toMatch(/^\*R&amp;D &lt;!channel&gt;\*: /);
    expect(payload.blocks[0].text).toEqual({ type: "plain_text", text: "R&D <!channel>" });
  });

  it("writes in zh-TW when REMINDER_LOCALE says so", async () => {
    vi.stubEnv("REMINDER_LOCALE", "zh-TW");
    await sendDueReminders(evening, "https://x.test");
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.text).toBe("*Robot*: 1 人還沒填 11/14 (六) 的可出席時間");
    expect(payload.blocks.at(-1).elements[0].text).toContain("|去填可出席時間>");
  });
});

describe("getTeamReminder", () => {
  it("shows the team's rule without its webhook", async () => {
    const reminder = await getTeamReminder(PARENT);
    expect(reminder).toEqual({
      team: { id: PARENT, name: "Robot" },
      settings: { enabled: true, weekdays: [6], daysAhead: 7, exemptTeamIds: [], time: "20:00" },
      hasWebhook: true,
      missing: expect.any(Array),
    });
    expect(JSON.stringify(reminder)).not.toContain("hooks.example.test");
  });

  it("shows a rule that no longer parses as unset instead of failing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.rules[0].target = { url: "http://hooks.example.test/robot" };
    db.rules[0].config = { weekdays: [9], daysAhead: 7 };
    expect(await getTeamReminder(PARENT)).toMatchObject({ settings: { enabled: false, weekdays: [] }, hasWebhook: false });
  });

  it("has defaults for a team without a rule", async () => {
    db.rules = [];
    expect(await getTeamReminder(CHILD)).toMatchObject({ settings: { enabled: false, weekdays: [] }, hasWebhook: false });
  });
});

describe("saveTeamReminder", () => {
  const settings = { enabled: true, weekdays: [3], daysAhead: 3, time: "21:30" };

  it("lets an admin change a team's rule, or create it", async () => {
    await saveTeamReminder(CHILD, { ...settings, exemptTeamIds: [PARENT] });
    expect(db.rules[1]).toMatchObject({ enabled: true, sendTime: "21:30", config: { weekdays: [3], daysAhead: 3, exemptTeamIds: [PARENT] } });

    db.rules = [];
    await saveTeamReminder(CHILD, settings);
    expect(db.rules).toEqual([expect.objectContaining({
      teamId: CHILD, kind: "unanswered", channel: "slack-webhook", target: {}, config: { weekdays: [3], daysAhead: 3, exemptTeamIds: [] },
    })]);
  });

  it("ends with one rule when another first save for the team wins, updating that rule", async () => {
    for (const code of ["P2034", "P2002"]) {
      db.rules = [];
      db.saveConflicts = [code];
      await saveTeamReminder(CHILD, settings);
      expect(db.rules).toHaveLength(1);
      expect(db.rules[0]).toMatchObject({ id: "other", enabled: true, sendTime: "21:30" });
    }
    expect(db.locks).toEqual([CHILD]);
  });

  it("refuses a team that doesn't exist", async () => {
    await expect(saveTeamReminder("0000000000000000000000ff", settings)).rejects.toThrow("Team not found.");
  });

  it("refuses members who aren't admins", async () => {
    db.session = { user: { id: "000000000000000000000001", role: "user" } };
    await expect(saveTeamReminder(CHILD, settings)).rejects.toThrow("Forbidden");
  });

  it("refuses bad settings", async () => {
    await expect(saveTeamReminder(CHILD, { ...settings, time: "25:00" })).rejects.toThrow("Invalid reminder settings.");
  });
});

describe("setTeamReminderWebhook", () => {
  it("gives today's failed or given-up run a fresh try on a new webhook, keeping who was reminded", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-13T21:00:00Z"));
    db.deliveries = [{ ruleId: "r1", runKey: "2026-11-13", result: "gaveUp", remindedUserIds: ["u2"], failures: 5, nextAttemptAt: null }];
    await setTeamReminderWebhook(PARENT, "https://hooks.example.test/fixed");
    expect(db.deliveries[0]).toMatchObject({ result: "failed", failures: 0, remindedUserIds: ["u2"], nextAttemptAt: new Date("2026-11-13T21:00:00Z") });

    db.deliveries = ["2026-11-13:labLate", "2026-11-12:labLate"].map(runKey =>
      ({ ruleId: "r1", runKey, result: "gaveUp", remindedUserIds: [], failures: 5, nextAttemptAt: null }));
    await setTeamReminderWebhook(PARENT, "https://hooks.example.test/fixed");
    expect(db.deliveries.map(row => row.result)).toEqual(["failed", "gaveUp"]);

    db.deliveries[0].result = "sent";
    await setTeamReminderWebhook(PARENT, "https://hooks.example.test/other");
    expect(db.deliveries[0].result).toBe("sent");
    vi.useRealTimers();
  });

  it("is for admins only and needs https", async () => {
    db.session = { user: { id: "000000000000000000000001", role: "user" } };
    await expect(setTeamReminderWebhook(CHILD, "https://hooks.example.test/mech")).rejects.toThrow("Forbidden");

    db.session = { user: { id: "000000000000000000000001", role: "admin" } };
    await expect(setTeamReminderWebhook(CHILD, "http://hooks.example.test/mech")).rejects.toThrow("https");
    await setTeamReminderWebhook(CHILD, " https://hooks.example.test/mech ");
    expect(db.rules[1].target).toEqual({ url: "https://hooks.example.test/mech" });
    await setTeamReminderWebhook(CHILD, null);
    expect(db.rules[1].target).toEqual({});
  });

  it("creates a switched-off rule for a team without one", async () => {
    db.rules = [];
    await setTeamReminderWebhook(CHILD, "https://hooks.example.test/mech");
    expect(db.rules).toEqual([expect.objectContaining({ teamId: CHILD, enabled: false, target: { url: "https://hooks.example.test/mech" } })]);
  });
});

it("delivers the two opt-in lab notices independently, once each without attendance", async () => {
  await saveTeamReminder(PARENT, { enabled: false, time: "20:00", daysAhead: 7, weekdays: [], labTomorrow: true, labLate: true });
  db.lab.mockResolvedValue([{ start: "2020-01-01", end: null, layer: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], id: "a".repeat(24), status: "OPEN",
    note: "", opens: "19:00", closes: "21:00" }]);
  const send = () => sendDueReminders(evening, "https://overhours.example.test");
  fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
  expect((await send()).map(run => run.result)).toEqual(["failed", "sent"]);
  expect(await send()).toEqual([]);
  await sendDueReminders(new Date(+evening + 300000), "https://overhours.example.test");
  expect(db.deliveries.map(d => d.result)).toEqual(["sent", "sent"]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[1][1].body).toContain("/lab-hours?session=");
});
