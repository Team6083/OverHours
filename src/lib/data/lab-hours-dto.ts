import "server-only";

import { datesInRange } from "../attendance";
import { getTimeZone } from "../config";
import { dutyKeys } from "../lab-duties";
import { readCalendar } from "./lab-schedules";
import { labStatus } from "../lab-status";
import prisma from "../prisma";

type Query = { start: string; end: string } | { date: string };

export async function getLabHours(query: Query) {
  const dates = "date" in query ? [query.date] : datesInRange(query.start, query.end);
  if (!dates?.length) throw new Error("Invalid lab date range");
  const { rows } = await readCalendar(dates);
  const ids = new Set(rows.flatMap(row => dutyKeys.flatMap(key => row[key]?.userId ?? [])));
  const users = ids.size ? await prisma.user.findMany({
    where: { id: { in: [...ids] } }, select: { id: true, name: true },
  }) : [];
  const names = new Map(users.map(user => [user.id, user.name]));
  const assignee = (id?: string | null) => id ? { id, name: names.get(id) ?? null } : null;

  const timeZone = getTimeZone();
  const asOf = new Date();
  const sessions = rows.map(row => {
    const { status: plan, opens, closes, note } = row;
    const { status, cancelled, opened, closed } = labStatus(row, asOf, timeZone);
    return {
      id: row.date, date: row.date, plan, opens, closes, note, status, cancelled,
      remindOpen: plan === "OPEN" && !opens ? row.remindOpen : null,
      remindClose: plan === "OPEN" && !closes ? row.remindClose : null,
      openedAt: opened?.at ?? null, closedAt: closed?.at ?? null,
      openerRequired: plan === "OPEN" && row.opener?.policy !== "NOT_REQUIRED",
      opener: assignee(row.opener?.userId), closer: assignee(row.closer?.userId),
      updatedAt: row.updatedAt, claimPath: `/lab-hours?session=${row.date}`,
    };
  });
  return { timeZone, asOf, sessions };
}
