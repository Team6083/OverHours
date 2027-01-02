import "server-only";
import { auth, Role } from "@/auth";
import { AttendanceEntry } from "@/generated/prisma";
import {
    addDays, AttendanceStatus, calendarDateInZone, DayStatus, dayStatuses, monthDates, ReliabilitySummary, summarizeReliability, weekDates,
} from "../attendance";
import { availabilityTime, type AvailabilityTime, type WeekTimes } from "../availability-times";
import { getTimeZone } from "../config";
import prisma from "../prisma";
import { type LocalizedNames, parseLocalizedNames } from "../team-names";
import { fromWallTime } from "../zoned-time";

/** Deliberately without email: emails are only visible to admins elsewhere. */
export type BoardUser = AvailabilityTime & { teams?: { id: string; name: string; localizedNames: LocalizedNames }[]; id: string; name: string; image: string | null };
export type BoardDay = { date: string } & Record<AttendanceStatus, BoardUser[]>;
/** The Admin API keeps its two answers until its design is settled (#132): will come is reported as AVAILABLE. */
export type ApiDayStatus = "AVAILABLE" | "UNAVAILABLE" | "NOT_FILLED";
export type ReliabilityRow = ReliabilitySummary & { user: BoardUser };
export type AdminAttendanceUser = {
  id: string;
  name: string;
  email: string;
  days: { date: string; status: ApiDayStatus }[];
};

const STATUS_FROM_DB: Record<AttendanceEntry["status"], AttendanceStatus> = {
  WillCome: "WILL_COME",
  Available: "AVAILABLE",
  Unavailable: "UNAVAILABLE",
};
const STATUS_TO_DB: Record<AttendanceStatus, AttendanceEntry["status"]> = {
  WILL_COME: "WillCome",
  AVAILABLE: "Available",
  UNAVAILABLE: "Unavailable",
};

const toStatus = (status: AttendanceEntry["status"]): AttendanceStatus => STATUS_FROM_DB[status];
const toApiStatus = (status: DayStatus): ApiDayStatus => status === "WILL_COME" ? "AVAILABLE" : status;

export function getToday(): string {
  return calendarDateInZone(new Date(), getTimeZone());
}

function startOfDay(date: string, offset: number): Date {
  const [y, m, d] = date.split("-").map(Number);
  return fromWallTime(y, m, d + offset, 0, 0, getTimeZone());
}

async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user.id) throw new Error("Unauthorized");
  return session.user.id;
}

async function boardFor(dates: string[]): Promise<BoardDay[]> {
  await requireUserId();

  const entries = await prisma.attendanceEntry.findMany({
    where: { date: { in: dates }, slot: "AllDay" },
    select: {
      date: true, status: true, arrival: true, departure: true,
      user: { select: { id: true, name: true, image: true,
        teams: { select: { id: true, name: true, localizedNames: true } },
      } },
    },
    orderBy: { user: { name: "asc" } },
  });

  const users = (date: string, status: AttendanceStatus): BoardUser[] => entries
    .filter(entry => entry.date === date && toStatus(entry.status) === status)
    .map(({ user, arrival, departure }) => ({
      id: user.id, name: user.name, image: user.image ?? null,
      ...(status !== "UNAVAILABLE" && {
        arrival: arrival ?? undefined, departure: departure ?? undefined,
        teams: user.teams?.map(team => ({ ...team, localizedNames: parseLocalizedNames(team.localizedNames) })),
      }),
    }));

  return dates.map(date => ({
    date,
    WILL_COME: users(date, "WILL_COME"),
    AVAILABLE: users(date, "AVAILABLE"),
    UNAVAILABLE: users(date, "UNAVAILABLE"),
  }));
}

/** Every member, for finding anyone's month, whether or not they answered this week. */
export async function getMembers(): Promise<BoardUser[]> {
  await requireUserId();
  const users = await prisma.user.findMany({ select: { id: true, name: true, image: true }, orderBy: { name: "asc" } });
  return users.map(user => ({ ...user, image: user.image ?? null }));
}

export const getWeekBoard = (weekStart: string): Promise<BoardDay[]> => boardFor(weekDates(weekStart));

export async function getDayBoard(date: string): Promise<BoardDay> {
  const [day] = await boardFor([date]);
  return day;
}

/** How many answered each way on each day of a month (days nobody answered are left out). */
export type MonthCounts = Record<string, Record<AttendanceStatus, number>>;

export async function getMonthCounts(month: string): Promise<MonthCounts> {
  await requireUserId();

  const entries = await prisma.attendanceEntry.findMany({
    where: { date: { in: monthDates(month) }, slot: "AllDay" },
    select: { date: true, status: true },
  });

  const counts: MonthCounts = {};
  for (const entry of entries) {
    counts[entry.date] ??= { WILL_COME: 0, AVAILABLE: 0, UNAVAILABLE: 0 };
    counts[entry.date][toStatus(entry.status)] += 1;
  }
  return counts;
}

/** Days of a `YYYY-MM` month on which the user clocked in, in `TZ`. */
export async function getUserAttendedDates(userId: string, month: string): Promise<string[]> {
  await requireUserId();
  const dates = monthDates(month);
  const logs = await prisma.timeLog.findMany({
    where: { userId, inTime: { gte: startOfDay(dates[0], 0), lt: startOfDay(dates[dates.length - 1], 1) } },
    select: { inTime: true },
  });
  const timeZone = getTimeZone();
  return [...new Set(logs.map(log => calendarDateInZone(log.inTime, timeZone)))];
}

/** One user's entries for a `YYYY-MM` month, for the member calendar. */
export async function getUserMonth(userId: string, month: string): Promise<Record<string, AttendanceStatus>> {
  await requireUserId();

  const entries = await prisma.attendanceEntry.findMany({
    where: { userId, date: { in: monthDates(month) }, slot: "AllDay" },
    select: { date: true, status: true },
  });

  return Object.fromEntries(entries.map(entry => [entry.date, toStatus(entry.status)]));
}

export async function getMyWeek(weekStart: string) {
  return (await getMyAvailability(weekStart)).answers;
}

export async function getMyAvailability(weekStart: string) {
  const userId = await requireUserId();

  const entries = await prisma.attendanceEntry.findMany({
    where: { userId, date: { in: weekDates(weekStart) }, slot: "AllDay" },
    select: { date: true, status: true, arrival: true, departure: true },
  });

  const times: WeekTimes = {};
  for (const { date, arrival, departure, status } of entries) {
    if (status !== "Unavailable" && (arrival || departure)) {
      times[date] = { arrival: arrival ?? undefined, departure: departure ?? undefined };
    }
  }
  return { answers: Object.fromEntries(entries.map(entry => [entry.date, toStatus(entry.status)])), times };
}

/** The signed-in user's usual week, by weekday (0 = Monday). */
export async function getMyPattern(): Promise<Partial<Record<number, AttendanceStatus>>> {
  const userId = await requireUserId();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { attendancePattern: true } });
  return Object.fromEntries((user?.attendancePattern ?? []).map(day => [day.weekday, toStatus(day.status)]));
}

export async function saveMyPattern(pattern: Partial<Record<number, AttendanceStatus>>): Promise<void> {
  const userId = await requireUserId();
  const days = Object.entries(pattern).flatMap(([weekday, status]) =>
    status ? [{ weekday: Number(weekday), status: STATUS_TO_DB[status] }] : []);
  await prisma.user.update({ where: { id: userId }, data: { attendancePattern: { set: days } } });
}

/** Replaces the user's entries for the days of the week that have not passed; a day left out is cleared. */
export async function saveMyWeek(weekStart: string, entries: Record<string, AttendanceStatus>, times: WeekTimes = {}): Promise<boolean> {
  const userId = await requireUserId();

  const today = getToday();
  const dates = weekDates(weekStart).filter(date => date >= today);
  if (dates.length === 0) return false;

  for (const [date, range] of Object.entries(times)) {
    // An open tab may still send yesterday's times just after midnight.
    if (date < today) continue;
    if (!dates.includes(date) || !entries[date] || entries[date] === "UNAVAILABLE" || !availabilityTime.safeParse(range).success) return false;
  }
  const rows = dates.flatMap(date => {
    const status = entries[date];
    if (!status) return [];
    return [{ userId, date, status: STATUS_TO_DB[status], ...times[date] }];
  });

  await prisma.$transaction(async (tx) => {
    await tx.attendanceEntry.deleteMany({ where: { userId, date: { in: dates }, slot: "AllDay" } });
    if (rows.length > 0) {
      await tx.attendanceEntry.createMany({ data: rows });
    }
  });

  return true;
}

/**
 * Answers against time logs on the answered days in `dates`, for one user or (without `userId`) everyone who
 * answered. Only the answering members' own logs on those days are read.
 */
async function reliabilityFor(dates: string[], userId?: string): Promise<ReliabilityRow[]> {
  if (dates.length === 0) return [];

  const entries = await prisma.attendanceEntry.findMany({
    where: { userId, date: { in: dates }, slot: "AllDay" },
    select: { userId: true, date: true, status: true },
  });
  if (entries.length === 0) return [];

  const answeredDates = [...new Set(entries.map(e => e.date))].sort();
  const userIds = [...new Set(entries.map(e => e.userId))];
  const timeZone = getTimeZone();
  const [logs, users] = await Promise.all([
    prisma.timeLog.findMany({
      where: {
        userId: { in: userIds },
        inTime: { gte: startOfDay(answeredDates[0], 0), lt: startOfDay(answeredDates[answeredDates.length - 1], 1) },
      },
      select: { userId: true, inTime: true },
    }),
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true, image: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return users.map(user => ({
    user: { id: user.id, name: user.name, image: user.image ?? null },
    ...summarizeReliability(
      entries.filter(e => e.userId === user.id).map(e => ({ date: e.date, status: toStatus(e.status) })),
      logs.filter(l => l.userId === user.id).map(l => calendarDateInZone(l.inTime, timeZone)),
    ),
  }));
}

/** Only days that are over count, so a member who will still come later today is not a no-show. */
export const pastDates = (dates: string[]): string[] => {
  const today = getToday();
  return dates.filter(date => date < today);
};

export async function getMyReliability(days = 30): Promise<ReliabilityRow | null> {
  const userId = await requireUserId();
  const yesterday = addDays(getToday(), -1);
  const dates = Array.from({ length: days }, (_, i) => addDays(yesterday, i - days + 1));
  const [row] = await reliabilityFor(dates, userId);
  return row ?? null;
}

export async function getTeamReliability(dates: string[]): Promise<ReliabilityRow[]> {
  const session = await auth();
  if (session?.user.role !== Role.ADMIN) throw new Error("Forbidden");
  return reliabilityFor(pastDates(dates));
}

// For the API-key authenticated Admin API, which gates access in the route handler.

export async function adminGetAttendance(dates: string[]): Promise<AdminAttendanceUser[]> {
  const [users, entries] = await Promise.all([
    prisma.user.findMany({ select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }),
    prisma.attendanceEntry.findMany({
      where: { date: { in: dates }, slot: "AllDay" },
      select: { userId: true, date: true, status: true },
    }),
  ]);

  return users.map(user => ({
    ...user,
    days: dayStatuses(
      dates,
      entries.filter(entry => entry.userId === user.id).map(entry => ({ date: entry.date, status: toStatus(entry.status) })),
    ).map(day => ({ date: day.date, status: toApiStatus(day.status) })),
  }));
}
