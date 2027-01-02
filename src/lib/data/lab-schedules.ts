import type { Prisma } from "@/generated/prisma";
import { addDays, weekdayOf } from "@/lib/attendance";
import { resolveDay, type Rule } from "@/lib/lab-hours";
import prisma from "@/lib/prisma";

type Tx = Prisma.TransactionClient;

export async function lockSchedules(tx: Tx) {
  await tx.labScheduleLock.upsert({
    where: { id: "calendar" }, create: { id: "calendar" }, update: { revision: { increment: 1 } },
  });
}

export function schedulesFrom(tx: Tx, start: string, end?: string) {
  return tx.labSchedule.findMany({
    where: { ...(end && { start: { lte: end } }), OR: [{ end: null }, { end: { gte: start } }] },
  });
}

export async function firstEditableDate(tx: Tx, today: string) {
  const session = await tx.labSession.findUnique({ where: { date: today }, select: { reports: true } });
  return session?.reports.length ? addDays(today, 1) : today;
}

export async function readCalendar(dates: string[], adminFrom?: string, tx: Tx = prisma) {
  const sorted = [...new Set(dates)].sort();
  const start = adminFrom && adminFrom < sorted[0] ? adminFrom : sorted[0];
  const [rules, sessions] = await Promise.all([
    schedulesFrom(tx, start, adminFrom ? undefined : sorted.at(-1)),
    tx.labSession.findMany({ where: { date: { in: sorted } } }),
  ]);
  const byDate = new Map(sessions.map(s => [s.date, s]));
  const rows = sorted.flatMap(date => {
    const day = resolveDay(rules, date);
    const session = byDate.get(date);
    if (!day) return [];
    const cancelled = day.layer === "single" && day.status === "CLOSED" &&
      resolveDay(rules.filter(r => r.layer !== "single"), date)?.status === "OPEN";
    return [{
      ...day, cancelled, roster: session?.roster ?? null, stored: !!session, updatedAt: session?.updatedAt ?? null,
      opener: session?.opener ?? null, closer: session?.closer ?? null,
      remindOpen: session?.remindOpen ?? null, remindClose: session?.remindClose ?? null, reports: session?.reports ?? [],
    }];
  });
  return { rules, rows, sessions };
}

export function singleDay(date: string, plan: Pick<Rule, "status" | "opens" | "closes" | "note">): Rule {
  const { status, opens, closes, note } = plan;
  return { layer: "single", start: date, end: date, weekdays: [weekdayOf(date)], status, opens, closes, note };
}

export type CalendarDay = Awaited<ReturnType<typeof readCalendar>>["rows"][number];
