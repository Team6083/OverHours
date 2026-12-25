import { z } from "zod";

import { datesInRange, isCalendarDate, weekdayOf } from "./attendance";

const date = z.string().refine(isCalendarDate);
export const statuses = ["OPEN", "CLOSED", "PENDING"] as const;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null);
const plan = {
  opens: time,
  closes: time,
  status: z.enum(statuses),
  note: z.string().trim().max(200).default(""),
};

type Plan = { status: typeof statuses[number]; opens: string | null; closes: string | null };
export type LabDay = Plan & { id: string; date: string; note: string };

function validTimes({ status, opens, closes }: Plan) {
  if (!opens && !closes) return true;
  return status === "OPEN" && opens !== null && closes !== null && opens < closes;
}

export const seriesSchema = z.object({
  ...plan,
  start: date,
  end: date,
  weekdays: z.array(z.string().regex(/^[0-6]$/)).min(1).max(7),
}).refine(validTimes)
  .transform(v => (datesInRange(v.start, v.end, 366) ?? [])
    .filter(day => v.weekdays.includes(String(weekdayOf(day))))
    .map(date => ({ date, opens: v.opens, closes: v.closes, status: v.status, note: v.note })))
  .refine(rows => rows.length > 0);

export const editSchema = z.object({ ...plan, date }).refine(validTimes);

export const sessionId = z.string().regex(/^[a-f0-9]{24}$/);
