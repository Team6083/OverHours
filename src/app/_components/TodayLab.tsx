import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { Badge, Box, Button, Collapsible, HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { LuCalendarDays, LuChevronDown, LuUserRound } from "react-icons/lu";

import UserAvatar from "@/components/user/UserAvatar";
import { getTimeZone } from "@/lib/config";
import { dutyKeys } from "@/lib/lab-duties";
import { resolveDay } from "@/lib/lab-hours";
import { labStatus, labTime } from "@/lib/lab-status";
import prisma from "@/lib/prisma";

type Props = {
  date: string;
  names: Record<string, string>;
  images: Record<string, string | undefined>;
};

export default async function TodayLab({ date, names, images }: Props) {
  const row = await prisma.labSession.findUnique({ where: { date } }).catch(error => {
    console.error("Failed to load today's lab schedule", error);
    return null;
  });
  if (!row || (!row.status && !row.period && !row.regular)) return null;
  const day = resolveDay(row);
  const [live, duty] = await Promise.all([getTranslations("LabStatus"), getTranslations("LabDuties")]);
  const zone = getTimeZone();
  const { status, opened, closed } = labStatus(row, new Date(), zone);
  const label = live(status);
  const color = { open: "green", lateOpen: "orange", lateClose: "orange", early: "orange",
    onRequest: "cyan", pending: "orange", scheduled: "blue", closed: "gray", off: "gray", cancelled: "red",
    unclosed: "orange", unopened: "gray" }[status];
  const reports = { opener: opened, closer: closed };

  function person(id: string | null | undefined, showName = false) {
    const name = id ? names[id] ?? duty("unknown") : duty("vacant");
    return <HStack gap={1} minW={0} title={name}>
      {id && names[id] ? <UserAvatar name={name} image={images[id]} size="xs" halo={false} />
        : <Box display="grid" placeItems="center" boxSize={7} rounded="full" borderWidth="1px" color="fg.muted"><LuUserRound /></Box>}
      {showName && <Text truncate>{name}</Text>}
    </HStack>;
  }

  return <Collapsible.Root mb={4} pb={3} borderBottomWidth="1px">
    <Collapsible.Trigger display="flex" alignItems="center" w="full" gap={2} cursor="pointer" fontSize="sm" whiteSpace="nowrap">
      <Badge colorPalette={color}>{label}</Badge>
      <HStack ms="auto" gap={3}>
        {(day.status === "OPEN" || opened) && dutyKeys.map(key => <HStack key={key} gap={1}>
          <Text color="fg.muted">{duty(key)}</Text>
          {!reports[key] && row[key]?.policy === "NOT_REQUIRED" ? duty("NOT_REQUIRED") : person(reports[key]?.actorId ?? row[key]?.userId)}
        </HStack>)}
        <Collapsible.Indicator _open={{ transform: "rotate(180deg)" }}><LuChevronDown aria-hidden /></Collapsible.Indicator>
      </HStack>
    </Collapsible.Trigger>
    <Collapsible.Content><Stack gap={2} pt={3} fontSize="sm">
      <HStack>
        <Link href={`/lab-hours?session=${row.id}`}>{duty("todayPlan")}</Link>
        <Button asChild size="xs" variant="ghost" ms="auto">
          <Link href="/lab-hours"><LuCalendarDays />{duty("weekLink")}</Link>
        </Button>
      </HStack>
      {(day.opens || day.note) && <Text color="fg.muted" overflowWrap="anywhere">
        {[day.opens && day.opens + "–" + day.closes, day.note].filter(Boolean).join(" · ")}
      </Text>}
      {day.status === "OPEN" && <SimpleGrid columns={2} gap={2}>
        {dutyKeys.map(key => <HStack key={key} gap={1} minW={0}>
          <Text color="fg.muted" whiteSpace="nowrap">{duty(key)}</Text>
          {row[key]?.policy === "NOT_REQUIRED" ? duty("NOT_REQUIRED") : person(row[key]?.userId, true)}
        </HStack>)}
      </SimpleGrid>}
      {dutyKeys.map(key => {
        const report = reports[key];
        return report && <HStack key={key}>
          <Text whiteSpace="nowrap">{live(key === "opener" ? "openedAt" : "closedAt", { time: labTime(report.at, zone) })}</Text>
          {person(report.actorId, true)}
        </HStack>;
      })}
    </Stack></Collapsible.Content>
  </Collapsible.Root>;
}
