import { z } from "zod";

import { datesInRange, isCalendarDate, weekdayOf } from "./attendance";

const date = z.string().refine(isCalendarDate);
export const statuses = ["OPEN", "ON_REQUEST", "CLOSED"] as const;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null);
const plan = {
  opens: time,
  closes: time,
  status: z.enum(statuses),
  note: z.string().trim().max(200).default(""),
};

type Plan = { status: typeof statuses[number] | "PENDING"; opens: string | null; closes: string | null };
export const layers = ["regular", "period"] as const;
export const layerSchema = z.enum([...layers, "single"]);
type Layer = z.infer<typeof layerSchema>;
type Details = Plan & { note: string; seriesId?: string | null };
type StoredDay = {
  id: string; date: string; status: Plan["status"] | null;
  opens: string | null; closes: string | null; note: string;
  regular: Details | null; period: Details | null; seriesId?: string | null;
};
export type LabDay = Details & { id: string; date: string; layer: Layer; fallback: Layer | null };

// Resolve on the server so lower-priority notes stay out of the member view.
export function resolveDay(row: StoredDay): LabDay {
  const layer = row.status ? "single" : row.period ? "period" : "regular";
  const source = row.status ? row : row.period ?? row.regular;
  if (!source?.status) throw new Error("Lab session has no plan");
  return {
    id: row.id, date: row.date, layer,
    fallback: layer === "single" && row.period ? "period" : layer !== "regular" && row.regular ? "regular" : null,
    status: source.status, note: source.note, seriesId: source.seriesId ?? null,
    opens: source.status === "OPEN" ? source.opens : null,
    closes: source.status === "OPEN" ? source.closes : null,
  };
}

export type PlanSummary = {
  key: string; dates: string[]; seriesId?: string | null; id: string; date: string; end: string; weekdays: number[]; count: number; layer: Layer;
  status: Plan["status"]; opens: string | null; closes: string | null; note: string;
};

/** One entry per repeated schedule and per one-day change, from rows in date order. Keep the first date even when a higher layer covers it. */
export function listPlans(rows: StoredDay[]): PlanSummary[] {
  const series = new Map<string, PlanSummary>();
  const single: PlanSummary[] = [];
  for (const row of rows) {
    const { id, date } = row;
    if (row.status) {
      const { status, opens, closes, note } = row;
      single.push({ key: id, dates: [date], id, date, end: date, weekdays: [weekdayOf(date)], count: 1, layer: "single", status, opens, closes, note });
    }
    for (const layer of layers) {
      const plan = row[layer];
      if (!plan) continue;
      const { status, opens, closes, note } = plan;
      const key = JSON.stringify([layer, plan.seriesId ?? id, status, opens, closes, note]);
      const found = series.get(key);
      if (!found) {
        series.set(key, { key, seriesId: plan.seriesId, dates: [date], id, date, end: date, weekdays: [weekdayOf(date)], count: 1, layer, status, opens, closes, note });
        continue;
      }
      found.end = date;
      found.count++;
      found.dates.push(date);
      if (!found.weekdays.includes(weekdayOf(date))) found.weekdays.push(weekdayOf(date));
    }
  }
  return [...series.values(), ...single].map(plan => ({
    ...plan, weekdays: plan.weekdays.sort(),
    ...(plan.status !== "OPEN" && { opens: null, closes: null }),
  }));
}

export function repeatKey(plan: PlanSummary) {
  return JSON.stringify([plan.key, plan.dates]);
}

// Duties share the session document, so edits compare the plan instead of updatedAt.
export function planKey({ date, layer, fallback, seriesId, status, opens, closes, note }: LabDay) {
  return JSON.stringify([date, layer, fallback, seriesId, status, opens, closes, note]);
}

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
