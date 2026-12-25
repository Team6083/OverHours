import { auth, Role } from "@/auth";
import { isCalendarDate, isMonth, monthDates, weekDates } from "@/lib/attendance";
import { getTimeZone } from "@/lib/config";
import { getToday } from "@/lib/data/attendance-dto";
import prisma from "@/lib/prisma";
import { redirectToSignIn } from "@/lib/require-sign-in";
import Schedule from "./Schedule";

type Params = { start?: string; view?: string; month?: string };

export default async function LabHours({ searchParams }: { searchParams: Promise<Params> }) {
  const session = await auth();
  if (!session?.user.id) return redirectToSignIn();
  const today = getToday();
  const { start, view, month } = await searchParams;
  const anchor = typeof start === "string" && isCalendarDate(start) && start < "9999-12-01" ? start : today;
  const calendar = view === "month"
    ? (typeof month === "string" && isMonth(month) && month < "9999-12" ? month : anchor.slice(0, 7))
    : null;
  const dates = weekDates(anchor);
  const requested = calendar ? [...dates, ...monthDates(calendar)] : dates;
  const rows = await prisma.labSession.findMany({
    where: { date: { in: requested } },
    select: { id: true, date: true, status: true, opens: true, closes: true, note: true },
  });

  return <Schedule key={anchor} {...{ dates, anchor, today, calendar, rows }}
    zone={getTimeZone()} admin={session.user.role === Role.ADMIN} />;
}
