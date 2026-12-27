import { isCalendarDate, weekStartOf } from "@/lib/attendance";
import { getMembers, getMyAvailability, getMyPattern, getMyReliability, getToday, getWeekBoard } from "@/lib/data/attendance-dto";
import AttendanceView from "./AttendanceView";
import MyReliability from "./MyReliability";

const RELIABILITY_DAYS = 30;

export default async function AttendancePage(props: { searchParams: Promise<{ week?: string; day?: string; list?: string }> }) {
  const { week, day, list } = await props.searchParams;
  const dayValid = day && isCalendarDate(day) ? day : undefined;

  const today = getToday();
  const weekStart = weekStartOf(week && isCalendarDate(week) ? week : dayValid ?? today);

  const [board, members, mine, pattern, reliability] = await Promise.all([
    getWeekBoard(weekStart),
    getMembers(),
    getMyAvailability(weekStart),
    getMyPattern().catch((error) => {
      console.error("Failed to load the usual week", error);
      return {};
    }),
    getMyReliability(RELIABILITY_DAYS).catch((error) => {
      console.error("Failed to load answer reliability", error);
      return null;
    }),
  ]);

  return (<>
    <AttendanceView key={weekStart} weekStart={weekStart} today={today} board={board} members={members} mine={mine.answers} times={mine.times} pattern={pattern} day={dayValid} openDay={list === "1" && !!dayValid} />
    <MyReliability row={reliability} days={RELIABILITY_DAYS} />
  </>);
}
