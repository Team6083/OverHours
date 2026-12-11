"use client";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { createContext, useContext, useState } from "react";

import { Badge, Button, HStack, IconButton, SimpleGrid, Spinner, Stack, Text } from "@chakra-ui/react";
import { TitleBar } from "@team6083/ui";
import { LuChevronLeft, LuChevronRight } from "react-icons/lu";

import { addDays, shortDate } from "@/lib/attendance";
import { BoardDay } from "@/lib/data/attendance-dto";
import { getBoardDay } from "./actions";
import { boardGroups, MonthOverviewButton, NameGroup, useKeyedLoad, UserListDialog } from "./AttendanceParts";

type DayAttendance = {
  date: string;
  today: string;
  day: BoardDay | undefined;
  failed: boolean;
  retry: () => void;
  goTo: (date: string) => void;
  /** `month` opens it on the month overview. */
  openDialog: (view?: "month") => void;
};

const DayAttendanceContext = createContext<DayAttendance | null>(null);

/**
 * Owns the selected day and the details dialog, so several sections (desktop and mobile layouts)
 * stay on the same day and only one dialog exists.
 */
export function DayAttendanceProvider(props: { initialDay: BoardDay; today: string; children: React.ReactNode }) {
  const { initialDay, today, children } = props;
  const dayLabel = useDayLabel();

  const [date, setDate] = useState(initialDay.date);
  const [open, setOpen] = useState(false);
  const [startInMonth, setStartInMonth] = useState(false);
  const { data: day, failed, retry } = useKeyedLoad(
    date,
    async key => {
      const result = await getBoardDay(key);
      return result.ok ? result.day : null;
    },
    { [initialDay.date]: initialDay },
  );

  return (
    <DayAttendanceContext.Provider value={{ date, today, day, failed, retry, goTo: setDate, openDialog: view => { setStartInMonth(view === "month"); setOpen(true); } }}>
      {children}
      <UserListDialog
        open={open}
        title={dayLabel(date)}
        resetKey={date}
        month={date.slice(0, 7)}
        today={today}
        onClose={() => setOpen(false)}
        groups={day ? boardGroups(day) : []}
        dayNav={{ date, today, goTo: setDate, loading: !day, failed, retry, fillHref: `/attendance?day=${date}` }}
        monthPick={{ date, startInMonth, pick: setDate }}
      />
    </DayAttendanceContext.Provider>
  );
}

function useDayLabel() {
  const format = useFormatter();

  return (value: string) => {
    const weekday = format.dateTime(new Date(`${value}T00:00:00Z`), { timeZone: "UTC", weekday: "short" });
    return `${shortDate(value)} ${weekday}`;
  };
}

/** Who is available on one day, with arrows to move to the neighbouring days. */
export default function DayAttendanceSection() {
  const context = useContext(DayAttendanceContext);
  const t = useTranslations("Attendance");
  const dayLabel = useDayLabel();

  if (!context) return null;
  const { date, today, day, failed, retry, goTo, openDialog } = context;

  return (
    <Stack gap={3}>
      <TitleBar
        title={<Link href="/attendance">{t("title")}</Link>}
        end={
          <HStack gap={1}>
            {date !== today && (
              <Button size="xs" variant="ghost" onClick={() => goTo(today)}>{t("today")}</Button>
            )}
            <IconButton size="xs" variant="ghost" aria-label={t("day.previous")} onClick={() => goTo(addDays(date, -1))}>
              <LuChevronLeft />
            </IconButton>
            <HStack gap={2} minW={28} justify="center">
              <Text fontWeight="medium">{dayLabel(date)}</Text>
              <MonthOverviewButton onClick={() => openDialog("month")} />
              {date === today && <Badge colorPalette="brand">{t("today")}</Badge>}
            </HStack>
            <IconButton size="xs" variant="ghost" aria-label={t("day.next")} onClick={() => goTo(addDays(date, 1))}>
              <LuChevronRight />
            </IconButton>
          </HStack>
        }
      />

      {day ? (
        <SimpleGrid columns={{ base: 1, sm: 3 }} gap={4} minH={16}>
          {boardGroups(day).map(group => (
            <NameGroup
              key={group.key}
              label={t(`board.${group.key}`, { count: group.users.length })}
              palette={group.palette}
              users={group.users}
              onOpen={openDialog}
            />
          ))}
        </SimpleGrid>
      ) : (
        <HStack minH={16} gap={2}>
          {failed ? (
            <>
              <Text fontSize="sm" color="red.fg">{t("day.loadFailed")}</Text>
              <Button size="xs" variant="outline" onClick={retry}>{t("retry")}</Button>
            </>
          ) : <Spinner size="sm" />}
        </HStack>
      )}
    </Stack>
  );
}

/** One row for the phone home tab: a dot and the avatars for each answer on the selected day. */
export function DayAttendanceStrip() {
  const context = useContext(DayAttendanceContext);
  const t = useTranslations("Attendance");

  if (!context?.day) return null;
  const { day, openDialog } = context;

  return (
    <Button
      variant="plain"
      height="auto"
      p={0}
      w="full"
      display="grid"
      gridTemplateColumns="repeat(3, 1fr)"
      gap={3}
      justifyItems="start"
      fontWeight="normal"
      aria-label={t("showAll")}
      onClick={() => openDialog()}
    >
      {boardGroups(day).map(group => (
        <NameGroup
          key={group.key}
          compact
          label={t(`board.${group.key}`, { count: group.users.length })}
          palette={group.palette}
          users={group.users}
        />
      ))}
    </Button>
  );
}
