"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Badge, Box, Button, CloseButton, Dialog, Flex, HStack, Icon, IconButton, Portal, Stack, Text } from "@chakra-ui/react";
import { PageColumn } from "@team6083/ui";
import { LuCheck, LuChevronLeft, LuCircleCheck, LuCircleHelp, LuCircleX, LuMinus } from "react-icons/lu";

import Disclosure from "@/components/common/Disclosure";
import MonthGrid from "@/components/common/MonthGrid";
import { useUnsavedDialog } from "@/components/common/useUnsavedDialog";
import type { ClosingSnapshot } from "@/generated/prisma";
import { type Duties, type DutyContext } from "@/lib/lab-duties";
import type { PlanSummary } from "@/lib/lab-hours";
import type { ShiftDay } from "@/lib/lab-shifts";
import { ChecklistResult } from "./ClosingChecklist";
import DutiesPanel from "./DutiesPanel";
import HoursForm from "./HoursForm";
import LabWeek from "./LabWeek";
import PlanList from "./PlanList";
import { ShiftDraft } from "./Shifts";

const colors = { OPEN: "green", ON_REQUEST: "cyan", CLOSED: "red", PENDING: "orange", empty: "gray" };
const symbols = { OPEN: LuCircleCheck, ON_REQUEST: LuCheck, PENDING: LuCircleHelp, CLOSED: LuCircleX, empty: LuMinus };

function PlanIcon({ value }: { value: keyof typeof symbols }) {
  return <Icon as={symbols[value]} aria-hidden="true" boxSize="4" strokeWidth={2.5}
    color={value === "empty" ? "fg.muted" : `${colors[value]}.fg`} />;
}

type Props = {
  editableFrom: string;
  canManage: boolean; plans: PlanSummary[];
  reporting?: React.ReactNode;
  settings?: React.ReactNode;
  dates: string[]; anchor: string; today: string; calendar: string | null; rows: (ShiftDay & { duties: Duties; checklist?: ClosingSnapshot | null })[]; zone: string; context: DutyContext; linked?: string;
};

export default function Schedule({ editableFrom, reporting, settings, canManage, plans, dates, anchor, today, calendar, rows, zone, context, linked }: Props) {
  const { admin } = context;
  const duty = useTranslations("LabDuties");
  const t = useTranslations("LabHours");
  const attendance = useTranslations("Attendance");
  const locale = useLocale();
  const [selected, select] = useState<string | null>(linked ?? null);
  const [editing, setEditing] = useState<string>();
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
  const { ask, dialog } = useUnsavedDialog();
  const unsaved = dirty || weekShift || modalShift;
  const leave = (action: () => void) => ask(unsaved, action);
  const url = (date: string, edit = admin) => `/lab-hours?start=${date}${edit ? "&manage=1" : ""}`;
  const monthUrl = (month: string) => `${url(anchor)}&view=month&month=${month}`;
  const close = () => ask(modalShift, () => {
    select(null);
    if (calendar || linked) router.replace(url(anchor), { scroll: false });
  });
  const badge = (value: ShiftDay["status"]) =>
    <Badge colorPalette={colors[value]} size="sm" px="1" justifyContent="center" whiteSpace="nowrap">{t(value)}</Badge>;
  const status = (row?: ShiftDay) => badge(row?.status ?? "PENDING");

  const repeat = plans.find(plan => plan.layer !== "single" && plan.id === (selected === "repeat" ? editing : current?.id));
  const form = selected && admin && (selected === "repeat" ? !!repeat : selected === "series" || selected >= editableFrom) &&
    <HoursForm key={`${selected}:${repeat?.id ?? current?.id}`} row={current} repeat={repeat} today={editableFrom} series={selected === "series" || selected === "repeat"}
    start={selected === "series" ? (dates.includes(today) || anchor < editableFrom ? editableFrom : anchor) : selected === "repeat" ? repeat!.start : selected}
    onCancel={() => calendar ? select(null) : close()}
    onDone={date => {
      select(null);
      if (calendar && date.slice(0, 7) !== calendar) return monthUrl(date.slice(0, 7));
      if (!linked && (calendar || dates.includes(date))) return;
      if (!unsaved) return url(date);
      leave(() => router.push(url(date)));
    }} />;

  return <PageColumn><Stack gap="6">
    {reporting}
    {canManage && <Flex gap={2} justify="end" wrap="wrap">
      {settings}
      {admin && <Button size="sm" variant="outline" onClick={() => select("series")}>{t("createLabel")}</Button>}
      <Button size="sm" variant="outline" onClick={() => leave(() => router.push(url(anchor, !admin)))}>
        {t(admin ? "viewMember" : "viewAdmin")}
      </Button>
    </Flex>}
    {admin && <PlanList plans={plans} today={today} status={badge}
      open={plan => {
        if (plan.layer === "single") return leave(() => router.push(`${url(plan.date)}&session=${plan.date}`));
        setEditing(plan.id);
        select("repeat");
      }} />}
    <ShiftDraft.Provider value={markWeek}>
    <LabWeek editableFrom={editableFrom} setDirty={setDirty} leave={leave} leaveDay={action => ask(weekShift, action)} {...{ dates, anchor, today, byDate, context, select, status }}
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
                  onClick={() => selected ? ask(modalShift, () => select(null)) : close()}>
                  <LuChevronLeft />
                </IconButton>}
                <Dialog.Title>{!selected ? t("month") : selected === "series" ? t("create") : selected === "repeat" ? t("whole") : full(selected)}</Dialog.Title>
                {selected && selected !== "series" && selected !== "repeat" && status(current)}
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
              {selected === "repeat" && !repeat && <Text>{t("conflict")}</Text>}
              {current && <ShiftDraft.Provider value={markModal}><DutiesPanel key={current.date} day={current} context={context} /></ShiftDraft.Provider>}
              {current?.checklist && <ChecklistResult key={`checklist:${current.date}`} snapshot={current.checklist} />}
              {current && admin && form ? <Disclosure key={selected} label={duty("edit")} hidden={modalShift}>
                <Box pt="4">{form}</Box>
              </Disclosure> : form}
              {selected && !admin && !current && <Button variant="outline" onClick={() => select(null)}>{t("dismiss")}</Button>}
            </Dialog.Body>
            <Dialog.CloseTrigger asChild><CloseButton size="sm" /></Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
    {dialog}
  </Stack></PageColumn>;
}
