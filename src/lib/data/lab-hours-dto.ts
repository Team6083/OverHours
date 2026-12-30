import "server-only";

import { getTimeZone } from "../config";
import { dutyKeys } from "../lab-duties";
import { resolveDay } from "../lab-hours";
import { labStatus } from "../lab-status";
import prisma from "../prisma";

type Query = { start: string; end: string } | { id: string };

export async function getLabHours(query: Query) {
  const stored = await prisma.labSession.findMany({
    where: "id" in query ? { id: query.id } : { date: { gte: query.start, lte: query.end } },
    orderBy: { date: "asc" },
  });
  const rows = stored.filter(row => row.status || row.period || row.regular);
  const ids = new Set(rows.flatMap(row => dutyKeys.flatMap(key => row[key]?.userId ?? [])));
  const users = ids.size ? await prisma.user.findMany({
    where: { id: { in: [...ids] } }, select: { id: true, name: true },
  }) : [];
  const names = new Map(users.map(user => [user.id, user.name]));
  const assignee = (id?: string | null) => id ? { id, name: names.get(id) ?? null } : null;

  const timeZone = getTimeZone();
  const asOf = new Date();
  const sessions = rows.map(row => {
    const { status: plan, opens, closes, note } = resolveDay(row);
    const { status, cancelled, opened, closed } = labStatus(row, asOf, timeZone);
    return {
      id: row.id, date: row.date, plan, opens, closes, note, status, cancelled,
      remindOpen: plan === "OPEN" && !opens ? row.remindOpen : null,
      remindClose: plan === "OPEN" && !closes ? row.remindClose : null,
      openedAt: opened?.at ?? null, closedAt: closed?.at ?? null,
      openerRequired: plan === "OPEN" && row.opener?.policy !== "NOT_REQUIRED",
      opener: assignee(row.opener?.userId), closer: assignee(row.closer?.userId),
      updatedAt: row.updatedAt, claimPath: `/lab-hours?session=${row.id}`,
    };
  });
  return { timeZone, asOf, sessions };
}
