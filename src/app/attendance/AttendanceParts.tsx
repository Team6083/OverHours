"use client";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
    Avatar, AvatarGroup, Box, Button, CloseButton, Dialog, HStack, IconButton, Input, Portal, SimpleGrid, Spinner, Stack, Text,
} from "@chakra-ui/react";
import { LuCalendarCheck, LuCalendarDays, LuCheck, LuChevronLeft, LuChevronRight } from "react-icons/lu";

import { useRankOf } from "@/components/ranking/TopRanks";
import UserAvatar from "@/components/user/UserAvatar";
import { addDays, addMonths, ATTENDANCE_STATUSES, AttendanceStatus, DayStatus, monthDates, shortDate, STATUS_PALETTE, weekDates } from "@/lib/attendance";
import { BoardDay, BoardUser } from "@/lib/data/attendance-dto";
import { getBoardDay, getBoardMonth, getPersonMonth } from "./actions";

const MAX_AVATARS = 7;

export function NameGroup(props: {
  label: string;
  palette: string;
  users: BoardUser[];
  onOpen?: () => void;
  /** Just the dot and the avatars, no label; the caller makes the whole row open the dialog. */
  compact?: boolean;
}) {
  const { label, palette, users, onOpen, compact } = props;
  const t = useTranslations("Attendance");
  const rankOf = useRankOf();

  const shown = users.slice(0, compact ? 2 : MAX_AVATARS);
  const hiddenCount = users.length - shown.length;

  const dot = <Box w={2} h={2} rounded="full" bg={`${palette}.solid`} flexShrink={0} />;
  const avatarGroup = (
    <AvatarGroup gap={0} spaceX={-2}>
      {shown.map(user => <UserAvatar key={user.id} name={user.name} image={user.image} size="xs" rank={rankOf(user.id)} halo={false} />)}
      {hiddenCount > 0 && (
        <Avatar.Root size="xs" variant="solid" colorPalette="gray">
          <Avatar.Fallback>+{hiddenCount}</Avatar.Fallback>
        </Avatar.Root>
      )}
    </AvatarGroup>
  );
  const avatars = users.length === 0 ? (
    <Text fontSize="sm" color="fg.muted">{compact ? "0" : t("nobody")}</Text>
  ) : compact ? avatarGroup : (
    <Button
      variant="plain"
      height="auto"
      minW={0}
      px={0}
      justifyContent="flex-start"
      aria-label={`${label} – ${t("showAll")}`}
      onClick={onOpen}
    >
      {avatarGroup}
    </Button>
  );

  if (compact) return <HStack gap={2} minH={8} title={label}>{dot}{avatars}</HStack>;

  // On phones the label sits beside the avatars, so three groups still fit on one screen.
  return (
    <Stack direction={{ base: "row", md: "column" }} gap={2} align={{ base: "center", md: "stretch" }} justify="space-between" minH={8}>
      <HStack gap={2} flexShrink={0}>
        {dot}
        <Text fontSize="sm" fontWeight="medium">{label}</Text>
      </HStack>
      {avatars}
    </Stack>
  );
}

/**
 * Loads `key` once and caches it. A failure is not cached: it shows until `retry` is called,
 * and the load is attempted again when the key changes.
 */
export function useKeyedLoad<T>(key: string, load: (key: string) => Promise<T | null>, seed: Record<string, T> = {}) {
  const [cache, setCache] = useState<Record<string, T>>(seed);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const data = cache[key];

  useEffect(() => {
    if (data !== undefined) return;
    let cancelled = false;

    load(key)
      .catch(() => null)
      .then(result => {
        if (cancelled) return;
        if (result === null) setFailedKey(key);
        else setCache(prev => ({ ...prev, [key]: result }));
      });

    return () => { cancelled = true; };
    // `load` is a stable closure over the caller's fixed arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, data]);

  const retry = () => { setFailedKey(null); setAttempt(count => count + 1); };

  return { data, failed: data === undefined && failedKey === key, retry };
}

const matchesQuery = (user: BoardUser, needle: string) =>
  [user.name, user.id].some(field => field.toLowerCase().includes(needle));

export type UserGroup = { key: AttendanceStatus | "everyone"; palette: string; users: BoardUser[] };

/** A day's will come / if needed / can't come groups, in display order. */
export const boardGroups = (day: BoardDay): UserGroup[] =>
  ATTENDANCE_STATUSES.map(status => ({ key: status, palette: STATUS_PALETTE[status], users: day[status] }));

/** A month of attendance: each day shows how many answered will come - if needed - can't come. Picking a day goes to its list. */
function MonthOverview(props: {
  month: string;
  selected: string;
  today: string;
  onMonthChange: (month: string) => void;
  onSelectDate: (date: string) => void;
}) {
  const { month, selected, today, onMonthChange, onSelectDate } = props;
  const t = useTranslations("Attendance");
  const format = useFormatter();

  const { data: counts, failed, retry } = useKeyedLoad(month, async key => {
    const result = await getBoardMonth(key);
    return result.ok ? result.counts : null;
  });

  const dates = monthDates(month);
  const offset = (new Date(`${dates[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekdays = weekDates("2024-01-01").map(date =>
    format.dateTime(new Date(`${date}T00:00:00Z`), { timeZone: "UTC", weekday: "narrow" }));
  const monthLabel = format.dateTime(new Date(`${month}-01T00:00:00Z`), { timeZone: "UTC", year: "numeric", month: "long" });

  return (
    <Stack gap={3}>
      <HStack justify="space-between">
        <IconButton size="xs" variant="ghost" aria-label={t("calendar.previousMonth")} onClick={() => onMonthChange(addMonths(month, -1))}>
          <LuChevronLeft />
        </IconButton>
        <Text fontWeight="medium">{monthLabel}</Text>
        <IconButton size="xs" variant="ghost" aria-label={t("calendar.nextMonth")} onClick={() => onMonthChange(addMonths(month, 1))}>
          <LuChevronRight />
        </IconButton>
      </HStack>

      {failed && (
        <HStack gap={2}>
          <Text fontSize="sm" color="red.fg">{t("calendar.loadFailed")}</Text>
          <Button size="xs" variant="outline" onClick={retry}>{t("retry")}</Button>
        </HStack>
      )}

      <SimpleGrid columns={7} gap={1} opacity={counts === undefined ? 0.5 : 1}>
        {weekdays.map((weekday, index) => (
          <Text key={index} fontSize="xs" color="fg.muted" textAlign="center">{weekday}</Text>
        ))}
        {Array.from({ length: offset }, (_, index) => <Box key={`blank-${index}`} />)}
        {dates.map(date => {
          const day = counts?.[date];
          const label = [
            date,
            day && t("calendar.counts", { willCome: day.WILL_COME, available: day.AVAILABLE, unavailable: day.UNAVAILABLE }),
          ].filter(Boolean).join(" ");

          return (
            <Button
              key={date}
              variant="plain"
              h="auto"
              minW={0}
              px={0.5}
              py={1}
              rounded="md"
              borderWidth={date === selected ? "2px" : "1px"}
              borderColor={date === selected ? "brand.solid" : "border.muted"}
              title={label}
              aria-label={label}
              onClick={() => onSelectDate(date)}
              _hover={{ borderColor: "brand.solid" }}
            >
              <Stack gap={0} align="center" w="full" minW={0}>
                <Text fontSize="sm" lineHeight="1.25rem" fontWeight={date === today ? "bold" : "normal"} color={date === today ? "brand.fg" : undefined}>
                  {Number(date.slice(8))}
                </Text>
                <HStack gap={0} fontSize="xs" lineHeight="1rem" h="1rem" fontWeight="medium" fontVariantNumeric="tabular-nums">
                  {day && ATTENDANCE_STATUSES.map((status, index) => (
                    <Text key={status} as="span" color={`${STATUS_PALETTE[status]}.fg`}>
                      {index > 0 && <Text as="span" color="fg.muted">-</Text>}
                      {day[status]}
                    </Text>
                  ))}
                </HStack>
              </Stack>
            </Button>
          );
        })}
      </SimpleGrid>
    </Stack>
  );
}

function PersonCalendar(props: {
  user: BoardUser;
  month: string;
  today: string;
  onMonthChange: (month: string) => void;
  onSelectDate: (date: string) => void;
}) {
  const { user, month, today, onMonthChange, onSelectDate } = props;
  const t = useTranslations("Attendance");
  const rankOf = useRankOf();
  const format = useFormatter();

  const { data, failed, retry } = useKeyedLoad(
    month,
    async key => {
      const result = await getPersonMonth(user.id, key);
      return result.ok ? { days: result.days, attended: new Set(result.attended) } : null;
    },
  );
  const days = data?.days;

  const dates = monthDates(month);
  const offset = (new Date(`${dates[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekdays = weekDates("2024-01-01").map(date =>
    format.dateTime(new Date(`${date}T00:00:00Z`), { timeZone: "UTC", weekday: "narrow" }));
  const monthLabel = format.dateTime(new Date(`${month}-01T00:00:00Z`), { timeZone: "UTC", year: "numeric", month: "long" });

  const cellStyle = (status: DayStatus | undefined) => status && status !== "NOT_FILLED"
    ? { bg: `${STATUS_PALETTE[status]}.subtle`, color: `${STATUS_PALETTE[status]}.fg` }
    : { bg: "transparent", color: "fg.muted" };

  return (
    <Stack gap={4}>
      <HStack gap={3} minW={0}>
        <UserAvatar name={user.name} image={user.image} size="sm" rank={rankOf(user.id)} />
        <Stack gap={0} minW={0}>
          <Text fontWeight="medium" truncate>{user.name}</Text>
        </Stack>
      </HStack>

      <HStack justify="space-between">
        <IconButton size="xs" variant="ghost" aria-label={t("calendar.previousMonth")} onClick={() => onMonthChange(addMonths(month, -1))}>
          <LuChevronLeft />
        </IconButton>
        <Text fontWeight="medium">{monthLabel}</Text>
        <IconButton size="xs" variant="ghost" aria-label={t("calendar.nextMonth")} onClick={() => onMonthChange(addMonths(month, 1))}>
          <LuChevronRight />
        </IconButton>
      </HStack>

      <SimpleGrid columns={7} gap={1} opacity={days === undefined ? 0.5 : 1}>
        {weekdays.map((weekday, index) => (
          <Text key={index} fontSize="xs" color="fg.muted" textAlign="center">{weekday}</Text>
        ))}
        {Array.from({ length: offset }, (_, index) => <Box key={`blank-${index}`} />)}
        {dates.map(date => {
          const status = days?.[date];
          const style = cellStyle(status);
          const came = data?.attended.has(date) ?? false;
          const label = `${date} ${t(`status.${status ?? "NOT_FILLED"}`)}${came ? ` ${t("calendar.clockedIn")}` : ""}`;

          return (
            <Button
              key={date}
              variant="plain"
              h={9}
              minW={0}
              px={0}
              rounded="md"
              fontSize="sm"
              fontWeight={status ? "semibold" : "normal"}
              borderWidth={date === today ? "2px" : "1px"}
              borderColor={date === today ? "brand.solid" : "border.muted"}
              position="relative"
              title={label}
              aria-label={label}
              onClick={() => onSelectDate(date)}
              _hover={{ borderColor: "brand.solid" }}
              {...style}
            >
              {Number(date.slice(8))}
              {came && (
                <Box position="absolute" right="2px" bottom="1px" display="flex" aria-hidden>
                  <LuCheck style={{ width: 10, height: 10 }} strokeWidth={3} />
                </Box>
              )}
            </Button>
          );
        })}
      </SimpleGrid>

      {failed && (
        <HStack gap={2}>
          <Text fontSize="sm" color="red.fg">{t("calendar.loadFailed")}</Text>
          <Button size="xs" variant="outline" onClick={retry}>{t("retry")}</Button>
        </HStack>
      )}

      <HStack gap={4} fontSize="xs" color="fg.muted" wrap="wrap">
        {([...ATTENDANCE_STATUSES, "NOT_FILLED"] as const).map(status => (
          <HStack key={status} gap={1}>
            <Box
              w={3}
              h={3}
              rounded="sm"
              borderWidth="1px"
              borderColor="border.muted"
              bg={status === "NOT_FILLED" ? "transparent" : `${STATUS_PALETTE[status]}.subtle`}
            />
            {t(`status.${status}`)}
          </HStack>
        ))}
        <HStack gap={1}>
          <LuCheck style={{ width: 12, height: 12 }} strokeWidth={3} />
          {t("calendar.clockedIn")}
        </HStack>
      </HStack>
    </Stack>
  );
}

function UserListView(props: { groups: UserGroup[]; onSelectUser: (user: BoardUser) => void }) {
  const { groups, onSelectUser } = props;
  const t = useTranslations("Attendance");
  const rankOf = useRankOf();
  const [query, setQuery] = useState("");
  // Skip autofocus on touch devices, where it would raise the keyboard over the dialog.
  const [autoFocus] = useState(() => typeof window !== "undefined" && !window.matchMedia("(pointer: coarse)").matches);

  const needle = query.trim().toLowerCase();
  const visible = groups
    .map(group => ({ ...group, users: needle ? group.users.filter(user => matchesQuery(user, needle)) : group.users }))
    .filter(group => group.users.length > 0);

  return (
    <Stack gap={4}>
      <Input
        size="sm"
        type="search"
        autoFocus={autoFocus}
        // The dialog picks its first focus itself (`[data-autofocus]`, else the first button), after React's autoFocus.
        {...(autoFocus && { "data-autofocus": "" })}
        value={query}
        placeholder={t("searchPlaceholder")}
        aria-label={t("searchPlaceholder")}
        onChange={event => setQuery(event.target.value)}
      />
      {visible.length === 0 && <Text fontSize="sm" color="fg.muted">{t("noMatch")}</Text>}
      {visible.map(group => (
        <Stack key={group.key} gap={2}>
          <HStack gap={2}>
            <Box w={2} h={2} rounded="full" bg={`${group.palette}.solid`} />
            <Text fontSize="sm" fontWeight="medium">{t(`board.${group.key}`, { count: group.users.length })}</Text>
          </HStack>
          <SimpleGrid columns={{ base: 1, sm: 2 }} gapX={2} gapY={1}>
            {group.users.map(user => (
              <Button
                key={user.id}
                variant="ghost"
                size="sm"
                height="auto"
                minW={0}
                px={1}
                py={1}
                justifyContent="flex-start"
                onClick={() => onSelectUser(user)}
              >
                <UserAvatar name={user.name} image={user.image} size="sm" rank={rankOf(user.id)} />
                <Stack gap={0} minW={0} align="flex-start" fontWeight="normal">
                  <Text fontSize="sm" truncate maxW="full">{user.name}</Text>
                </Stack>
              </Button>
            ))}
          </SimpleGrid>
        </Stack>
      ))}
    </Stack>
  );
}

/** Everyone's availability on one day, loaded when the dialog jumps to a date picked in a calendar. */
function DayView(props: { date: string; onSelectUser: (user: BoardUser) => void }) {
  const { date, onSelectUser } = props;
  const t = useTranslations("Attendance");
  const { data: day, failed, retry } = useKeyedLoad(
    date,
    async key => {
      const result = await getBoardDay(key);
      return result.ok ? result.day : null;
    },
  );

  if (failed) {
    return (
      <HStack gap={2}>
        <Text fontSize="sm" color="red.fg">{t("day.loadFailed")}</Text>
        <Button size="xs" variant="outline" onClick={retry}>{t("retry")}</Button>
      </HStack>
    );
  }
  if (day === undefined) return <Spinner size="sm" />;

  return (
    <UserListView groups={boardGroups(day)} onSelectUser={onSelectUser} />
  );
}

/** The calendar icon that opens the month overview. */
export function MonthOverviewButton(props: { onClick: () => void }) {
  const t = useTranslations("Attendance");

  return (
    <IconButton size="xs" variant="ghost" aria-label={t("calendar.openHint")} onClick={props.onClick}>
      <LuCalendarDays />
    </IconButton>
  );
}

/** A day's date between its arrows: a width that fits the longest label in both languages, with even digits. */
export const DATE_LABEL = { whiteSpace: "nowrap", w: "4.6em", flexShrink: 0, textAlign: "center", fontVariantNumeric: "tabular-nums" } as const;

/** Today in the same place either way: highlighted on today, a button back to today on any other day. */
export function TodayButton(props: { isToday: boolean; onClick: () => void }) {
  const t = useTranslations("Attendance");

  // A button in both states, so it keeps its place and size; on today it is highlighted and does nothing.
  return (
    <Button size="xs" variant={props.isToday ? "subtle" : "ghost"} colorPalette={props.isToday ? "brand" : undefined}
      aria-current={props.isToday ? "date" : undefined} onClick={() => { if (!props.isToday) props.onClick(); }}>
      {t("today")}
    </Button>
  );
}

/** Lets a day's dialog move to other days itself: arrows around the date, and Today on the right. */
export type DayNav = {
  date: string;
  today: string;
  goTo: (date: string) => void;
  /** The day's list isn't loaded yet, or failed to load. */
  loading: boolean;
  failed: boolean;
  retry: () => void;
  /** Where to fill in your own answer for the day. */
  fillHref?: string;
};

/** Opens the month overview from a day's dialog (from the icon in its header, or straight away with `startInMonth`). */
export type MonthPick = { date: string; startInMonth?: boolean; pick: (date: string) => void };

type View =
  | { type: "list" }
  | { type: "person"; user: BoardUser; month: string }
  | { type: "day"; date: string }
  | { type: "month"; month: string };

function DialogContent(props: {
  title: string; groups: UserGroup[]; month: string; today: string; dayNav?: DayNav; monthPick?: MonthPick;
}) {
  const { title, groups, month, today, dayNav } = props;
  const t = useTranslations("Attendance");
  const format = useFormatter();
  const calendar = props.monthPick;
  const [stack, setStack] = useState<View[]>(() => calendar?.startInMonth
    ? [{ type: "list" }, { type: "month", month: calendar.date.slice(0, 7) }]
    : [{ type: "list" }]);
  // Moving to another day goes back to its list without remounting, so the arrow just clicked keeps focus and the
  // dialog stays open.
  const [shownDate, setShownDate] = useState(dayNav?.date);
  if (dayNav && dayNav.date !== shownDate) {
    setShownDate(dayNav.date);
    setStack([{ type: "list" }]);
  }
  const view = stack[stack.length - 1];

  const push = (next: View) => setStack(prev => [...prev, next]);
  const pop = () => setStack(prev => prev.slice(0, -1));
  const selectUser = (user: BoardUser) => push({ type: "person", user, month });
  // Picking someone from a day's list replaces the whole trail above the list, so it never goes deeper than list > calendar > day.
  const switchUser = (user: BoardUser, from: string) => setStack(prev => [prev[0], { type: "person", user, month: from }]);

  const dayTitle = (date: string) => {
    const weekday = format.dateTime(new Date(`${date}T00:00:00Z`), { timeZone: "UTC", weekday: "short" });
    return `${shortDate(date)} ${weekday}`;
  };

  const navigating = dayNav && view.type === "list";

  return (
    <>
      {/* Room on the right for the close button. */}
      <Dialog.Header pe={12}>
        {navigating ? (
          <HStack gap={1} w="full">
            <IconButton size="xs" minW="6" variant="ghost" aria-label={t("day.previous")} onClick={() => dayNav.goTo(addDays(dayNav.date, -1))}>
              <LuChevronLeft />
            </IconButton>
            {/* A fixed width that fits the longest date in either language, so the arrows stay put from day to day. */}
            <Dialog.Title {...DATE_LABEL}>{title}</Dialog.Title>
            <IconButton size="xs" minW="6" variant="ghost" aria-label={t("day.next")} onClick={() => dayNav.goTo(addDays(dayNav.date, 1))}>
              <LuChevronRight />
            </IconButton>
            <TodayButton isToday={dayNav.date === today} onClick={() => dayNav.goTo(today)} />
            <MonthOverviewButton onClick={() => push({ type: "month", month: dayNav.date.slice(0, 7) })} />
          </HStack>
        ) : (
          <HStack gap={1}>
            {stack.length > 1 && (
              <IconButton size="xs" variant="ghost" aria-label={t("back")} onClick={pop}>
                <LuChevronLeft />
              </IconButton>
            )}
            {view.type === "list" && calendar ? (
              <>
                <Dialog.Title>{title}</Dialog.Title>
                <MonthOverviewButton onClick={() => push({ type: "month", month: calendar.date.slice(0, 7) })} />
              </>
            ) : (
              <Dialog.Title>{view.type === "day" ? dayTitle(view.date) : view.type === "month" ? t("calendar.month") : title}</Dialog.Title>
            )}
          </HStack>
        )}
      </Dialog.Header>
      <Dialog.Body pb={6}>
        {view.type === "list" && (dayNav?.failed ? (
          <HStack gap={2}>
            <Text fontSize="sm" color="red.fg">{t("day.loadFailed")}</Text>
            <Button size="xs" variant="outline" onClick={dayNav.retry}>{t("retry")}</Button>
          </HStack>
        ) : (
          <>
            {dayNav?.loading && <Spinner size="sm" />}
            {/* Kept mounted while the next day loads, so the search box keeps its text and doesn't grab focus again. */}
            <Box display={dayNav?.loading ? "none" : undefined}>
              <UserListView groups={groups} onSelectUser={user => selectUser(user)} />
            </Box>
          </>
        ))}
        {view.type === "month" && calendar && (
          <MonthOverview
            month={view.month}
            selected={calendar.date}
            today={today}
            onMonthChange={next => setStack(prev => [...prev.slice(0, -1), { type: "month", month: next }])}
            onSelectDate={date => {
              setStack([{ type: "list" }]);
              calendar.pick(date);
            }}
          />
        )}
        {view.type === "day" && <DayView date={view.date} onSelectUser={user => switchUser(user, view.date.slice(0, 7))} />}
        {view.type === "person" && (
          <PersonCalendar
            user={view.user}
            month={view.month}
            today={today}
            onMonthChange={next => setStack(prev => [...prev.slice(0, -1), { ...view, month: next }])}
            onSelectDate={date => push({ type: "day", date })}
          />
        )}
      </Dialog.Body>
      {/* Only days that can still be answered: past days open a read-only form. */}
      {navigating && dayNav.fillHref && dayNav.date >= today && (
        <Dialog.Footer>
          <Button asChild size="sm" variant="outline" w="full">
            <Link href={dayNav.fillHref}><LuCalendarCheck />{t("fillDay")}</Link>
          </Button>
        </Dialog.Footer>
      )}
    </>
  );
}

export function UserListDialog(props: {
  open: boolean;
  title: string;
  resetKey: string;
  groups: UserGroup[];
  month: string;
  today: string;
  onClose: () => void;
  dayNav?: DayNav;
  monthPick?: MonthPick;
}) {
  const { open, title, resetKey, groups, month, today, onClose, dayNav, monthPick } = props;

  return (
    <Dialog.Root
      size="sm"
      placement="center"
      scrollBehavior="inside"
      lazyMount
      unmountOnExit
      open={open}
      onOpenChange={change => { if (!change.open) onClose(); }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          {/* Fixed height so the dialog does not resize when switching between list, calendar and loading. */}
          <Dialog.Content h="min(34rem, 85dvh)">
            <DialogContent key={dayNav ? "day" : resetKey} title={title} groups={groups} month={month} today={today} dayNav={dayNav}
              monthPick={monthPick} />
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
