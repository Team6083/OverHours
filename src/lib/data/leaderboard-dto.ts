import "server-only";
import { cache } from "react";

import { getLeaderboardInactiveDays } from "../config";
import prisma from "../prisma";
import { getTeamDescendants } from "../team-tree";
import { getActiveStatRangeDTOs } from "./statrange-dto";
import { getTeamTree } from "./team-dto";
import { getAllUsersTotalTimeSec } from "./timelog-dto";
import { getAllUserNames } from "./user-dto";

/** All-time totals, worked out once per request however many callers (page, layout) ask. */
export const getAllTimeTotals = cache(() => getAllUsersTotalTimeSec());

export type LeaderboardEntry = { id: string; name: string; duration: number };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Ids of the users with a clock-in (of any status) in the last `days` days. */
async function getRecentlyClockedInUserIds(days: number, now = new Date()): Promise<Set<string>> {
  const groups = await prisma.timeLog.groupBy({
    by: ["userId"],
    where: { inTime: { gte: new Date(now.getTime() - days * DAY_MS) } },
  });
  return new Set(groups.map(group => group.userId));
}

/** Ids of the members of a team, counting its sub-teams' members too, like the team's member list. */
async function getTeamMemberIds(teamId: string): Promise<Set<string>> {
  const descendants = getTeamDescendants(await getTeamTree(), teamId);
  const users = await prisma.user.findMany({
    where: { teamIds: { hasSome: [teamId, ...descendants.map(team => team.id)] } },
    select: { id: true },
  });
  return new Set(users.map(user => user.id));
}

/**
 * The leaderboard, most time first.
 *
 * - With a stat range: the totals inside that range. If the range belongs to a team, only that team's members are
 *   listed. An unknown or archived range gives an empty list.
 * - Without: all-time totals, leaving out users with no clock-in in the last `LEADERBOARD_INACTIVE_DAYS` days
 *   (nobody is left out when it is unset).
 */
export async function getLeaderboard(opts?: { statRangeId?: string }): Promise<LeaderboardEntry[]> {
  const names = Object.fromEntries((await getAllUserNames()).map(user => [user.id, user.name]));

  let totals: Record<string, number>;
  let keep: Set<string> | undefined;

  if (opts?.statRangeId) {
    const range = (await getActiveStatRangeDTOs()).find(statRange => statRange.id === opts.statRangeId);
    if (!range) return [];

    const [rangeTotals, members] = await Promise.all([
      getAllUsersTotalTimeSec({ startDate: range.startDate, endDate: range.endDate }),
      range.teamId ? getTeamMemberIds(range.teamId) : Promise.resolve(undefined),
    ]);
    totals = rangeTotals;
    keep = members;
  } else {
    const inactiveDays = getLeaderboardInactiveDays();
    const [allTotals, recent] = await Promise.all([
      getAllTimeTotals(),
      inactiveDays ? getRecentlyClockedInUserIds(inactiveDays) : Promise.resolve(undefined),
    ]);
    totals = allTotals;
    keep = recent;
  }

  return Object.entries(totals)
    .filter(([id]) => !keep || keep.has(id))
    .sort((a, b) => b[1] - a[1])
    .map(([id, duration]) => ({ id, name: names[id], duration }));
}

/** Ids of the top three of the all-time leaderboard (so without users hidden as inactive), worked out once per request. */
export const getTopUserIds = cache(async (): Promise<string[]> => {
  return (await getAllTimeLeaderboard()).slice(0, 3).map(entry => entry.id);
});

/** The all-time leaderboard, worked out once per request however many callers (page, layout) ask. */
export const getAllTimeLeaderboard = cache(() => getLeaderboard());
