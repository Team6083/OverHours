"use server";

import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import type { LabSchedule, Prisma } from "@/generated/prisma";
import { addDays } from "@/lib/attendance";
import { getToday } from "@/lib/data/attendance-dto";
import { firstEditableDate, lockSchedules, schedulesFrom, singleDay } from "@/lib/data/lab-schedules";
import { covers, editSchema, firstDate, layerSchema, listPlans, overlaps, planKey, repeatKey, resolveDay, type Rule, seriesSchema, validDate } from "@/lib/lab-hours";
import prisma from "@/lib/prisma";

type Tx = Prisma.TransactionClient;

async function replace(tx: Tx, rules: LabSchedule[], old: LabSchedule, cutoff: string, next?: Rule) {
  const others = rules.filter(r => r.id !== old.id);
  if (next && others.some(r => overlaps(next, r))) return "conflict";
  const where = { id: old.id };
  const end = addDays(cutoff, -1);
  if (firstDate({ ...old, end })) {
    await tx.labSchedule.update({ where, data: { end } });
  } else {
    await tx.labSchedule.delete({ where });
  }
  if (next) await tx.labSchedule.create({ data: next });

  // Only inspect dates with saved duties. A cancellation still has a plan.
  const sessions = await tx.labSession.findMany({
    where: { date: { gte: cutoff, ...(old.end && { lte: old.end }) } }, select: { date: true },
  });
  const dropped = sessions.map(s => s.date).filter(date =>
    covers(old, date) && !(next && covers(next, date)) && !others.some(r => covers(r, date)));
  if (dropped.length) await tx.labSession.deleteMany({ where: { date: { in: dropped } } });
  return next ? firstDate(next)! : cutoff;
}

async function save(tx: Tx, date: string | null, form: FormData) {
  const now = getToday();
  if (date !== null && (!validDate(date) || date < now)) return "invalid";
  await lockSchedules(tx);
  const today = await firstEditableDate(tx, now);
  if (date && date < today) return "conflict";
  const rules = await schedulesFrom(tx, today);
  const fields = Object.fromEntries(form);
  const whole = form.get("whole");
  const remove = form.has("remove");
  const expected = form.get("expected");
  if (whole || date === null) {
    const layer = layerSchema.safeParse(whole || form.get("layer"));
    if (!layer.success || layer.data === "single") return "invalid";
    const old = whole ? rules.find(r => r.id === form.get("rule") && r.layer === layer.data) : undefined;
    if (whole) {
      const summary = old && listPlans([old], today)[0];
      if (!old || !summary || repeatKey(summary) !== expected) return "conflict";
      if (remove) return replace(tx, rules, old, today);
    }
    const parsed = seriesSchema.safeParse({ ...fields, weekdays: form.getAll("weekdays") });
    if (!parsed.success || parsed.data.start < today || (layer.data === "period" && !parsed.data.end)) return "invalid";
    const rule = { ...parsed.data, layer: layer.data };
    if (old) return replace(tx, rules, old, today, rule);
    if (rules.some(r => overlaps(rule, r))) return "conflict";
    await tx.labSchedule.create({ data: rule });
    return firstDate(rule)!;
  }

  const day = resolveDay(rules, date);
  if ((day ? planKey(day) : null) !== expected) return "conflict";
  const old = rules.find(r => r.id === day?.id);
  const following = form.get("following");
  if (following && (!old || old.layer === "single" || following !== old.layer)) return "conflict";
  if (remove || form.has("restore")) {
    if (!day || !old) return "conflict";
    if (following) return replace(tx, rules, old, date);
    if (remove && (old.layer !== "single" || day.fallback)) return "conflict";
    if (!remove && (!day.fallback || form.get("restore") !== day.layer)) return "conflict";
    if (old.layer === "single") return replace(tx, rules, old, date);
    // Restore just this date by splitting a period around it.
    const start = addDays(date, 1);
    const { layer, end, weekdays, status, opens, closes, note } = old;
    const tail = { layer, start, end, weekdays, status, opens, closes, note };
    await replace(tx, rules, old, date, firstDate(tail) ? tail : undefined);
    return date;
  }
  const result = editSchema.safeParse(fields);
  if (!result.success) return "invalid";
  if (following && old) {
    if (old.layer === "period" && !old.end) return "invalid";
    return replace(tx, rules, old, date, { ...result.data, layer: old.layer, start: date, end: old.end, weekdays: old.weekdays });
  }
  if (old?.layer === "single") {
    await tx.labSchedule.update({ where: { id: old.id }, data: result.data });
  } else {
    await tx.labSchedule.create({ data: singleDay(date, result.data) });
  }
  return date;
}

export async function saveHours(date: string | null, form: FormData): Promise<string> {
  const session = await auth();
  if (session?.user.role !== Role.ADMIN) throw new Error("Forbidden");
  try {
    const result = await prisma.$transaction(tx => save(tx, date, form));
    if (result !== "conflict" && result !== "invalid") revalidatePath("/lab-hours");
    return result;
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "P2002" || error.code === "P2034")) return "conflict";
    console.error("Failed to save lab hours", error);
    return "failed";
  }
}
