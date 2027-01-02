"use server";

import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import { getToday } from "@/lib/data/attendance-dto";
import { lockSchedules, readCalendar } from "@/lib/data/lab-schedules";
import { inOrder, planKey, type RosterInput, rosterSchema, withinHours } from "@/lib/lab-shifts";
import prisma from "@/lib/prisma";
import { rosterKey } from "@/lib/roster-key";

export async function saveRoster(input: RosterInput) {
  const viewer = await auth();
  if (!viewer?.user.id || viewer.user.role !== Role.ADMIN) throw new Error("Forbidden");
  const parsed = rosterSchema.safeParse(input);
  if (!parsed.success) return "invalid";
  const { date, revision, duties } = parsed.data;
  const ids = [...new Set(duties.flatMap(d => d.shifts.flatMap(s => s.userId ?? [])))];
  try {
    return await prisma.$transaction(async tx => {
      await lockSchedules(tx);
      const { rows: [day] } = await readCalendar([date], undefined, tx);
      if (!day || date < getToday() || rosterKey(day) !== revision || day.status !== "OPEN") return "changed";
      if (!withinHours(day, duties)) return "outside";
      if (ids.length && await tx.user.count({ where: { id: { in: ids } } }) !== ids.length) return "missing";
      for (const duty of duties) duty.shifts.sort(inOrder);
      const roster = duties.length ? { plan: planKey(day), duties } : null;
      if (day.stored) await tx.labSession.update({ where: { date }, data: { roster: { set: roster } } });
      else if (roster) await tx.labSession.create({ data: { date, roster } });
      return "saved";
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "P2034" || error.code === "P2002")) return "changed";
    throw error;
  } finally {
    revalidatePath("/lab-hours");
  }
}
