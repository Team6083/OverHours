"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { auth, Role } from "@/auth";
import { isCalendarDate, weekStartOf } from "@/lib/attendance";
import { getToday } from "@/lib/data/attendance-dto";
import { resolveDay, sessionId, statuses } from "@/lib/lab-hours";
import prisma from "@/lib/prisma";

const status = z.enum(statuses);
const changes = z.array(z.object({
  date: z.string().refine(isCalendarDate),
  expected: z.object({ id: sessionId, status: z.union([status, z.literal("PENDING")]) }).nullable(),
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
      const rows = await tx.labSession.findMany({ where: { date: { in: dates } } });
      const byDate = new Map(rows.map(row => [row.date, row]));
      // Check every day before writing any change.
      for (const { date, expected } of parsed.data) {
        const row = byDate.get(date);
        if (row ? !(row.status || row.period || row.regular) || row.id !== expected?.id || resolveDay(row).status !== expected.status : expected !== null) return "conflict";
      }
      for (const { date, status } of parsed.data) {
        const row = byDate.get(date);
        if (!row) {
          await tx.labSession.create({ data: { date, status, note: "" } });
        } else if (resolveDay(row).status !== status) {
          // A weekly edit is a single-day override. Keep its note, times and duties.
          const plan = row.status ? row : row.period ?? row.regular;
          await tx.labSession.update({ where: { id: row.id }, data: {
            status, note: plan?.note ?? "", opens: plan?.opens ?? null, closes: plan?.closes ?? null,
          } });
        }
      }
      return "saved";
    });
    revalidatePath("/lab-hours");
    revalidatePath("/admin/lab-hours");
    return result;
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "P2034" || error.code === "P2002")) {
      revalidatePath("/admin/lab-hours");
      return "conflict";
    }
    throw error;
  }
}
