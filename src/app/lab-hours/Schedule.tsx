"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";


import { Badge, Box, Button, CloseButton, Dialog, Flex, HStack, Icon, IconButton, Portal, Stack, Text } from "@chakra-ui/react";
import { PageColumn } from "@team6083/ui";
import { LuChevronLeft, LuCheck, LuCircleCheck, LuCircleHelp, LuCircleX, LuMinus } from "react-icons/lu";

import MonthGrid from "@/components/common/MonthGrid";
import type { ClosingSnapshot } from "@/generated/prisma";
import { type Duties, type DutyContext } from "@/lib/lab-duties";
import type { ShiftDay } from "@/lib/lab-shifts";
import { ChecklistResult } from "./ClosingChecklist";
import DutiesPanel from "./DutiesPanel";
import HoursForm from "./HoursForm";
import { ShiftDraft } from "./Shifts";
import LabWeek from "./LabWeek";

const colors = { OPEN: "green", ON_REQUEST: "cyan", CLOSED: "red", PENDING: "orange", empty: "gray" };
const symbols = { OPEN: LuCircleCheck, ON_REQUEST: LuCheck, PENDING: LuCircleHelp, CLOSED: LuCircleX, empty: LuMinus };

function PlanIcon({ value }: { value: keyof typeof symbols }) {
  return <Icon as={symbols[value]} aria-hidden="true" boxSize="4" strokeWidth={2.5}
    color={value === "empty" ? "fg.muted" : `${colors[value]}.fg`} />;
}

type Props = {
  canManage: boolean; listing: Pick<ShiftDay, "id" | "date" | "layer" | "status">[];
  reporting?: React.ReactNode;
  dates: string[]; anchor: string; today: string; calendar: string | null; rows: (ShiftDay & { duties: Duties; checklist?: ClosingSnapshot | null })[]; zone: string; context: DutyContext; linked?: string;
};

export default function Schedule({ reporting, canManage, listing, dates, anchor, today, calendar, rows, zone, context, linked }: Props) {
  const { admin } = context;
  const duty = useTranslations("LabDuties");
  const t = useTranslations("LabHours");
  const attendance = useTranslations("Attendance");
  const locale = useLocale();
  const [selected, select] = useState<string | null>(linked ?? null);
  const byDate = new Map(rows.map(row => [row.date, row]));
  const current = selected ? byDate.get(selected) : undefined;
  const fmt = (date: string, options: Intl.DateTimeFormatOptions) =>
    new Date(date).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
  const full = (date: string) => fmt(date, { month: "short", day: "numeric", weekday: "short" });
  const router = useRouter();
  const [picked, setPicked] = useState(anchor);
  const [dirty, setDirty] = useState(false);
  const [weekShift, markWeek] = useState(false);
  const [modalShift, markModal] = useState(false);
  const canExitDialog = () => !modalShift || window.confirm(attendance("week.unsavedBody"));
  const canLeave = () => (!dirty && !weekShift && !modalShift) || window.confirm(attendance("week.unsavedBody"));
  const url = (date: string, edit = admin) => `/lab-hours?start=${date}${edit ? "&manage=1" : ""}`;
  const monthUrl = (month: string) => `${url(anchor)}&view=month&month=${month}`;
  const close = () => {
    if (!canExitDialog()) return;
    select(null);
    if (calendar || linked) router.replace(url(anchor), { scroll: false });
  };
  const status = (row?: ShiftDay) => {
    const value = row?.status ?? "PENDING";
    return <Badge colorPalette={colors[value]} size="sm" px="1" justifyContent="center" whiteSpace="nowrap">{t(value)}</Badge>;
  };

  const form = selected && admin && <HoursForm key={`${selected}:${current?.layer}`} row={current} series={selected === "series"}
    start={selected === "series" ? (dates.includes(today) ? today : anchor) : selected}
    onDone={date => {
      select(null);
      if (linked) return canLeave() ? url(date) : undefined;
      if (calendar && date.slice(0, 7) !== calendar) return monthUrl(date.slice(0, 7));
      if (!calendar && !dates.includes(date) && canLeave()) return url(date);
    }} />;

  return <PageColumn><Stack gap="6">
    {reporting}
    {canManage && <Flex gap={2} justify="end" wrap="wrap">
      {admin && <Button size="sm" variant="outline" onClick={() => select("series")}>{t("createLabel")}</Button>}
      <Button size="sm" variant="outline" onClick={() => { if (canLeave()) router.push(url(anchor, !admin)); }}>
        {t(admin ? "viewMember" : "viewAdmin")}
      </Button>
    </Flex>}
    {admin && <details>
      <summary style={{ cursor: "pointer" }}>{t("listing")} ({listing.length})</summary>
      <Stack mt={2} maxH="16rem" overflowY="auto">
        {!listing.length && <Text>{t("none")}</Text>}
        {listing.map(item => <Button key={item.id} size="sm" variant="ghost" justifyContent="start" flexShrink={0}
          onClick={() => { if (canLeave()) router.push(url(item.date) + "&session=" + item.id); }}>
          {item.date} · {t(item.layer)} <Badge colorPalette={colors[item.status]}>{t(item.status)}</Badge>
        </Button>)}
      </Stack>
    </details>}
    <ShiftDraft.Provider value={markWeek}>
    <LabWeek weekShift={weekShift} setDirty={setDirty} {...{ dates, anchor, today, byDate, context, select, status }}
      mark={row => <PlanIcon value={row?.status ?? "PENDING"} />}
      go={date => router.push(url(date), { scroll: false })}
      month={date => {
        setPicked(date);
        router.replace(monthUrl(date.slice(0, 7)), { scroll: false });
      }} />
    </ShiftDraft.Provider>
    <Text color="fg.muted" fontSize="xs">{zone}</Text>
    <Dialog.Root size="sm" placement="center" scrollBehavior="inside" lazyMount unmountOnExit
      open={!!calendar || !!selected} onOpenChange={e => { if (!e.open) close(); }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content h={calendar ? "min(34rem, 85dvh)" : undefined}>
            <Dialog.Header pe={12}>
              <HStack gap={1}>
                {calendar && <IconButton size="xs" variant="ghost" aria-label={attendance("back")}
                  onClick={() => selected ? canExitDialog() && select(null) : close()}>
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
                  const label = [full(date), t(row?.status ?? "PENDING"), row?.opens, row?.closes, row?.note].filter(Boolean).join(" ");
                  return { label, content: <PlanIcon value={row?.status ?? "PENDING"} /> };
                }}>
                <Flex justify="center" wrap="wrap" gap="3" fontSize="xs" color="fg.muted">
                  {(["OPEN", "ON_REQUEST", "CLOSED", "PENDING"] as const).map(value =>
                    <Flex key={value} align="center" gap="1"><PlanIcon value={value} />{t(value)}</Flex>)}
                </Flex>
              </MonthGrid>}
              {current && <ShiftDraft.Provider value={markModal}><DutiesPanel key={current.id} day={current} context={context} /></ShiftDraft.Provider>}
              {current?.checklist && <ChecklistResult key={`checklist:${current.id}`} snapshot={current.checklist} />}
              {current && admin && !modalShift ? <details key={selected}>
                <summary style={{ cursor: "pointer" }}>{duty("edit")}</summary>
                <Box pt="4">{form}</Box>
              </details> : !modalShift && form}
              {selected && !admin && !current && <Button variant="outline" onClick={() => select(null)}>{t("dismiss")}</Button>}
            </Dialog.Body>
            <Dialog.CloseTrigger asChild><CloseButton size="sm" /></Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  </Stack></PageColumn>;
}
