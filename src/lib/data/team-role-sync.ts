import "server-only";
import type { Prisma } from "@/generated/prisma";
import prisma from "../prisma";
import { planRoleMemberships } from "../team-roles";

const MAX_SYNC_ATTEMPTS = 3;

/**
 * Makes the user's role memberships match their verified roles (see `planRoleMemberships`). Called at
 * sign-in and on every access token refresh; writes nothing when nothing changes.
 */
export async function syncUserRoleTeams(userId: string, roles: string[]) {
  for (let attempt = 1; ; attempt++) {
    try {
      // Read and write in one transaction, so an admin removing a member in between makes one of them fail
      // with a write conflict instead of this writing back the roleTeamIds it read before.
      await prisma.$transaction(tx => syncInTransaction(tx, userId, roles));
      return;
    } catch (error) {
      // Syncs of other users joining the same team also conflict on the team, so try again
      if ((error as { code?: unknown } | null)?.code !== "P2034" || attempt >= MAX_SYNC_ATTEMPTS) throw error;
      await new Promise(resolve => setTimeout(resolve, attempt * 20 + Math.random() * 40));
    }
  }
}

async function syncInTransaction(tx: Prisma.TransactionClient, userId: string, roles: string[]) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { teamIds: true, roleTeamIds: true },
  });
  if (!user) return;

  const teams = await tx.team.findMany({
    where: { autoJoinRoles: { isEmpty: false } },
    select: { id: true, autoJoinRoles: true },
  });

  const plan = planRoleMemberships({ roles, teamIds: user.teamIds, roleTeamIds: user.roleTeamIds }, teams);

  const unchanged = plan.join.length === 0 && plan.leave.length === 0
    && plan.roleTeamIds.length === user.roleTeamIds.length
    && plan.roleTeamIds.every(id => user.roleTeamIds.includes(id));
  if (unchanged) return;

  // The nested connect / disconnect also writes each joined or left Team's `userIds`
  await tx.user.update({
    where: { id: userId },
    data: {
      roleTeamIds: plan.roleTeamIds,
      teams: {
        connect: plan.join.map(id => ({ id })),
        disconnect: plan.leave.map(id => ({ id })),
      },
    },
  });
}
