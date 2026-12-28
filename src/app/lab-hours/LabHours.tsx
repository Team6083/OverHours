import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { HStack, Stack, Text } from "@chakra-ui/react";

import { auth, Role } from "@/auth";
import { addDays, isCalendarDate, isMonth, monthDates, shortDate, weekDates, weekStartOf } from "@/lib/attendance";
import { getTimeZone } from "@/lib/config";
import { getToday } from "@/lib/data/attendance-dto";
import { getChecklist } from "@/lib/data/closing-checklist";
import { getAllCurrentlyInTimelogDTOs } from "@/lib/data/timelog-dto";
import { getAllUserNames } from "@/lib/data/user-dto";
import { type Duty, dutyKeys, eligibleFor, vacant } from "@/lib/lab-duties";
import { resolveDay, sessionId } from "@/lib/lab-hours";
import { rosterView } from "@/lib/lab-shifts";
import { activeReports, canUndoReport, labStatus } from "@/lib/lab-status";
import prisma from "@/lib/prisma";
import { redirectToSignIn } from "@/lib/require-sign-in";
import { parseLocalizedNames, teamDisplayName } from "@/lib/team-names";
import ChecklistSettings from "./ChecklistSettings";
import Schedule from "./Schedule";
import LabControls from "../_components/LabControls";

export type Params = { start?: string; view?: string; month?: string; session?: string };

export default async function LabHours({ searchParams, manage = false }: { searchParams: Promise<Params>; manage?: boolean }) {
  const session = await auth();
  if (!session?.user.id) return redirectToSignIn();
  const today = getToday();
  const { start, view, month, session: target } = await searchParams;
  const viewer = session.user.id;
  const isAdmin = session.user.role === Role.ADMIN;
  const admin = manage && isAdmin;
  if (manage && !admin) return null;
  let linked: string | undefined;
  if (target !== undefined) {
    if (!sessionId.safeParse(target).success) notFound();
    const day = await prisma.labSession.findUnique({ where: { id: target }, select: { date: true } });
    // An admin may have just deleted this day from its own link.
    if (!day && !manage) notFound();
    linked = day?.date;
  }
  const anchor = linked ?? (typeof start === "string" && isCalendarDate(start) && start >= "0001-01-08" && start < "9999-12-01" ? start : today);
  const calendar = !linked && view === "month"
    ? (typeof month === "string" && isMonth(month) && month < "9999-12" ? month : anchor.slice(0, 7))
    : null;
  const dates = weekDates(weekStartOf(anchor));
  const requested = calendar ? [...dates, ...monthDates(calendar)] : dates;
  const rows = await prisma.labSession.findMany({
    where: { date: { in: requested } },
  });

  const ids = rows.flatMap(row => [
    ...dutyKeys.flatMap(key => row[key]?.userId ?? []),
    ...row.roster?.duties.flatMap(d => d.shifts.flatMap(s => s.userId ?? [])) ?? [],
  ]);
  const [members, groups, user, locale] = await Promise.all([
    prisma.user.findMany({
      where: admin ? {} : { id: { in: ids } },
      select: { id: true, name: true }, orderBy: { name: "asc" },
    }),
    prisma.team.findMany({ select: { id: true, name: true, parentTeamId: true, localizedNames: true }, orderBy: { name: "asc" } }),
    prisma.user.findUnique({ where: { id: viewer }, select: { teamIds: true } }),
    getLocale(),
  ]);
  const teams = groups.map(group => ({
    id: group.id, parentTeamId: group.parentTeamId ?? undefined,
    name: teamDisplayName({ name: group.name, localizedNames: parseLocalizedNames(group.localizedNames) }, locale),
  }));
  function dutyView(duty: Duty | null) {
    const value = duty ?? vacant;
    return {
      ...value, name: members.find(m => m.id === value.userId)?.name ?? null,
      teamName: teams.find(team => team.id === value.teamId)?.name ?? null,
      eligible: isAdmin || eligibleFor(value, user?.teamIds ?? [], teams),
    };
  }
  const names = new Map(members.map(m => [m.id, m.name]));
  const days = rows.map(row => {
    const day = resolveDay(row);
    return {
      ...day, checklist: activeReports(row.reports)[1]?.checklist,
      duties: { opener: dutyView(row.opener), closer: dutyView(row.closer) },
      coverage: rosterView(day, row.roster, names),
      editor: admin && day.status === "OPEN" && day.date >= today
        ? { revision: row.updatedAt.getTime(), duties: row.roster?.duties ?? [] } : undefined,
    };
  });
  const now = new Date();
  const zone = getTimeZone();
  const yesterday = addDays(today, -1);
  const candidates = [];
  if (dates.includes(today)) {
    if (!admin) {
      const prev = rows.find(item => item.date === yesterday) ?? await prisma.labSession.findUnique({ where: { date: yesterday } });
      if (prev && (prev.status || prev.period || prev.regular)) candidates.push(prev);
    }
    const currentRow = rows.find(item => item.date === today);
    if (currentRow) candidates.push(currentRow);
  }
  const bars = candidates.flatMap(item => {
    const day = resolveDay(item);
    const { status, next, opened, closed } = labStatus(item, now, zone);
    const last = closed ?? opened;
    const reminders = admin && item.date === today && day.status === "OPEN" && !day.opens
      ? { start: item.remindOpen, end: item.remindClose } : null;
    const undo = !admin && last && canUndoReport(item.date, opened, closed, now, zone) && (isAdmin || last.actorId === viewer)
      ? closed ? "close" as const : "open" as const : null;
    const activeNext = admin ? null : next;
    if (!(admin ? reminders : activeNext || undo)) return [];
    return [{ item, status, next: activeNext, undo, reminders }];
  });
  const needsClose = bars.some(bar => bar.next === "close");
  const template = admin || needsClose ? await getChecklist() : undefined;
  let reporting;
  if (bars.length) {
    const [t, duty, logs, users] = await Promise.all([
      getTranslations("LabStatus"), getTranslations("LabDuties"),
      needsClose ? getAllCurrentlyInTimelogDTOs() : [],
      needsClose ? getAllUserNames() : [],
    ]);
    const names = new Map(users.map(user => [user.id, user.name]));
    const inside = logs.map(log => names.get(log.userId) ?? duty("unknown"));
    reporting = <Stack gap={2}>
      {bars.map(({ item, status, next, undo, reminders }) => <HStack key={item.id} wrap="wrap" justify="space-between">
        <Text fontSize="sm">{item.date === today ? duty("todayPlan") : shortDate(item.date)} · {t(status)}</Text>
        <LabControls key={item.id} template={template} snapshot={{ id: item.id, date: item.date, revision: item.updatedAt.getTime() }}
          next={next} undo={undo} reminders={reminders} names={inside} />
      </HStack>)}
    </Stack>;
  }
  const tools = admin && template ? <HStack wrap="wrap" justify="space-between">
    <ChecklistSettings key={template.version} template={template} />
    {reporting}
  </HStack> : reporting;
  return <Schedule reporting={tools} key={`${target}:${anchor}`} {...{ dates, anchor, today, calendar, linked }} rows={days}
    zone={zone} context={{ viewer, admin, today, members: admin ? members : [], teams: admin ? teams : [] }} />;
}
