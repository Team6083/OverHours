import "server-only";
import { auth, Role } from "@/auth";
import { Prisma, Team } from "@/generated/prisma";
import { SUPPORTED_LOCALES } from "@/i18n/locales";
import { objectIdSchema } from "../objectid";
import prisma from "../prisma";
import { LocalizedNames, parseLocalizedNames } from "../team-names";
import { parseAutoJoinRoles } from "../team-roles";
import { getTeamDescendants, wouldCreateCycle } from "../team-tree";

export type TeamDTO = {
  id: string;
  name: string;
  localizedNames: LocalizedNames;
  parentTeamId?: string;
  // Distinct users in this team or any of its sub-teams, like the member list
  memberCount: number;
  // Users with any of these Keycloak roles join the team automatically
  autoJoinRoles: string[];

  createdAt: Date;
  updatedAt: Date;
}

export type TeamMemberDTO = {
  id: string;
  name: string;
  email: string;
  image?: string;
  // In the team itself, so they can be removed here
  direct: boolean;
  // The sub-teams (at any depth) they are in, which also make them a member of this team
  viaTeams: { id: string; name: string }[];
  // Joined because of one of the team's auto-join roles; leaves when the role is gone
  viaRole: boolean;
}

export class TeamError extends Error { }

function prismaErrorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}

/**
 * Turns an error from a team mutation into a {@link TeamError} the admin can be shown, or `undefined` when it
 * is unexpected.
 */
export function toTeamError(error: unknown): TeamError | undefined {
  if (error instanceof TeamError) {
    return error;
  }

  switch (prismaErrorCode(error)) {
    // Record not found: another admin deleted the team or user in the meantime
    case "P2025":
      return new TeamError("The team or user no longer exists.");
  }

  return undefined;
}

const MAX_TREE_ATTEMPTS = 5;
// A write conflict on the lock, or two first-time lock inserts hitting the unique index
const TREE_CONFLICTS = new Set(["P2034", "P2002"]);

/**
 * Runs a change to the team tree in a transaction that first writes the shared tree lock, so two changes at
 * the same moment (two moves that together make a cycle, a create under a parent being deleted) conflict and
 * the retry checks again against the other's result.
 */
async function changeTeamTree<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.teamTreeLock.upsert({ where: { key: "tree" }, create: { key: "tree" }, update: { updatedAt: new Date() } });
        return fn(tx);
      });
    } catch (error) {
      if (!TREE_CONFLICTS.has(String(prismaErrorCode(error))) || attempt >= MAX_TREE_ATTEMPTS) throw error;
      await new Promise(resolve => setTimeout(resolve, attempt * 20 + Math.random() * 40));
    }
  }
}

export type TeamTreeEntry = { id: string; name: string; parentTeamId?: string };

/** Every team's place in the tree, to work out sub-team membership. */
export async function getTeamTree(db: Prisma.TransactionClient = prisma): Promise<TeamTreeEntry[]> {
  const teams = await db.team.findMany({ select: { id: true, name: true, parentTeamId: true } });
  return teams.map(team => ({ id: team.id, name: team.name, parentTeamId: team.parentTeamId ?? undefined }));
}

/**
 * Counts the distinct members of each team, counting members of a sub-team as members of its ancestors too.
 * Reads `User.teamIds`, the side the member list reads: `Team.userIds` may still hold ids of users deleted
 * before teams were cleaned up on user deletion.
 */
async function countMembers(teamIds: string[], tree: TeamTreeEntry[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (teamIds.length === 0) {
    return counts;
  }

  const subtrees = new Map(teamIds.map(id => [id, new Set([id, ...getTeamDescendants(tree, id).map(t => t.id)])]));
  const allIds = Array.from(new Set(Array.from(subtrees.values()).flatMap(ids => Array.from(ids))));

  const users = await prisma.user.findMany({
    where: { teamIds: { hasSome: allIds } },
    select: { teamIds: true },
  });
  for (const [teamId, subtree] of subtrees) {
    counts.set(teamId, users.filter(user => user.teamIds.some(id => subtree.has(id))).length);
  }

  return counts;
}

/** `tree` is every team, when the caller already has it. */
async function teamsToDTOs(teams: Team[], tree?: TeamTreeEntry[]): Promise<TeamDTO[]> {
  const counts = await countMembers(teams.map(team => team.id), tree ?? await getTeamTree());
  return teams.map(team => prismaTeamToDTO(team, counts.get(team.id) ?? 0));
}

export function prismaTeamToDTO(team: Team, memberCount: number): TeamDTO {
  return {
    id: team.id,
    name: team.name,
    localizedNames: parseLocalizedNames(team.localizedNames),
    parentTeamId: team.parentTeamId ?? undefined,
    memberCount,
    autoJoinRoles: team.autoJoinRoles,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
  };
}

export async function requireAdmin() {
  const session = await auth();

  if (!session) {
    throw new Error("Unauthorized");
  }

  if (session.user.role !== Role.ADMIN) {
    throw new Error("Forbidden");
  }

  return session;
}

function assertValidId(id: string) {
  if (!objectIdSchema.safeParse(id).success) {
    throw new TeamError("Invalid team id.");
  }
}

function normalizeName(name: string) {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new TeamError("Team name cannot be empty.");
  }
  return trimmed;
}

export async function getTeamDTO(id: string): Promise<TeamDTO | null> {
  await requireAdmin();

  if (!objectIdSchema.safeParse(id).success) {
    return null;
  }

  const team = await prisma.team.findUnique({ where: { id } });
  return team ? (await teamsToDTOs([team]))[0] : null;
}

export async function getAllTeamDTOs(): Promise<TeamDTO[]> {
  await requireAdmin();

  const teams = await prisma.team.findMany({ orderBy: { name: "asc" } });
  return teamsToDTOs(teams, teams.map(team => ({ ...team, parentTeamId: team.parentTeamId ?? undefined })));
}

/** The teams a user is directly in, by name. */
export async function getTeamsForUser(userId: string): Promise<{ id: string; name: string; localizedNames: LocalizedNames }[] | undefined> {
  const session = await auth();
  if (!session || (session.user.id !== userId && session.user.role !== Role.ADMIN)) {
    return undefined;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { teams: { select: { id: true, name: true, localizedNames: true }, orderBy: { name: "asc" } } },
  });

  return user?.teams.map(team => ({ ...team, localizedNames: parseLocalizedNames(team.localizedNames) }));
}

/**
 * The members of a team: its own members and the members of its sub-teams at any depth. Sub-team members are
 * managed on their sub-team, so they are not `direct` here.
 */
export async function getTeamMembers(teamId: string): Promise<TeamMemberDTO[]> {
  await requireAdmin();
  assertValidId(teamId);

  const descendants = getTeamDescendants(await getTeamTree(), teamId);
  const users = await prisma.user.findMany({
    where: { teamIds: { hasSome: [teamId, ...descendants.map(team => team.id)] } },
    orderBy: { name: "asc" },
  });

  return users.map(user => ({
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image ?? undefined,
    direct: user.teamIds.includes(teamId),
    viaTeams: descendants
      .filter(team => user.teamIds.includes(team.id))
      .map(team => ({ id: team.id, name: team.name })),
    viaRole: user.roleTeamIds.includes(teamId),
  }));
}

export async function createTeam(name: string, parentTeamId?: string): Promise<TeamDTO> {
  await requireAdmin();

  if (parentTeamId) {
    assertValidId(parentTeamId);
  }

  const team = await changeTeamTree(async (tx) => {
    if (parentTeamId && await tx.team.count({ where: { id: parentTeamId } }) === 0) {
      throw new TeamError("The parent team no longer exists.");
    }

    return tx.team.create({
      data: { name: normalizeName(name), parentTeamId },
    });
  });

  return prismaTeamToDTO(team, 0);
}

export async function updateTeam(
  id: string,
  data: {
    name?: string;
    // One locale's name; empty removes it, so the team shows its main name in that locale.
    localizedName?: { locale: string; name: string };
    parentTeamId?: string | null;
    autoJoinRoles?: string | string[];
  },
): Promise<TeamDTO> {
  await requireAdmin();
  assertValidId(id);

  let autoJoinRoles: string[] | undefined;
  if (data.autoJoinRoles !== undefined) {
    try {
      autoJoinRoles = parseAutoJoinRoles(data.autoJoinRoles);
    } catch (error) {
      throw new TeamError((error as Error).message);
    }
  }

  if (data.localizedName && !SUPPORTED_LOCALES.includes(data.localizedName.locale)) {
    throw new TeamError("Unsupported language.");
  }

  const team = await changeTeamTree(async (tx) => {
    if (data.parentTeamId) {
      const parentTeamId = data.parentTeamId;
      assertValidId(parentTeamId);

      const teams = await tx.team.findMany({ select: { id: true, parentTeamId: true } });
      if (!teams.some(team => team.id === parentTeamId)) {
        throw new TeamError("The parent team no longer exists.");
      }
      const tree = teams.map(team => ({ id: team.id, parentTeamId: team.parentTeamId ?? undefined }));
      if (wouldCreateCycle(tree, id, parentTeamId)) {
        throw new TeamError("A team cannot be moved under itself or one of its sub-teams.");
      }
    }

    // Read inside the transaction, so names set at the same time for other locales are kept.
    let localizedNames: LocalizedNames | undefined;
    if (data.localizedName) {
      const current = await tx.team.findUnique({ where: { id }, select: { localizedNames: true } });
      const { locale, name } = data.localizedName;
      localizedNames = { ...parseLocalizedNames(current?.localizedNames), [locale]: name.trim() || undefined };
      localizedNames = parseLocalizedNames(localizedNames);
    }

    return tx.team.update({
      where: { id },
      data: {
        name: data.name === undefined ? undefined : normalizeName(data.name),
        localizedNames,
        parentTeamId: data.parentTeamId,
        autoJoinRoles,
      },
    });
  });

  return (await teamsToDTOs([team]))[0];
}

/** Deletes a team that has no sub-teams, and removes it from its members. */
export async function deleteTeam(id: string) {
  await requireAdmin();
  assertValidId(id);

  await changeTeamTree(async (tx) => {
    if (await tx.team.count({ where: { parentTeamId: id } }) > 0) {
      throw new TeamError("Delete or move the sub-teams of this team first.");
    }

    const members = await tx.user.findMany({
      where: { teamIds: { has: id } },
      select: { id: true, teamIds: true, roleTeamIds: true },
    });
    for (const member of members) {
      await tx.user.update({
        where: { id: member.id },
        data: {
          teamIds: member.teamIds.filter(teamId => teamId !== id),
          roleTeamIds: member.roleTeamIds.filter(teamId => teamId !== id),
        },
      });
    }

    const rules = await tx.reminderRule.findMany({ where: { teamId: id }, select: { id: true } });
    await tx.reminderDelivery.deleteMany({ where: { ruleId: { in: rules.map(rule => rule.id) } } });
    await tx.reminderRule.deleteMany({ where: { teamId: id } });
    await tx.statRange.updateMany({ where: { teamId: id }, data: { teamId: null } });
    await tx.team.delete({ where: { id } });
  });
}

export async function addTeamMembers(teamId: string, userIds: string[]) {
  await requireAdmin();
  assertValidId(teamId);
  userIds.forEach(assertValidId);

  await prisma.team.update({
    where: { id: teamId },
    data: { users: { connect: userIds.map(id => ({ id })) } },
  });
}

export async function removeTeamMember(teamId: string, userId: string) {
  await requireAdmin();
  assertValidId(teamId);
  assertValidId(userId);

  // A member who joined by role can be removed too, e.g. someone who left long ago and never signs in again
  // (their role memberships are only re-evaluated at sign-in). If they still have the role, the role sync
  // adds them back at their next sign-in or token refresh.
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { teamIds: true, roleTeamIds: true } });
    if (!user) {
      throw new TeamError("The team or user no longer exists.");
    }

    // A member through a sub-team only is managed on that sub-team
    if (!user.teamIds.includes(teamId)) {
      const viaTeams = getTeamDescendants(await getTeamTree(tx), teamId).filter(team => user.teamIds.includes(team.id));
      if (viaTeams.length > 0) {
        throw new TeamError(
          `This user is a member through ${viaTeams.map(team => `"${team.name}"`).join(", ")}. Remove them from there instead.`,
        );
      }
    }

    await tx.user.update({
      where: { id: userId },
      data: {
        teams: { disconnect: { id: teamId } },
        roleTeamIds: user.roleTeamIds.filter(id => id !== teamId),
      },
    });
  });
}

/**
 * Removes users from every team they belong to. On MongoDB, Prisma does not clear the ids that a deleted
 * user leaves in `Team.userIds`, so call this before deleting users.
 */
export async function removeUsersFromAllTeams(tx: Prisma.TransactionClient, userIds: string[]) {
  const teams = await tx.team.findMany({
    where: { userIds: { hasSome: userIds } },
    select: { id: true, userIds: true },
  });

  for (const team of teams) {
    await tx.team.update({
      where: { id: team.id },
      data: { userIds: team.userIds.filter(id => !userIds.includes(id)) },
    });
  }

}
