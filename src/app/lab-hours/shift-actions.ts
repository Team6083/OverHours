"use server";

import { rosterKey } from "@/lib/roster-key";
import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import { getToday } from "@/lib/data/attendance-dto";
import { resolveDay } from "@/lib/lab-hours";
import { inOrder, planKey, type RosterInput, rosterSchema, withinHours } from "@/lib/lab-shifts";
import prisma from "@/lib/prisma";

export async function saveRoster(input: RosterInput) {
  const viewer = await auth();
  if (!viewer?.user.id || viewer.user.role !== Role.ADMIN) throw new Error("Forbidden");
  const parsed = rosterSchema.safeParse(input);
  if (!parsed.success) return "invalid";
  const { id, revision, duties } = parsed.data;
  const ids = [...new Set(duties.flatMap(d => d.shifts.flatMap(s => s.userId ?? [])))];
  try {
    return await prisma.$transaction(async tx => {
      const row = await tx.labSession.findUnique({ where: { id } });
      if (!row || (!row.status && !row.period && !row.regular) || rosterKey(row) !== revision || row.date < getToday()) return "changed";
      const day = resolveDay(row);
      if (day.status !== "OPEN") return "changed";
      if (!withinHours(day, duties)) return "outside";
      if (ids.length && await tx.user.count({ where: { id: { in: ids } } }) !== ids.length) return "missing";
      for (const duty of duties) duty.shifts.sort(inOrder);
      const roster = duties.length ? { plan: planKey(day), duties } : null;
      await tx.labSession.update({ where: { id }, data: { roster: { set: roster } } });
      return "saved";
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2034") return "changed";
    throw error;
  } finally {
    revalidatePath("/lab-hours");
    revalidatePath("/admin/lab-hours");
  }
}
