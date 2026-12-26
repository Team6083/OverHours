import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { Badge, Box, Button, HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { LuCalendarDays } from "react-icons/lu";

import { getTimeZone } from "@/lib/config";
import { labStatus, labTime } from "@/lib/lab-status";
import { dutyKeys } from "@/lib/lab-duties";
import { resolveDay } from "@/lib/lab-hours";
import prisma from "@/lib/prisma";

import LabControls from "./LabControls";

async function loadPlan(date: string) {
  try {
    const row = await prisma.labSession.findUnique({ where: { date } });
    if (!row) return null;
    const day = resolveDay(row);
    const ids = [...dutyKeys.flatMap(key => row[key]?.userId ?? []), ...row.reports.map(r => r.actorId)];
    const [users, t, duty] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      getTranslations("LabHours"), getTranslations("LabDuties"),
    ]);
    return { row, day, users, t, duty };
  } catch (error) {
    console.error("Failed to load today's lab schedule", error);
    return null;
  }
}

export default async function TodayLab({ date, viewer, admin, names }: { date: string; viewer: string; admin: boolean; names: string[] }) {
  const plan = await loadPlan(date);
  if (!plan) return null;
  const { row, day, users, t, duty } = plan;
  const live = await getTranslations("LabStatus");
  const zone = getTimeZone();
  const { status, next, opened, closed } = labStatus(row, new Date(), zone);
  const last = closed ?? opened;
  const palette = { open: "green", lateOpen: "orange", lateClose: "orange", early: "orange",
    pending: "orange", scheduled: "blue", closed: "gray", off: "gray", cancelled: "red" };
  return <Stack gap={2} mb={4} pb={4} borderBottomWidth="1px">
    <HStack gap={2}>
      <Text fontWeight="semibold">{duty("todayPlan")}</Text>
      <Badge colorPalette={palette[status]}>{live(status)}</Badge>
      <Button asChild size="xs" variant="ghost" ms="auto">
        <Link href="/lab-hours"><LuCalendarDays />{duty("weekLink")}</Link>
      </Button>
    </HStack>
    <Box asChild>
      <Link href={`/lab-hours?session=${row.id}`}>
        <Text truncate fontSize="sm" color="fg.muted">
          {[day.opens ? day.opens + "–" + day.closes : t(day.status), day.note].filter(Boolean).join(" · ")}
        </Text>
        {day.status === "OPEN" && <SimpleGrid columns={2} gap={2} mt={1}>
          {dutyKeys.map(key => <Text key={key} truncate fontSize="sm">
            <Box as="span" color="fg.muted" me={2}>{duty(key)}</Box>
            {users.find(user => user.id === row[key]?.userId)?.name ?? duty(row[key]?.userId ? "unknown" : "vacant")}
          </Text>)}
        </SimpleGrid>}
      </Link>
    </Box>
    {[opened, closed].map(report => report && <Text key={report.kind} fontSize="sm" truncate>
      {live(report.kind === "open" ? "openedAt" : "closedAt", {
        time: labTime(report.at, zone),
        name: users.find(user => user.id === report.actorId)?.name ?? duty("unknown"),
      })}
    </Text>)}
    <LabControls key={row.updatedAt.getTime()} snapshot={{ id: row.id, date, revision: row.updatedAt.getTime() }}
      names={names} next={next} undo={last && (admin || last.actorId === viewer) ? closed ? "close" : "open" : null}
      reminders={admin && day.status === "OPEN" && !day.opens
        ? { start: row.remindOpen, end: row.remindClose } : null} />
  </Stack>;
}
