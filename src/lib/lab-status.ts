import { z } from "zod";

import type { LabReport, LabSession } from "@/generated/prisma";
import { addDays, calendarDateInZone } from "./attendance";
import { resolveDay } from "./lab-hours";
import { toWallTime } from "./zoned-time";

const reminder = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
export const reportSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/),
  date: z.string(),
  revision: z.string().length(64),
  action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("open") }),
    z.object({ kind: z.literal("close"), checked: z.literal(true) }),
    z.object({ kind: z.literal("undo"), reason: z.string().trim().min(1).max(200) }),
    z.object({ kind: z.literal("reminders"), start: reminder, end: reminder }),
  ]),
});
export type ReportInput = z.infer<typeof reportSchema>;

/** Until when the next morning a closing can still be reported, for a lab that closes after midnight. */
const CLOSE_CUTOFF = "04:00";

export function labTime(date: Date, zone: string) {
  const { hour, minute } = toWallTime(date, zone);
  return [hour, minute].map(n => String(n).padStart(2, "0")).join(":");
}

// Undo retracts only the latest active report. The original and all corrections remain in order.
export function activeReports(reports: LabReport[]) {
  const active: LabReport[] = [];
  for (const report of reports) {
    if (report.kind === "undo") active.pop();
    else active.push(report);
  }
  return active;
}

export function canUndoReport(
  rowDate: string,
  opened: LabReport | undefined,
  closed: LabReport | undefined,
  now: Date,
  zone: string,
) {
  const last = closed ?? opened;
  if (!last) return false;
  const today = calendarDateInZone(now, zone);
  if (rowDate === today) return true;
  const yesterday = addDays(today, -1);
  return rowDate === yesterday && (!closed || calendarDateInZone(closed.at, zone) === today);
}

export function labStatus(row: LabSession, now: Date, zone: string) {
  const day = resolveDay(row);
  const [opened, closed] = activeReports(row.reports);
  const today = calendarDateInZone(now, zone);
  const past = row.date < today;
  const time = labTime(now, zone);
  const overnight = addDays(row.date, 1) === today && time < CLOSE_CUTOFF;
  const start = day.opens ?? row.remindOpen;
  const end = day.closes ?? row.remindClose;
  const cancelled = day.status === "CLOSED" && day.layer === "single" &&
    (row.period ?? row.regular)?.status === "OPEN";
  const closedDate = closed ? calendarDateInZone(closed.at, zone) : null;
  const status = closed
    ? day.closes && closedDate === row.date && labTime(closed.at, zone) < day.closes ? "early" : "closed"
    : opened
      ? past && !overnight ? "unclosed" : end && (overnight || row.date === today && time >= end) ? "lateClose" : "open"
      : cancelled ? "cancelled" : day.status === "CLOSED" ? "off"
        : day.status === "ON_REQUEST" ? "onRequest"
        : day.status === "PENDING" ? "pending"
          : row.opener?.policy === "NOT_REQUIRED" ? "scheduled"
            : past ? "unopened" : start && row.date === today && time >= start ? "lateOpen" : "scheduled";
  const next = closed ? null
    : opened ? (row.date === today || overnight ? "close" : null)
      : row.date === today && (day.status === "OPEN" || day.status === "ON_REQUEST" || day.status === "PENDING") ? "open" : null;
  return { status, cancelled, next, opened, closed } as const;
}
