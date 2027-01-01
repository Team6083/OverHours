import { z } from "zod";

import { isCalendarDate } from "./attendance";
import { objectIdSchema } from "./objectid";
import { getTeamDescendants, type TeamLike } from "./team-tree";

export const dutyKeys = ["opener", "closer"] as const;
export const policies = ["ADMIN", "ALL", "TEAM", "NOT_REQUIRED"] as const;

const duty = z.object({
  anyoneCanOpen: z.boolean().nullish(),
  policy: z.enum(policies),
  teamId: objectIdSchema.nullable(),
  userId: objectIdSchema.nullable(),
}).refine(value => (value.policy === "TEAM") === (value.teamId !== null))
  .refine(value => value.policy !== "NOT_REQUIRED" || value.userId === null);

export type Duty = z.infer<typeof duty>;
export type DutyKey = typeof dutyKeys[number];
export type Named = { id: string; name: string };
export type DutyView = Duty & { name: string | null; eligible: boolean; teamName: string | null };
export type Duties = Record<DutyKey, DutyView>;
export type DutyContext = { viewer: string; admin: boolean; today: string; members: Named[]; teams: Named[] };
export const vacant: Duty = { policy: "ADMIN", teamId: null, userId: null };

export const changeSchema = z.object({
  id: objectIdSchema,
  date: z.string().refine(isCalendarDate),
  key: z.enum(dutyKeys),
  expected: duty,
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("claim") }),
    z.object({ type: z.literal("release") }),
    z.object({ type: z.literal("manage"), next: duty }),
  ]),
});
export type DutyChange = z.infer<typeof changeSchema>;

export function allowsMemberOpening(opener: Pick<Duty, "policy" | "anyoneCanOpen"> | null) {
  return opener?.anyoneCanOpen ?? (opener?.policy === "NOT_REQUIRED");
}

export function canReportOpening(opener: Duty | null, viewer: string, admin: boolean) {
  return admin || opener?.userId === viewer || allowsMemberOpening(opener);
}

// Match the team roster, which includes members of descendant teams.
export function eligibleFor(duty: Duty, ids: string[], tree: TeamLike[]) {
  if (duty.policy === "ALL") return true;
  const team = duty.teamId;
  if (duty.policy !== "TEAM" || !team || !tree.some(t => t.id === team)) return false;
  return ids.includes(team) || getTeamDescendants(tree, team).some(t => ids.includes(t.id));
}
