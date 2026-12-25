"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";


import { Badge, Box, Button, Card, CloseButton, Dialog, Flex, HStack, Icon, IconButton, Portal, Stack, Text } from "@chakra-ui/react";
import { PageColumn, TitleBar } from "@team6083/ui";
import { LuCalendarDays, LuCalendarPlus, LuChevronLeft, LuChevronRight, LuCircleCheck, LuCircleHelp, LuCircleX, LuMinus } from "react-icons/lu";

import MonthGrid from "@/components/common/MonthGrid";
import { addDays } from "@/lib/attendance";
import type { LabDay } from "@/lib/lab-hours";
import HoursForm from "./HoursForm";

const colors = { OPEN: "green", CLOSED: "red", PENDING: "orange", empty: "gray" };
const symbols = { OPEN: LuCircleCheck, PENDING: LuCircleHelp, CLOSED: LuCircleX, empty: LuMinus };

function PlanIcon({ value }: { value: keyof typeof symbols }) {
  return <Icon as={symbols[value]} aria-hidden="true" boxSize="4" strokeWidth={2.5}
    color={value === "empty" ? "fg.muted" : `${colors[value]}.fg`} />;
}

type Props = {
  dates: string[]; anchor: string; today: string; calendar: string | null; rows: LabDay[]; zone: string; admin: boolean;
};

export default function Schedule({ dates, anchor, today, calendar, rows, zone, admin }: Props) {
  const t = useTranslations("LabHours");
  const attendance = useTranslations("Attendance");
  const locale = useLocale();
  const [selected, select] = useState<string | null>(null);
  const byDate = new Map(rows.map(row => [row.date, row]));
  const current = selected ? byDate.get(selected) : undefined;
  const fmt = (date: string, options: Intl.DateTimeFormatOptions) =>
    new Date(date).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
  const full = (date: string) => fmt(date, { month: "short", day: "numeric", weekday: "short" });
  const router = useRouter();
  const [picked, setPicked] = useState(anchor);
  const url = (date: string) => `/lab-hours?start=${date}`;
  const monthUrl = (month: string) => `${url(anchor)}&view=month&month=${month}`;
  const close = () => {
    select(null);
    if (calendar) router.replace(url(anchor), { scroll: false });
  };
  const shift = (n: number) => url(addDays(anchor, n * 7));
  const title = dates[0].slice(5).replace("-", "/") + " – " + dates[6].slice(5).replace("-", "/");
  const status = (row?: LabDay) => {
    const value = row?.status ?? "empty";
    return <Badge colorPalette={colors[value]} size="sm" px="1" maxW="full" whiteSpace="normal"
      overflowWrap="anywhere">{t(value)}</Badge>;
  };

  return <PageColumn><Stack gap="6">
    <TitleBar level={1} title={t("title")} description={zone}
      end={admin && <Button size="sm" onClick={() => select("series")}><LuCalendarPlus />{t("create")}</Button>} />
    <Stack gap="3">
      <Flex wrap="wrap" justify="space-between" align="center" gap="2">
        <Flex align="center" gap="1">
          <IconButton asChild aria-label={t("previous")} variant="ghost" size="sm"><Link href={shift(-1)}><LuChevronLeft /></Link></IconButton>
          <TitleBar title={title} />
          <IconButton asChild aria-label={t("following")} variant="ghost" size="sm"><Link href={shift(1)}><LuChevronRight /></Link></IconButton>
        </Flex>
        <Flex gap="1" ms="auto">
          <Button asChild size="sm" variant="outline"><Link href={url(today)}>{t("today")}</Link></Button>
          <IconButton size="xs" variant="ghost" aria-label={t("month")} title={t("month")}
            onClick={() => router.replace(monthUrl(picked.slice(0, 7)), { scroll: false })}>
            <LuCalendarDays />
          </IconButton>
        </Flex>
      </Flex>
      <Card.Root overflow="hidden">
        {dates.map(date => {
          const row = byDate.get(date);
          return <Button key={date} variant="ghost" justifyContent="start" h="auto" py="3"
            borderTopWidth={date === dates[0] ? "0" : "1px"} rounded="none" onClick={() => select(date)}>
            <Text color={date === today ? "brand.fg" : undefined}>{full(date)}</Text>
            {status(row)}
            <Box minW="0" textAlign="start">
              {row?.opens && <Text fontVariantNumeric="tabular-nums">{row.opens}–{row.closes}</Text>}
              <Text truncate color="fg.muted">{row?.note}</Text>
            </Box>
          </Button>;
        })}
      </Card.Root>
      <Text color="fg.muted" fontSize="sm">{t("description")}</Text>
    </Stack>
    <Dialog.Root size="sm" placement="center" scrollBehavior="inside" lazyMount unmountOnExit
      open={!!calendar || !!selected} onOpenChange={e => { if (!e.open) close(); }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content h={calendar ? "min(34rem, 85dvh)" : undefined}>
            <Dialog.Header pe={12}>
              <HStack gap={1}>
                {calendar && <IconButton size="xs" variant="ghost" aria-label={attendance("back")}
                  onClick={() => selected ? select(null) : close()}>
                  <LuChevronLeft />
                </IconButton>}
                <Dialog.Title>{!selected ? t("month") : selected === "series" ? t("create") : full(selected)}</Dialog.Title>
                {selected && selected !== "series" && status(current)}
              </HStack>
            </Dialog.Header>
            <Dialog.Body pb={6}>
              {calendar && !selected && <MonthGrid month={calendar} selected={picked} today={today}
                onMonthChange={month => router.replace(monthUrl(month), { scroll: false })}
                onSelectDate={date => { setPicked(date); select(date); }}
                dayContent={date => {
                  const row = byDate.get(date);
                  const label = [full(date), t(row?.status ?? "empty"), row?.opens, row?.closes, row?.note].filter(Boolean).join(" ");
                  return { label, content: <PlanIcon value={row?.status ?? "empty"} /> };
                }}>
                <Flex justify="center" wrap="wrap" gap="3" fontSize="xs" color="fg.muted">
                  {(["OPEN", "PENDING", "CLOSED", "empty"] as const).map(value =>
                    <Flex key={value} align="center" gap="1"><PlanIcon value={value} />{t(value)}</Flex>)}
                </Flex>
              </MonthGrid>}
              {selected && <>{admin ? <HoursForm key={selected} row={current} series={selected === "series"}
                  start={selected === "series" ? (dates.includes(today) ? today : anchor) : selected}
                  onDone={date => {
                      select(null);
                      if (calendar && date.slice(0, 7) !== calendar) return monthUrl(date.slice(0, 7));
                      if (!calendar && !dates.includes(date)) return url(date);
                    }} /> :
                  <Stack gap="3">
                    {current?.opens && <Text>{current.opens} – {current.closes}</Text>}
                    <Text overflowWrap="anywhere">{current?.note}</Text>
                    <Button variant="outline" onClick={() => select(null)}>{t("dismiss")}</Button>
                  </Stack>}</>}
            </Dialog.Body>
            <Dialog.CloseTrigger asChild><CloseButton size="sm" /></Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  </Stack></PageColumn>;
}
