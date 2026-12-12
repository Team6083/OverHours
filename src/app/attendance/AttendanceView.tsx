"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { IconType } from "react-icons";

import {
    Badge, Button, Card, Dialog, GridItem, HStack, IconButton, Menu, Portal, SimpleGrid, Stack, Table, Text,
} from "@chakra-ui/react";
import { TitleBar, toaster, useAppOutdated } from "@team6083/ui";
import { LuCalendarSync, LuCheck, LuCheckCheck, LuChevronLeft, LuChevronRight, LuCopy, LuSave, LuUsers, LuWandSparkles, LuX } from "react-icons/lu";

import {
    addDays, applyPattern, ATTENDANCE_STATUSES, AttendanceStatus, copyFromWeekBefore, DayStatus, shortDate, STATUS_PALETTE, weekdayOf, weekStartOf,
} from "@/lib/attendance";
import { BoardDay, BoardUser } from "@/lib/data/attendance-dto";
import { getMyWeekAnswers, savePattern, saveWeek } from "./actions";
import { boardGroups, DATE_LABEL, MonthOverviewButton, NameGroup, TodayButton, UserListDialog } from "./AttendanceParts";

const STATUS_ICONS: Record<AttendanceStatus, IconType> = { WILL_COME: LuCheckCheck, AVAILABLE: LuCheck, UNAVAILABLE: LuX };

function StatusButtons(props: {
  label: string;
  current?: DayStatus;
  disabled: boolean;
  onSelect: (status: DayStatus) => void;
}) {
  const { label, current, disabled, onSelect } = props;
  const t = useTranslations("Attendance");

  // Tapping the active option again clears it back to "not filled".
  return (
    <HStack gap={2} justify="flex-end">
      {ATTENDANCE_STATUSES.map(value => {
        const active = current === value;
        const Icon = STATUS_ICONS[value];
        return (
          <Button
            key={value}
            size="xs"
            rounded="full"
            px={{ base: 2.5, md: 3 }}
            variant={active ? "solid" : "outline"}
            colorPalette={active ? STATUS_PALETTE[value] : "gray"}
            color={active ? undefined : "fg.muted"}
            disabled={disabled}
            aria-pressed={active}
            aria-label={`${label} ${t(`status.${value}`)}`}
            title={t(`status.${value}`)}
            onClick={() => onSelect(active ? "NOT_FILLED" : value)}
          >
            <Icon />
            <Text as="span" hideBelow="md">{t(`status.${value}`)}</Text>
          </Button>
        );
      })}
    </HStack>
  );
}

export default function AttendanceView(props: {
  weekStart: string;
  today: string;
  board: BoardDay[];
  /** Everyone, for Find a member. */
  members: BoardUser[];
  mine: Record<string, AttendanceStatus>;
  pattern: Partial<Record<number, AttendanceStatus>>;
  /** The day to show first, when it is in this week (picked on the month overview). */
  day?: string;
  /** Open that day's list at once: the dialog moved here from another week. */
  openDay?: boolean;
}) {
  const { weekStart, today, board, members, mine } = props;
  const t = useTranslations("Attendance");
  const format = useFormatter();

  const [selected, setSelected] = useState(() => [props.day, today].find(date => board.some(day => day.date === date)) ?? weekStart);
  const [entries, setEntries] = useState(mine);
  const [isPending, startTransition] = useTransition();
  const outdated = useAppOutdated();
  const saving = useRef(false);
  const router = useRouter();
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [details, setDetails] = useState<"day" | "week" | "month" | null>(props.openDay ? "day" : null);
  const [pattern, setPattern] = useState(props.pattern);
  const [filling, setFilling] = useState(false);
  const hasAnswers = board.some(({ date }) => entries[date]);

  const dayLabel = (date: string) => {
    const weekday = format.dateTime(new Date(`${date}T00:00:00Z`), { timeZone: "UTC", weekday: "short" });
    return `${shortDate(date)} ${weekday}`;
  };

  const setStatus = (date: string, status: DayStatus) => setEntries(prev => {
    const next = { ...prev };
    if (status === "NOT_FILLED") delete next[date];
    else next[date] = status;
    return next;
  });

  const handleSave = () => {
    if (saving.current) return;
    saving.current = true;

    startTransition(async () => {
      try {
        const result = await saveWeek(weekStart, entries);
        if (result.ok) toaster.success({ title: t("week.saved") });
        else toaster.error({ title: t("week.saveFailed") });
      } catch {
        toaster.error({ title: t("week.saveFailed") });
      } finally {
        saving.current = false;
      }
    });
  };

  // Quick fill only touches days that can still be changed, and only days the source has an answer for; nothing is saved until "Save".
  const fillFrom = (answers: Record<string, AttendanceStatus>, emptyTitle: string) => {
    const count = Object.keys(answers).length;
    if (count === 0) {
      toaster.info({ title: emptyTitle });
      return;
    }
    setEntries(prev => ({ ...prev, ...answers }));
    toaster.success({ title: t("quickFill.applied", { count }) });
  };

  const handleQuickFill = async (action: string) => {
    if (filling) return;
    setFilling(true);
    try {
      if (action === "lastWeek") {
        const result = await getMyWeekAnswers(addDays(weekStart, -7));
        if (!result.ok) toaster.error({ title: t("quickFill.failed") });
        else fillFrom(copyFromWeekBefore(editableDates, result.entries), t("quickFill.lastWeekEmpty"));
      } else if (action === "pattern") {
        fillFrom(applyPattern(editableDates, pattern), t("quickFill.patternEmpty"));
      } else if (action === "savePattern") {
        const next = Object.fromEntries(board.flatMap(({ date }) => entries[date] ? [[weekdayOf(date), entries[date]]] : []));
        const result = await savePattern(next);
        if (result.ok) {
          setPattern(next);
          toaster.success({ title: t("quickFill.patternSaved") });
        } else toaster.error({ title: t("quickFill.failed") });
      }
    } catch {
      toaster.error({ title: t("quickFill.failed") });
    } finally {
      setFilling(false);
    }
  };

  const selectedDay = board.find(day => day.date === selected) ?? board[0];
  /**
   * Shows another day, in the dialog too when `list`; a day in another week opens that week's page, asking first if
   * this week has unsaved answers.
   */
  const goToDay = (date: string, list: boolean) => {
    if (board.some(day => day.date === date)) {
      setSelected(date);
      if (list) setDetails("day");
      return;
    }
    const href = `/attendance?day=${date}${list ? "&list=1" : ""}`;
    setDetails(null);
    if (dirty) setLeaveTo(href);
    else router.push(href, { scroll: false });
  };
  const pickDay = (date: string) => goToDay(date, true);
  const dirty = board.some(({ date }) => entries[date] !== mine[date]);
  const editableDates = board.map(day => day.date).filter(date => date >= today);
  const statusOf = (date: string): DayStatus => entries[date] ?? "NOT_FILLED";
  const sameStatus = editableDates.every(date => statusOf(date) === statusOf(editableDates[0]));
  const allStatus = editableDates.length > 0 && sameStatus ? statusOf(editableDates[0]) : undefined;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const weekLink = (href: string, week: string, label: string) => (
    <Button size="xs" variant="ghost" asChild>
      <Link
        href={href}
        scroll={false}
        onClick={event => {
          if (!dirty || week === weekStart) return;
          event.preventDefault();
          setLeaveTo(href);
        }}
      >
        {label}
      </Link>
    </Button>
  );

  return (
    <SimpleGrid columns={{ base: 1, md: 5 }} gapX={8} gapY={{ base: 3, md: 6 }}>
      <GridItem colSpan={{ base: 1, md: 2 }} minW={0}>
        <Stack gap={3}>
          <SimpleGrid columns={7} gap={1.5}>
            {board.map(day => {
              const weekday = format.dateTime(new Date(`${day.date}T00:00:00Z`), { timeZone: "UTC", weekday: "short" });
              const active = day.date === selectedDay.date;

              return (
                <Button
                  key={day.date}
                  variant="outline"
                  colorPalette={active ? "brand" : "gray"}
                  bg={active ? "brand.subtle" : undefined}
                  borderColor={active ? "brand.solid" : undefined}
                  rounded="lg"
                  height="auto"
                  minW={0}
                  px={0}
                  py={1.5}
                  flexDirection="column"
                  gap={0}
                  aria-pressed={active}
                  aria-label={dayLabel(day.date)}
                  onClick={() => setSelected(day.date)}
                >
                  <Text fontSize="2xs" color="fg.muted">{weekday}</Text>
                  <Text fontSize="md" fontWeight={day.date === today ? "bold" : "medium"} color={day.date < today ? "fg.muted" : undefined}>
                    {Number(day.date.slice(8))}
                  </Text>
                  <Text fontSize="2xs" fontWeight="semibold" whiteSpace="nowrap">
                    {ATTENDANCE_STATUSES.map((status, index) => (
                      <Text as="span" key={status}>
                        {index > 0 && <Text as="span" color="fg.muted">·</Text>}
                        <Text as="span" color={`${STATUS_PALETTE[status]}.fg`}>{day[status].length}</Text>
                      </Text>
                    ))}
                  </Text>
                </Button>
              );
            })}
          </SimpleGrid>

          <Card.Root w="full" size="sm">
            <Card.Header>
              <HStack justify="space-between">
                <HStack gap={1}>
                  <IconButton size="xs" minW="6" variant="ghost" aria-label={t("day.previous")}
                    onClick={() => goToDay(addDays(selectedDay.date, -1), false)}>
                    <LuChevronLeft />
                  </IconButton>
                  <Card.Title {...DATE_LABEL}>{dayLabel(selectedDay.date)}</Card.Title>
                  <IconButton size="xs" minW="6" variant="ghost" aria-label={t("day.next")}
                    onClick={() => goToDay(addDays(selectedDay.date, 1), false)}>
                    <LuChevronRight />
                  </IconButton>
                  <TodayButton isToday={selectedDay.date === today} onClick={() => goToDay(today, false)} />
                  <MonthOverviewButton onClick={() => setDetails("month")} />
                </HStack>
                {/* Icon only on a phone, where the day's arrows need the room; two components, like ClockUserInPopover. */}
                <IconButton size="xs" variant="ghost" aria-label={t("findPerson")} hideFrom="sm" onClick={() => setDetails("week")}>
                  <LuUsers />
                </IconButton>
                <Button size="xs" variant="ghost" hideBelow="sm" onClick={() => setDetails("week")}>
                  <LuUsers />{t("findPerson")}
                </Button>
              </HStack>
            </Card.Header>
            <Card.Body>
              <Stack gap={{ base: 3, md: 4 }}>
                {boardGroups(selectedDay).map(group => (
                  <NameGroup
                    key={group.key}
                    label={t(`board.${group.key}`, { count: group.users.length })}
                    palette={group.palette}
                    users={group.users}
                    onOpen={() => setDetails("day")}
                  />
                ))}
              </Stack>
            </Card.Body>
          </Card.Root>
        </Stack>

        <UserListDialog
          open={details !== null}
          title={details === "week" ? t("findPerson") : dayLabel(selectedDay.date)}
          resetKey={details === "week" ? "week" : selectedDay.date}
          month={selectedDay.date.slice(0, 7)}
          today={today}
          onClose={() => {
            setDetails(null);
            // Drop the list=1 that brought the dialog over from another week, so a reload or Back doesn't reopen it.
            if (props.openDay) router.replace(`/attendance?day=${selectedDay.date}`, { scroll: false });
          }}
          groups={details === "week"
            ? [{ key: "everyone", palette: "blue", users: members }]
            : boardGroups(selectedDay)}
          dayNav={details === "week" ? undefined : {
            date: selectedDay.date, today, goTo: pickDay, loading: false, failed: false, retry: () => { },
          }}
          monthPick={details === "week" ? undefined : { date: selectedDay.date, startInMonth: details === "month", pick: pickDay }}
        />
      </GridItem>

      <GridItem colSpan={{ base: 1, md: 3 }} minW={0}>
        <TitleBar
          mb={{ base: 1, md: 4 }}
          title={t("week.heading")}
          size={{ base: "lg", md: "xl" }}
          after={<Badge colorPalette="brand" size="md">{shortDate(weekStart)} – {shortDate(addDays(weekStart, 6))}</Badge>}
          end={<HStack gap={1}>
            {weekLink(`/attendance?week=${addDays(weekStart, -7)}`, addDays(weekStart, -7), t("week.previous"))}
            {weekLink("/attendance", weekStartOf(today), t("week.thisWeek"))}
            {weekLink(`/attendance?week=${addDays(weekStart, 7)}`, addDays(weekStart, 7), t("week.next"))}
          </HStack>}
        />

        <Stack gap={{ base: 2, md: 4 }}>
          <Text fontSize="sm" color="fg.muted" hideBelow="md">{t("week.help")}</Text>

          <Table.Root size={{ base: "sm", md: "md" }}>
            <Table.Body>
              <Table.Row>
                <Table.Cell py={{ base: 1, md: 2 }} fontWeight="semibold">
                  <HStack gap={1}>
                    {t("week.all")}
                    <Menu.Root onSelect={({ value }) => handleQuickFill(value)}>
                      <Menu.Trigger asChild>
                        <IconButton size="2xs" variant="ghost" aria-label={t("quickFill.title")} title={t("quickFill.title")} loading={filling}>
                          <LuWandSparkles />
                        </IconButton>
                      </Menu.Trigger>
                      <Portal>
                        <Menu.Positioner>
                          <Menu.Content>
                            <Menu.ItemGroup>
                              <Menu.ItemGroupLabel>{t("quickFill.title")}</Menu.ItemGroupLabel>
                              <Menu.Item value="lastWeek" disabled={editableDates.length === 0}><LuCopy />{t("quickFill.lastWeek")}</Menu.Item>
                              <Menu.Item value="pattern" disabled={editableDates.length === 0}><LuCalendarSync />{t("quickFill.pattern")}</Menu.Item>
                            </Menu.ItemGroup>
                            <Menu.Separator />
                            <Menu.Item value="savePattern" disabled={outdated || !hasAnswers}><LuSave />{t("quickFill.savePattern")}</Menu.Item>
                          </Menu.Content>
                        </Menu.Positioner>
                      </Portal>
                    </Menu.Root>
                  </HStack>
                </Table.Cell>
                <Table.Cell textAlign="end" py={{ base: 1, md: 2 }}>
                  <StatusButtons
                    label={t("week.all")}
                    current={allStatus}
                    disabled={editableDates.length === 0}
                    onSelect={status => editableDates.forEach(date => setStatus(date, status))}
                  />
                </Table.Cell>
              </Table.Row>

              {board.map(({ date }) => {
                const isPast = date < today;

                return (
                  <Table.Row key={date}>
                    <Table.Cell py={{ base: 1, md: 2 }}>
                      <HStack gap={2}>
                        <Button
                          size="sm"
                          variant="plain"
                          height="auto"
                          minW={0}
                          px={0}
                          fontWeight={date === selected ? "semibold" : "normal"}
                          color={date === selected ? "brand.fg" : isPast ? "fg.muted" : undefined}
                          aria-pressed={date === selected}
                          onClick={() => setSelected(date)}
                        >
                          {dayLabel(date)}
                        </Button>
                        {date === today && <Badge colorPalette="brand">{t("today")}</Badge>}
                      </HStack>
                    </Table.Cell>
                    <Table.Cell textAlign="end" py={{ base: 1, md: 2 }}>
                      <StatusButtons
                        label={date}
                        current={statusOf(date)}
                        disabled={isPast}
                        onSelect={status => setStatus(date, status)}
                      />
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table.Root>

          <Button
            width="full"
            size="xs"
            variant={dirty ? "solid" : "surface"}
            colorPalette="brand"
            onClick={handleSave}
            loading={isPending}
            disabled={outdated || editableDates.length === 0}
          >
            {t("week.save")}
          </Button>
        </Stack>

        <Dialog.Root
          role="alertdialog"
          size="xs"
          placement="center"
          open={leaveTo !== null}
          onOpenChange={details => { if (!details.open) setLeaveTo(null); }}
        >
          <Portal>
            <Dialog.Backdrop />
            <Dialog.Positioner>
              <Dialog.Content>
                <Dialog.Header>
                  <Dialog.Title>{t("week.unsavedTitle")}</Dialog.Title>
                </Dialog.Header>
                <Dialog.Body>
                  <Text fontSize="sm">{t("week.unsavedBody")}</Text>
                </Dialog.Body>
                <Dialog.Footer>
                  <Dialog.ActionTrigger asChild>
                    <Button size="sm" variant="outline">{t("week.keepEditing")}</Button>
                  </Dialog.ActionTrigger>
                  <Button
                    size="sm"
                    colorPalette="red"
                    onClick={() => {
                      if (leaveTo) router.push(leaveTo, { scroll: false });
                      setLeaveTo(null);
                    }}
                  >
                    {t("week.discard")}
                  </Button>
                </Dialog.Footer>
              </Dialog.Content>
            </Dialog.Positioner>
          </Portal>
        </Dialog.Root>
      </GridItem>
    </SimpleGrid>
  );
}
