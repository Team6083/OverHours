"use server";

import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import { getToday } from "@/lib/data/attendance-dto";
import { lockSchedules, schedulesFrom } from "@/lib/data/lab-schedules";
import { getTeamTree } from "@/lib/data/team-dto";
import { allowsMemberOpening, changeSchema, type DutyChange, eligibleFor, vacant } from "@/lib/lab-duties";
import { resolveDay } from "@/lib/lab-hours";
import prisma from "@/lib/prisma";

function retryable(error: unknown) {
  if (!(error instanceof Error) || !("code" in error)) return false;
  // MongoDB can report a transaction abort at commit instead of a write conflict.
  return error.code === "P2034" || error.code === "P2002" ||
    (error.code === "P2028" && error.message.includes("has been aborted"));
}

export async function changeDuty(input: DutyChange) {
  const session = await auth();
  if (!session?.user.id) throw new Error("Unauthorized");
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return "invalid";
  const { date, key, expected, action } = parsed.data;
  const viewer = session.user.id;
  const admin = session.user.role === Role.ADMIN;
  if (action.type === "manage" && !admin) return "forbidden";

  const attempt = () => prisma.$transaction(async tx => {
    await lockSchedules(tx);
    const day = resolveDay(await schedulesFrom(tx, date, date), date);
    if (!day) return "changed";
    const row = await tx.labSession.findUnique({ where: { date } });
    if (action.type !== "manage" && date < getToday()) return "changed";
    const current = row?.[key] ?? vacant;
    if (current.userId !== expected.userId || current.policy !== expected.policy ||
        current.teamId !== expected.teamId || allowsMemberOpening(current) !== allowsMemberOpening(expected)) return "changed";
    const open = day.status === "OPEN";
    let next = { ...current };
    if (action.type === "release") {
      if (current.userId !== viewer) return "forbidden";
      next.userId = null;
    } else if (action.type === "claim") {
      if (!open || current.userId || current.policy === "NOT_REQUIRED") return "changed";
      if (!admin) {
        const member = await tx.user.findUnique({ where: { id: viewer }, select: { teamIds: true } });
        const tree = current.policy === "TEAM" ? await getTeamTree(tx) : [];
        if (!member || !eligibleFor(current, member.teamIds, tree)) return "forbidden";
      }
      next.userId = viewer;
    } else {
      next = action.next;
      if (key !== "opener" && (next.policy === "NOT_REQUIRED" || next.anyoneCanOpen)) return "invalid";
      if (!open && next.userId && next.userId !== current.userId) return "changed";
      if (next.teamId && !await tx.team.findUnique({ where: { id: next.teamId }, select: { id: true } })) return "invalid";
      if (next.userId && !await tx.user.findUnique({ where: { id: next.userId }, select: { id: true } })) return "invalid";
    }
    if (row) await tx.labSession.update({ where: { date }, data: { [key]: next } });
    else await tx.labSession.create({ data: { date, [key]: next } });
    return "saved";
  });

  // Start a fresh transaction so every retry checks the original expected duty again.
  for (let retry = 0; ; retry++) {
    try {
      const result = await attempt();
      revalidatePath("/lab-hours");
      return result;
    } catch (error) {
      if (!retryable(error)) throw error;
      if (retry >= 3) {
        revalidatePath("/lab-hours");
        return "changed";
      }
      await new Promise(resolve => setTimeout(resolve, (10 + Math.random() * 10) * 2 ** retry));
    }
  }
}
