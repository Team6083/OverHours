"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button, type ButtonProps, Card, HStack, IconButton, SimpleGrid, Text } from "@chakra-ui/react";
import { LuCalendarDays, LuChevronLeft, LuChevronRight } from "react-icons/lu";

import { addDays } from "@/lib/attendance";
import { TodayButton } from "./TodayButton";

export const DATE_LABEL = { whiteSpace: "nowrap", w: "4.6em", flexShrink: 0, textAlign: "center", fontVariantNumeric: "tabular-nums" } as const;

export function MonthOverviewButton(props: { onClick: () => void }) {
  const t = useTranslations("Attendance");
  return (
    <IconButton size="xs" variant="ghost" aria-label={t("calendar.openHint")} onClick={props.onClick}>
      <LuCalendarDays />
    </IconButton>
  );
}

export function DayControls({ date, label, today, move, month }: {
  date: string; label: string; today: string; move: (date: string) => void; month: () => void;
}) {
  const t = useTranslations("Attendance");
  return <HStack gap={1}>
    <IconButton size="xs" variant="ghost" aria-label={t("day.previous")} onClick={() => move(addDays(date, -1))}>
      <LuChevronLeft />
    </IconButton>
    <Card.Title {...DATE_LABEL}>{label}</Card.Title>
    <IconButton size="xs" variant="ghost" aria-label={t("day.next")} onClick={() => move(addDays(date, 1))}>
      <LuChevronRight />
    </IconButton>
    <TodayButton isToday={date === today} onClick={() => move(today)} />
    <MonthOverviewButton onClick={month} />
  </HStack>;
}

export function WeekStrip<T extends { date: string }>({ days, selected, today, label, select, summary }: {
  days: T[]; selected: string; today: string; label: (date: string) => string;
  select: (date: string) => void; summary: (day: T) => ReactNode;
}) {
  const format = useFormatter();
  return <SimpleGrid columns={7} gap={1.5}>
    {days.map(day => {
      const weekday = format.dateTime(new Date(`${day.date}T00:00:00Z`), { timeZone: "UTC", weekday: "short" });
      const active = day.date === selected;
      return <Button key={day.date} variant="outline" colorPalette={active ? "brand" : "gray"}
        bg={active ? "brand.subtle" : undefined} borderColor={active ? "brand.solid" : undefined}
        rounded="lg" height="auto" minW={0} px={0} py={1.5} flexDirection="column" gap={0}
        aria-pressed={active} aria-label={label(day.date)} onClick={() => select(day.date)}>
        <Text fontSize="2xs" color="fg.muted">{weekday}</Text>
        <Text fontSize="md" fontWeight={day.date === today ? "bold" : "medium"} color={day.date < today ? "fg.muted" : undefined}>
          {Number(day.date.slice(8))}
        </Text>
        <Text fontSize="2xs" fontWeight="semibold" whiteSpace="nowrap">{summary(day)}</Text>
      </Button>;
    })}
  </SimpleGrid>;
}

export function WeekOption({ active, palette, ...props }: ButtonProps & { active: boolean; palette: string }) {
  return <Button size="xs" rounded="full" px={{ base: 2.5, md: 3 }}
    variant={active ? "solid" : "outline"} colorPalette={active ? palette : "gray"}
    color={active ? undefined : "fg.muted"} {...props} />;
}
