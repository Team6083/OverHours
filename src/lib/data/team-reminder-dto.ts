import "server-only";

import { Prisma } from "@/generated/prisma";
import { addDays, calendarDateInZone } from "../attendance";
import { getTimeZone } from "../config";
import { resolveDay } from "../lab-hours";
import { labStatus, labTime } from "../lab-status";
import { objectIdSchema } from "../objectid";
import prisma from "../prisma";
import { canDeliver, ClaimedRun, claimRun, deliver, failRun, finishRun, MAX_FAILURES, recordReminded } from "../reminders/delivery";
import { evaluateRule, findUnanswered } from "../reminders/rules";
import {
    isReminderDue, parseRuleChannel, parseRuleCondition, ReminderSettings, reminderSettingsSchema, slackWebhookTargetSchema,
} from "../team-reminders";
import { toWallTime } from "../zoned-time";
import { getTeamTree, requireAdmin, TeamError } from "./team-dto";

export type TeamReminderDTO = {
  team: { id: string; name: string };
  settings: ReminderSettings;
  hasWebhook: boolean;
  /** Who would be reminded if it went out now. */
  missing: { name: string; dates: string[] }[];
};

const DEFAULT_SETTINGS: ReminderSettings = { enabled: false, weekdays: [], daysAhead: 7, exemptTeamIds: [], time: "20:00" };

function assertValidId(id: string) {
  if (!objectIdSchema.safeParse(id).success) throw new TeamError("Invalid team id.");
}

/** The team's rule the admin page edits: its first "unanswered" rule through Slack. */
const findTeamRule = (teamId: string, db: Prisma.TransactionClient = prisma) => db.reminderRule.findFirst({
  where: { teamId, kind: "unanswered", channel: "slack-webhook" },
  orderBy: { createdAt: "asc" },
});

export async function getTeamReminder(teamId: string): Promise<TeamReminderDTO | null> {
  await requireAdmin();
  assertValidId(teamId);

  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { id: true, name: true } });
  if (!team) return null;

  const rule = await findTeamRule(teamId);
  let settings = DEFAULT_SETTINGS;
  let hasWebhook = false;
  // A rule saved with values that no longer parse shows as unset rather than breaking the page; saving replaces it.
  if (rule) {
    try {
      const condition = parseRuleCondition(rule);
      if (condition.kind === "unanswered") {
        settings = { ...condition.config, exemptTeamIds: condition.config.exemptTeamIds ?? [], enabled: rule.enabled, time: rule.sendTime };
      }
    } catch (error) {
      console.error(`Reminder rule ${rule.id} has an invalid config`, error);
    }
    try {
      hasWebhook = canDeliver(parseRuleChannel(rule));
    } catch (error) {
      console.error(`Reminder rule ${rule.id} has an invalid target`, error);
    }
  }

  const today = calendarDateInZone(new Date(), getTimeZone());
  const missing = await findUnanswered(await getTeamTree(), team.id, settings, today);

  return { team: { id: team.id, name: team.name }, settings, hasWebhook, missing: missing.map(member => ({ name: member.name, dates: member.dates })) };
}

const MAX_SAVE_ATTEMPTS = 5;
// A write conflict, or two first-time lock inserts for the same team hitting the unique index.
const SAVE_CONFLICTS = new Set(["P2034", "P2002"]);

/**
 * Updates the team's rule, or creates it when there is none. The team's lock is written first, so two first saves
 * for the same team (a double submit, two admins) conflict and the retry updates the rule the other created.
 */
async function saveTeamRule(
  teamId: string,
  update: Prisma.ReminderRuleUpdateInput,
  create: Omit<Prisma.ReminderRuleUncheckedCreateInput, "teamId" | "kind" | "channel">,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$transaction(async (tx) => {
        if (await tx.team.count({ where: { id: teamId } }) === 0) throw new TeamError("Team not found.");
        await tx.reminderRuleLock.upsert({ where: { teamId }, create: { teamId }, update: { updatedAt: new Date() } });

        const rule = await findTeamRule(teamId, tx);
        if (rule) {
          await tx.reminderRule.update({ where: { id: rule.id }, data: update });
        } else {
          await tx.reminderRule.create({ data: { ...create, teamId, kind: "unanswered", channel: "slack-webhook" } });
        }
      });
      return;
    } catch (error) {
      if (!SAVE_CONFLICTS.has(String((error as { code?: unknown } | null)?.code)) || attempt >= MAX_SAVE_ATTEMPTS) throw error;
      // Every save must land, so wait a little, at random, rather than colliding again straight away.
      await new Promise(resolve => setTimeout(resolve, attempt * 20 + Math.random() * 40));
    }
  }
}

export async function saveTeamReminder(teamId: string, input: unknown): Promise<void> {
  await requireAdmin();
  assertValidId(teamId);

  const parsed = reminderSettingsSchema.safeParse(input);
  if (!parsed.success) throw new TeamError("Invalid reminder settings.");
  const { enabled, time, ...config } = parsed.data;
  const data = { enabled, sendTime: time, config: { ...config, exemptTeamIds: parsed.data.exemptTeamIds ?? [] } };

  await saveTeamRule(teamId, data, { ...data, target: {} });
}

/** Null removes it. */
export async function setTeamReminderWebhook(teamId: string, url: string | null): Promise<void> {
  await requireAdmin();
  assertValidId(teamId);

  const value = url?.trim() || undefined;
  if (value) {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new TeamError("The webhook must be a URL.");
    }
    if (parsed.protocol !== "https:") throw new TeamError("The webhook must use https.");
  }
  const target = slackWebhookTargetSchema.parse(value ? { url: value } : {});

  await saveTeamRule(teamId, { target }, {
    enabled: DEFAULT_SETTINGS.enabled, sendTime: DEFAULT_SETTINGS.time, target,
    config: { weekdays: DEFAULT_SETTINGS.weekdays, daysAhead: DEFAULT_SETTINGS.daysAhead },
  });

  // A new webhook gets a fresh try today: a run that failed or gave up on the old one may be retried by the next
  // call, with its failures reset. Members it already reminded stay recorded, so they aren't reminded again.
  const rule = value ? await findTeamRule(teamId) : null;
  if (rule) {
    await prisma.reminderDelivery.updateMany({
      where: { ruleId: rule.id, runKey: { startsWith: calendarDateInZone(new Date(), getTimeZone()) }, result: { in: ["failed", "gaveUp"] } },
      data: { result: "failed", failures: 0, nextAttemptAt: new Date() },
    });
  }
}

type LabNotice = "labTomorrow" | "labLate";

async function labNotice(kind: LabNotice, date: string, now: Date, zone: string, appUrl: string, title: string) {
  const late = kind === "labLate";
  const row = await prisma.labSession.findUnique({ where: { date: late ? date : addDays(date, 1) } });
  if (!row || !(row.status || row.regular || row.period)) return null;
  const day = resolveDay(row);
  const end = day.closes ?? row.remindClose;
  if (late && (labStatus(row, now, zone).status !== "lateOpen" || row.opener?.policy === "NOT_REQUIRED"
    || (end && labTime(now, zone) >= end))) return null;
  const zh = process.env.REMINDER_LOCALE === "zh-TW";
  const labels = zh
    ? { OPEN: "會開", CLOSED: "不開", ON_REQUEST: "可開（需預約）", PENDING: "待確認" }
    : { OPEN: "Open", CLOSED: "Closed", ON_REQUEST: "By request", PENDING: "Pending" };
  const summary = late ? (zh ? "實驗室逾時未回報開門" : "Lab opening report overdue")
    : [zh ? "明日實驗室安排" : "Tomorrow’s lab plan", labels[day.status], day.opens && day.opens + "–" + day.closes].filter(Boolean).join(" · ");
  return { title, summary: row.date + " · " + summary, groups: [],
    link: { label: zh ? "查看場次" : "View lab session", url: appUrl + "/lab-hours?session=" + row.id } };
}

export type ReminderRun = { ruleId: string; teamId: string; result: "sent" | "nobodyMissing" | "noWebhook" | "failed" | "gaveUp" };

/**
 * For the scheduler: sends each enabled rule that is due at `now` (once a day, after its time). A run is claimed
 * before sending so overlapping calls don't send twice. A failure after the claim keeps the members already reminded
 * and waits longer after each failure before a later call tries again, leaving them out; after `MAX_FAILURES` the rule
 * is given up for the day. A rule that can't send yet (no webhook) isn't claimed, so adding one later the same day
 * still sends. A rule failing doesn't stop the others.
 */
export async function sendDueReminders(now: Date, appUrl: string): Promise<ReminderRun[]> {
  const timeZone = getTimeZone();
  const wall = toWallTime(now, timeZone);
  const date = calendarDateInZone(now, timeZone);
  const time = `${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`;

  const rules = await prisma.reminderRule.findMany({ where: {}, orderBy: { createdAt: "asc" } });
  const due: { rule: typeof rules[number]; kind?: LabNotice }[] = [];
  for (const rule of rules) {
    if (isReminderDue(rule, time)) due.push({ rule });
    // Lab messages use the same channel but are independent of the attendance switch.
    if (rule.kind !== "unanswered" || !rule.config || typeof rule.config !== "object") continue;
    if ("labTomorrow" in rule.config && rule.config.labTomorrow === true &&
      isReminderDue({ ...rule, enabled: true }, time)) due.push({ rule, kind: "labTomorrow" });
    if ("labLate" in rule.config && rule.config.labLate === true) due.push({ rule, kind: "labLate" });
  }
  if (due.length === 0) return [];

  const tree = await getTeamTree();
  const teams = new Map(tree.map(team => [team.id, team]));
  const runs: ReminderRun[] = [];

  for (const { rule, kind } of due) {
    const runKey = kind ? date + ":" + kind : date;
    const run = (result: ReminderRun["result"]) => runs.push({ ruleId: rule.id, teamId: rule.teamId, result });
    const team = teams.get(rule.teamId);
    if (!team) continue;

    let condition, channel;
    try {
      condition = parseRuleCondition(rule);
      channel = parseRuleChannel(rule);
    } catch (error) {
      console.error(`Reminder rule ${rule.id} has an unknown or invalid kind, config, channel or target`, error);
      run("failed");
      continue;
    }

    if (!canDeliver(channel)) {
      run("noWebhook");
      continue;
    }

    let claim: ClaimedRun;
    let notice;
    try {
      if (kind) {
        notice = await labNotice(kind, date, now, timeZone, appUrl, team.name);
        if (!notice) continue;
      }
      const claimed = await claimRun(rule.id, runKey, now);
      if (!claimed) continue;
      if (claimed === "gaveUp") {
        console.error(`Gave up reminder rule ${rule.id} for ${date}: its run was abandoned or failed ${MAX_FAILURES} times`);
        run("gaveUp");
        continue;
      }
      claim = claimed;
    } catch (error) {
      console.error(`Failed to claim reminder rule ${rule.id}`, error);
      run("failed");
      continue;
    }

    let result: "sent" | "nobodyMissing";
    try {
      // A retry works the message out again, leaving out the members an earlier try already reminded.
      const skipUserIds = new Set(claim.remindedUserIds);
      const message = notice ?? await evaluateRule(condition, { team, tree, date, appUrl, skipUserIds });
      if (notice) await deliver(channel, notice);
      else if (message) await deliver(channel, message, ids => recordReminded(rule.id, runKey, claim, ids));
      result = message || skipUserIds.size > 0 ? "sent" : "nobodyMissing";
    } catch (error) {
      console.error(`Failed to send reminder rule ${rule.id} (try ${claim.failures + 1} of ${MAX_FAILURES})`, error);
      run(await failRun(rule.id, runKey, claim, now).catch(failError => {
        console.error(`Failed to record the failure of reminder rule ${rule.id}`, failError);
        return "failed" as const;
      }));
      continue;
    }

    // Already sent, so a failure to record it keeps the claim rather than sending twice.
    await finishRun(rule.id, runKey, claim, result)
      .catch(error => console.error(`Failed to record reminder rule ${rule.id}`, error));
    run(result);
  }

  return runs;
}
