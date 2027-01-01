import { z } from "zod";

import type { LabRoster } from "@/generated/prisma";
import type { LabDay } from "./lab-hours";
import { validDate } from "./lab-hours";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const shift = z.object({ start: time, end: time, userId: z.string().regex(/^[a-f0-9]{24}$/).nullable() })
  .refine(s => s.start < s.end);
const duty = z.object({
  name: z.string().trim().min(1).max(60).regex(/^[^\r\n]+$/),
  continuous: z.boolean(),
  shifts: z.array(shift).min(1).max(48),
});
export const rosterSchema = z.object({
  date: z.string().refine(validDate),
  revision: z.string().length(64),
  duties: z.array(duty).max(20).refine(items => new Set(items.map(d => d.name.toLowerCase())).size === items.length),
});
export type RosterInput = z.infer<typeof rosterSchema>;
export type Assignment = z.infer<typeof shift>;
export type DutyPlan = z.infer<typeof duty>;

type Hours = Pick<LabDay, "date" | "opens" | "closes" | "note" | "status">;

export function planKey(day: Hours) {
  return JSON.stringify([day.date, day.opens, day.closes, day.note]);
}

export function withinHours(day: Hours, duties: DutyPlan[]) {
  return duties.every(d => d.shifts.every(s => (!day.opens || s.start >= day.opens) && (!day.closes || s.end <= day.closes)));
}

export function inOrder(a: Assignment, b: Assignment) {
  return a.start.localeCompare(b.start) || a.end.localeCompare(b.end);
}

export type CoverageLine = {
  start: string; end: string; member: string | null; kind: "assigned" | "handoff" | "vacant" | "gap";
};

// A vacant slot is visible even if another shift overlaps it. Only unscheduled intervals need additional gap rows.
export function coverageFor(day: Hours, duty: DutyPlan, members: Map<string, string>) {
  const lines: CoverageLine[] = [];
  const sorted = [...duty.shifts].sort(inOrder);
  if (!sorted.length) return lines;
  let cursor = duty.continuous ? day.opens ?? sorted[0].start : null;
  const assigned: Assignment[] = [];
  for (const s of sorted) {
    const gapEnd = day.closes && day.closes < s.start ? day.closes : s.start;
    if (cursor && cursor < gapEnd) lines.push({ start: cursor, end: gapEnd, member: null, kind: "gap" });
    if (cursor && cursor < s.end) cursor = s.end;
    const member = s.userId ? members.get(s.userId) : null;
    if (!member) {
      lines.push({ start: s.start, end: s.end, member: null, kind: "vacant" });
      continue;
    }
    const handoff = assigned.some(prev => prev.end === s.start && prev.userId !== s.userId);
    lines.push({ start: s.start, end: s.end, member, kind: handoff ? "handoff" : "assigned" });
    assigned.push(s);
  }
  const end = day.closes ?? sorted.reduce((max, s) => s.end > max ? s.end : max, "");
  if (cursor && cursor < end) lines.push({ start: cursor, end, member: null, kind: "gap" });
  return lines;
}

export function rosterView(day: Hours, roster: LabRoster | null, members: Map<string, string>) {
  if (!roster || day.status !== "OPEN") return [];
  return roster.duties.map(d => ({
    name: d.name, continuous: d.continuous,
    review: roster.plan !== planKey(day) || d.shifts.some(s => s.userId && !members.has(s.userId)),
    lines: coverageFor(day, d, members),
  }));
}

export type ShiftDay = LabDay & {
  coverage: ReturnType<typeof rosterView>;
  editor?: Pick<RosterInput, "revision" | "duties">;
};
