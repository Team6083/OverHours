import { z } from "zod";

import type { LabSchedule } from "@/generated/prisma";
import { addDays, isCalendarDate, weekdayOf } from "./attendance";

export const statuses = ["OPEN", "ON_REQUEST", "CLOSED"] as const;
export const layers = ["regular", "period"] as const;
export const layerSchema = z.enum([...layers, "single"]);
export const scheduleId = z.string().regex(/^[a-f0-9]{24}$/);
export const validDate = (v: string) => isCalendarDate(v) && v >= "0001-01-08" && v < "9999-12-01";
const date = z.string().refine(validDate);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null);
const fields = {
  status: z.enum(statuses), opens: time, closes: time, note: z.string().trim().max(200).default(""),
};
export type Rule = Omit<LabSchedule, "id">;
type Range = Pick<Rule, "start" | "end" | "weekdays">;
export type LabDay = Omit<LabSchedule, keyof Range> & { date: string; fallback: Rule["layer"] | null };
export type PlanSummary = LabSchedule & { date: string; count: number | null };

function validTimes({ status, opens, closes }: Pick<Rule, "status" | "opens" | "closes">) {
  if (!opens && !closes) return true;
  return status === "OPEN" && opens !== null && closes !== null && opens < closes;
}

export const editSchema = z.object(fields).refine(validTimes);
export const seriesSchema = z.object({
  ...fields, start: date, end: z.union([date, z.literal("")]).transform(v => v || null),
  weekdays: z.array(z.string().regex(/^[0-6]$/)).min(1).max(7)
    .transform(values => [...new Set(values.map(Number))].sort()),
}).refine(validTimes).refine(rule => firstDate(rule) !== null);

export function covers(rule: Range, date: string) {
  return rule.start <= date && (!rule.end || date <= rule.end) && rule.weekdays.includes(weekdayOf(date));
}

// A shared weekday must occur within seven days of the intersection's start.
export function firstDate(rule: Range, from = rule.start): string | null {
  const start = from > rule.start ? from : rule.start;
  const offset = Math.min(...rule.weekdays.map(day => (day - weekdayOf(start) + 7) % 7));
  if (!Number.isFinite(offset)) return null;
  const first = addDays(start, offset);
  return rule.end && first > rule.end ? null : first;
}

export function overlaps(a: Rule, b: Rule) {
  if (a.layer !== b.layer) return false;
  const first = firstDate({ ...a, weekdays: a.weekdays.filter(day => b.weekdays.includes(day)) }, b.start);
  return first !== null && (!b.end || first <= b.end);
}

export function listPlans(rules: LabSchedule[], today: string): PlanSummary[] {
  return rules.flatMap(rule => {
    const start = rule.start < today ? today : rule.start;
    const date = firstDate(rule, start);
    if (!date) return [];
    const end = rule.end;
    const count = end ? rule.weekdays.reduce((sum, day) => {
      const first = firstDate({ start, end, weekdays: [day] });
      return first ? sum + 1 + Math.floor((Date.parse(end) - Date.parse(first)) / 604800000) : sum;
    }, 0) : null;
    return [{ ...rule, start, date, count, ...(rule.status !== "OPEN" && { opens: null, closes: null }) }];
  }).sort((a, b) => a.date.localeCompare(b.date));
}

export function resolveDay(rules: LabSchedule[], date: string): LabDay | null {
  const priority = { single: 3, period: 2, regular: 1 };
  const [rule, lower] = rules.filter(r => covers(r, date)).sort((a, b) => priority[b.layer] - priority[a.layer]);
  if (!rule) return null;
  const { id, layer, status, opens, closes, note } = rule;
  return { id, date, layer, status, note, fallback: lower?.layer ?? null,
    opens: status === "OPEN" ? opens : null, closes: status === "OPEN" ? closes : null };
}

export function repeatKey(p: PlanSummary) {
  return JSON.stringify([p.id, p.layer, p.start, p.end, p.weekdays, p.status, p.opens, p.closes, p.note]);
}

export function planKey(p: LabDay) {
  return JSON.stringify([p.id, p.date, p.layer, p.fallback, p.status, p.opens, p.closes, p.note]);
}
