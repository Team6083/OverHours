import { z } from "zod";

import type { LabReport, LabSession } from "@/generated/prisma";
import { calendarDateInZone } from "./attendance";
import { resolveDay } from "./lab-hours";
import { toWallTime } from "./zoned-time";

const reminder = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
export const reportSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/),
  date: z.string(),
  revision: z.number().int().nonnegative(),
  action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("open") }),
    z.object({ kind: z.literal("close"), checked: z.literal(true) }),
    z.object({ kind: z.literal("undo"), reason: z.string().trim().min(1).max(200) }),
    z.object({ kind: z.literal("reminders"), start: reminder, end: reminder }),
  ]),
});
export type ReportInput = z.infer<typeof reportSchema>;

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

export function labStatus(row: LabSession, now: Date, zone: string) {
  const day = resolveDay(row);
  const [opened, closed] = activeReports(row.reports);
  const today = calendarDateInZone(now, zone);
  const time = row.date === today ? labTime(now, zone) : row.date < today ? "24:00" : "";
  const start = day.opens ?? row.remindOpen;
  const end = day.closes ?? row.remindClose;
  const cancelled = day.status === "CLOSED" && day.layer === "single" &&
    (row.period ?? row.regular)?.status === "OPEN";
  const status = closed
    ? day.closes && labTime(closed.at, zone) < day.closes ? "early" : "closed"
    : opened ? end && time >= end ? "lateClose" : "open"
      : cancelled ? "cancelled" : day.status === "CLOSED" ? "off"
        : day.status === "PENDING" ? "pending" : start && time >= start ? "lateOpen" : "scheduled";
  const next = closed ? null : opened ? "close" : day.status === "OPEN" ? "open" : null;
  return { status, cancelled, next, opened, closed } as const;
}
