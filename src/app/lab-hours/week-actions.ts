"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { auth, Role } from "@/auth";
import { isCalendarDate, weekStartOf } from "@/lib/attendance";
import { getToday } from "@/lib/data/attendance-dto";
import { firstEditableDate, lockSchedules, schedulesFrom, singleDay } from "@/lib/data/lab-schedules";
import { resolveDay, scheduleId, statuses } from "@/lib/lab-hours";
import prisma from "@/lib/prisma";

const status = z.enum(statuses);
const changes = z.array(z.object({
  date: z.string().refine(isCalendarDate),
  expected: z.object({ id: scheduleId, status: z.union([status, z.literal("PENDING")]) }).nullable(),
  status,
})).min(1).max(7);

export async function saveLabWeek(input: z.infer<typeof changes>) {
  const session = await auth();
  if (session?.user.role !== Role.ADMIN) throw new Error("Forbidden");
  const parsed = changes.safeParse(input);
  if (!parsed.success) return "invalid";
  const dates = parsed.data.map(item => item.date);
  const today = getToday();
  if (new Set(dates).size !== dates.length || dates.some(date => date < today || weekStartOf(date) !== weekStartOf(dates[0]))) {
    return "invalid";
  }
  try {
    const result = await prisma.$transaction(async tx => {
      await lockSchedules(tx);
      const cutoff = await firstEditableDate(tx, today);
      if (dates.some(date => date < cutoff)) return "conflict";
      const rules = await schedulesFrom(tx, today);
      const edits = parsed.data.map(input => ({ ...input, day: resolveDay(rules, input.date) }));
      for (const { day, expected } of edits) {
        if (day ? day.id !== expected?.id || day.status !== expected.status : expected !== null) return "conflict";
      }
      for (const { date, status, day } of edits) {
        if (day?.status === status) continue;
        if (day?.layer === "single") {
          await tx.labSchedule.update({ where: { id: day.id }, data: { status } });
        } else {
          const source = rules.find(r => r.id === day?.id);
          const data = singleDay(date, { status, note: source?.note ?? "", opens: source?.opens ?? null, closes: source?.closes ?? null });
          await tx.labSchedule.create({ data });
        }
      }
      return "saved";
    });
    revalidatePath("/lab-hours");
    return result;
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "P2034" || error.code === "P2002")) {
      return "conflict";
    }
    throw error;
  }
}
