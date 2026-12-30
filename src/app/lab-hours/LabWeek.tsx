"use client";

import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";

import { Badge, Box, Button, Card, Dialog, GridItem, HStack, IconButton, Portal, SimpleGrid, Stack, Table, Text } from "@chakra-ui/react";
import { TitleBar } from "@team6083/ui";
import { LuSettings2 } from "react-icons/lu";

import { DayControls, WeekOption, WeekStrip } from "@/components/common/WeekControls";
import { addDays, shortDate } from "@/lib/attendance";
import { type Duties, type DutyContext, dutyKeys } from "@/lib/lab-duties";
import type { ShiftDay } from "@/lib/lab-shifts";
import DutiesPanel from "./DutiesPanel";
import { ShiftList } from "./Shifts";
import WeekPlan, { type WeekDraft } from "./WeekPlan";

type Day = ShiftDay & { duties: Duties };
type Props = {
  weekShift: boolean;
  setDirty: (value: boolean) => void;
  dates: string[]; anchor: string; today: string; byDate: Map<string, Day>; context: DutyContext;
  select: (date: string) => void; go: (date: string) => void; month: (date: string) => void;
  mark: (day?: Day) => ReactNode; status: (day?: Day) => ReactNode;
};

export default function LabWeek({ weekShift, setDirty, dates, anchor, today, byDate, context, select, go, month, mark, status }: Props) {
  const t = useTranslations("LabHours");
  const duty = useTranslations("LabDuties");
  const shifts = useTranslations("LabShifts");
  const attendance = useTranslations("Attendance");
  const format = useFormatter();
  const [selected, pick] = useState(anchor);
  const setSelected = (date: string) => {
    if (date !== selected && (!weekShift || window.confirm(attendance("week.unsavedBody")))) pick(date);
  };
  const [draft, setDraft] = useState<WeekDraft>({});
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const dirty = Object.keys(draft).length > 0;
  useEffect(() => {
    setDirty(dirty);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, setDirty]);
  const navigate = (date: string) => {
    if (dirty || weekShift) setLeaveTo(date);
    else go(date);
  };
  const current = byDate.get(selected);
  const label = (date: string) => shortDate(date) + " " + format.dateTime(new Date(date), { timeZone: "UTC", weekday: "short" });
  const move = (date: string) => dates.includes(date) ? setSelected(date) : navigate(date);
  const edit = () => select(selected);
  const days = dates.map(date => ({ date, row: byDate.get(date) }));

  const scheduled = days.flatMap(({ row }) => row?.coverage.length ? [row] : []);

  return <SimpleGrid columns={{ base: 1, md: 5 }} gapX={8} gapY={{ base: 3, md: 6 }}>
    <GridItem colSpan={{ base: 1, md: 2 }} minW={0}>
      <Stack gap={3}>
        <WeekStrip days={days} selected={selected} today={today} label={label} select={setSelected}
          summary={({ row }) => mark(row)} />
        <Card.Root w="full" size="sm">
          <Card.Header>
            <HStack justify="space-between">
              <DayControls date={selected} label={label(selected)} today={today} move={move} month={() => month(selected)} />
              {context.admin && <IconButton size="xs" variant="ghost" aria-label={duty("edit")} title={duty("edit")} onClick={edit}>
                <LuSettings2 />
              </IconButton>}
            </HStack>
          </Card.Header>
          <Card.Body>
            <Stack gap={{ base: 3, md: 4 }}>
              <HStack minW={0}>
                {status(current)}
                {(current?.opens || current?.note) && <Button size="sm" variant="plain" px={0} minW={0} justifyContent="start" onClick={edit} title={current?.note}>
                  <Text truncate>{[current?.opens && current.opens + "–" + current.closes, current?.note].filter(Boolean).join(" · ")}</Text>
                </Button>}
              </HStack>
              {current?.status === "ON_REQUEST" && <Text fontSize="sm" color="fg.muted">{t("requestHint")}</Text>}
              {current && <DutiesPanel key={current.id} day={current} context={context} compact />}
            </Stack>
          </Card.Body>
        </Card.Root>
      </Stack>
    </GridItem>
    <GridItem colSpan={{ base: 1, md: 3 }} minW={0}>
      <TitleBar mb={{ base: 1, md: 4 }} title={context.admin ? duty("adminTitle") : t("title")} size={{ base: "lg", md: "xl" }}
        after={<Badge colorPalette="brand" size="md">{shortDate(dates[0])} – {shortDate(dates[6])}</Badge>}
        end={<HStack gap={1}>
          <Button size="xs" variant="ghost" onClick={() => navigate(addDays(selected, -7))}>{attendance("week.previous")}</Button>
          <Button size="xs" variant="ghost" onClick={() => move(today)}>{attendance("week.thisWeek")}</Button>
          <Button size="xs" variant="ghost" onClick={() => navigate(addDays(selected, 7))}>{attendance("week.next")}</Button>
        </HStack>} />
      {context.admin ? <WeekPlan {...{ days, today, selected, setSelected, label, draft, setDraft }} series={() => select("series")} /> :
      <Stack gap={{ base: 2, md: 4 }}>
        <Text fontSize="sm" color="fg.muted" hideBelow="md">{t("description")}</Text>
        <Table.Root size={{ base: "sm", md: "md" }} tableLayout="fixed">
          <Table.Header><Table.Row>
            <Table.ColumnHeader px={0} w="30%">{duty("date")}</Table.ColumnHeader>
            <Table.ColumnHeader textAlign="center" px={0} w="20%">{duty("status")}</Table.ColumnHeader>
            {dutyKeys.map(key => <Table.ColumnHeader key={key} textAlign="center" px={1}>{duty(key)}</Table.ColumnHeader>)}
          </Table.Row></Table.Header>
          <Table.Body>
            {days.map(({ date, row }) => <Table.Row key={date}>
              <Table.Cell py={{ base: 1, md: 2 }} px={0}>
                <HStack gap={2}>
                  <Button size="sm" variant="plain" height="auto" minW={0} px={0}
                    fontWeight={date === selected ? "semibold" : "normal"}
                    color={date === selected ? "brand.fg" : date < today ? "fg.muted" : undefined}
                    aria-pressed={date === selected} onClick={() => setSelected(date)}>
                    {label(date)}
                  </Button>
                  {date === today && <Badge hideBelow="lg" colorPalette="brand">{attendance("today")}</Badge>}
                </HStack>
              </Table.Cell>
              <Table.Cell textAlign="center" px={0} py={1}>
                <Box as="button" cursor="pointer" onClick={() => select(date)}>{status(row)}</Box>
              </Table.Cell>
              {dutyKeys.map(key => {
                const slot = row?.duties[key];
                const mine = slot?.userId === context.viewer;
                const exempt = slot?.policy === "NOT_REQUIRED";
                const name = exempt ? duty("NOT_REQUIRED") : slot?.userId ? slot.name ?? duty("unknown") : row?.status === "OPEN" ? duty("vacant") : "—";
                return <Table.Cell key={key} textAlign="center" px={1} py={{ base: 1, md: 2 }}>
                  <WeekOption active={mine} palette="cyan" w="full" minW={0}
                    disabled={exempt || name === "—"} aria-label={label(date) + " " + duty(key) + " " + name}
                    title={name} onClick={() => { setSelected(date); select(date); }}>
                    <Text truncate>{name}</Text>
                  </WeekOption>
                </Table.Cell>;
              })}
            </Table.Row>)}
          </Table.Body>
        </Table.Root>
      </Stack>}
      {scheduled.length > 0 && <Stack mt={5} gap={3}>
        <Text fontWeight="semibold">{shifts("week")}</Text>
        {scheduled.map(row => <HStack key={row.id} align="start" gap={3} pt={3} borderTopWidth="1px">
          <Button variant="plain" size="sm" px={0} height="auto" onClick={() => select(row.date)}>{label(row.date)}</Button>
          <Stack flex={1} minW={0} gap={3}><ShiftList day={row} /></Stack>
        </HStack>)}
      </Stack>}
      <Dialog.Root role="alertdialog" size="xs" placement="center"
        open={leaveTo !== null} onOpenChange={details => { if (!details.open) setLeaveTo(null); }}>
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header><Dialog.Title>{attendance("week.unsavedTitle")}</Dialog.Title></Dialog.Header>
              <Dialog.Body><Text fontSize="sm">{attendance("week.unsavedBody")}</Text></Dialog.Body>
              <Dialog.Footer>
                <Dialog.ActionTrigger asChild>
                  <Button size="sm" variant="outline">{attendance("week.keepEditing")}</Button>
                </Dialog.ActionTrigger>
                <Button size="sm" colorPalette="red" onClick={() => {
                  const target = leaveTo;
                  setDraft({});
                  setLeaveTo(null);
                  if (target) go(target);
                }}>{attendance("week.discard")}</Button>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </GridItem>
  </SimpleGrid>;
}
