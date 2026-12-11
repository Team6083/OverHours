import "server-only";
import * as z from "zod";

import { auth, Role } from "@/auth";
import { StatRange } from "@/generated/prisma";
import prisma from "../prisma";

export type StatRangeDTO = {
  id: string;
  name: string;
  startDate: Date;
  endDate: Date;
  status: "ACTIVE" | "ARCHIVED";
  /** The team whose members the range's leaderboard is limited to; undefined for everyone. */
  teamId?: string;
  /** Name of `teamId`, only filled for admins (the admin pages). */
  teamName?: string;
  createdAt: Date;
  updatedAt: Date;
}

export function prismaStatRangeToDTO(statRange: StatRange): StatRangeDTO {
  let status: StatRangeDTO["status"];
  if (statRange.status === "Active") {
    status = "ACTIVE";
  } else if (statRange.status === "Archived") {
    status = "ARCHIVED";
  } else {
    throw new Error("Unknown StatRange status");
  }

  return {
    id: statRange.id,
    name: statRange.name,
    startDate: new Date(statRange.startDate),
    endDate: new Date(statRange.endDate),
    status,
    teamId: statRange.teamId ?? undefined,
    createdAt: new Date(statRange.createdAt),
    updatedAt: new Date(statRange.updatedAt),
  };
}

export async function getStatRangeDTO(id: string): Promise<StatRangeDTO | null> {
  const session = await auth();

  if (!session || session.user.role !== Role.ADMIN) {
    return null;
  }

  const statRange = await prisma.statRange.findUnique({
    where: { id },
  });

  if (!statRange) {
    return null;
  }

  return (await withTeamNames([prismaStatRangeToDTO(statRange)]))[0];
}

async function withTeamNames(dtos: StatRangeDTO[]): Promise<StatRangeDTO[]> {
  const teamIds = [...new Set(dtos.flatMap(dto => dto.teamId ?? []))];
  if (teamIds.length === 0) return dtos;

  const teams = await prisma.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } });
  const names = new Map(teams.map(team => [team.id, team.name]));
  return dtos.map(dto => ({ ...dto, teamName: dto.teamId ? names.get(dto.teamId) : undefined }));
}

export async function getAllStatRangeDTOs(): Promise<StatRangeDTO[]> {
  const session = await auth();

  if (!session || session.user.role !== Role.ADMIN) {
    return [];
  }

  const statRanges = await prisma.statRange.findMany({
    orderBy: { startDate: "desc" },
  });

  return withTeamNames(statRanges.map(prismaStatRangeToDTO));
}

export async function getActiveStatRangeDTOs(): Promise<StatRangeDTO[]> {
  const session = await auth();

  if (!session) {
    return [];
  }

  const statRanges = await prisma.statRange.findMany({
    where: { status: "Active" },
    orderBy: { startDate: "desc" },
  });

  return statRanges.map(prismaStatRangeToDTO);
}

/** For the stat range picker, which is optional: a failed query hides the picker instead of breaking the page. */
export function getActiveStatRangesForPicker(): Promise<StatRangeDTO[]> {
  return getActiveStatRangeDTOs().catch((error) => {
    console.error("Failed to load stat ranges", error);
    return [];
  });
}

async function assertTeamExists(teamId?: string | null) {
  if (teamId && !(await prisma.team.findUnique({ where: { id: teamId }, select: { id: true } }))) {
    // A ZodError so the form shows it under the Team field instead of the error page.
    throw new z.ZodError([{ code: "custom", path: ["teamId"], message: "Team not found", input: teamId }]);
  }
}

export async function createStatRange(data: {
  name: string;
  startDate: Date;
  endDate: Date;
  status: StatRangeDTO["status"];
  teamId?: string | null;
}): Promise<StatRangeDTO> {
  const session = await auth();

  if (!session) {
    throw new Error("Unauthorized");
  }

  if (session.user.role !== Role.ADMIN) {
    throw new Error("Forbidden");
  }

  await assertTeamExists(data.teamId);

  const statRange = await prisma.statRange.create({
    data: {
      name: data.name,
      startDate: data.startDate,
      endDate: data.endDate,
      status: data.status === "ACTIVE" ? "Active" : "Archived",
      teamId: data.teamId || null,
    },
  });

  return prismaStatRangeToDTO(statRange);
}

export async function updateStatRange(id: string, data: {
  name: string;
  startDate: Date;
  endDate: Date;
  status: StatRangeDTO["status"];
  teamId?: string | null;
}): Promise<StatRangeDTO> {
  const session = await auth();

  if (!session) {
    throw new Error("Unauthorized");
  }

  if (session.user.role !== Role.ADMIN) {
    throw new Error("Forbidden");
  }

  await assertTeamExists(data.teamId);

  const statRange = await prisma.statRange.update({
    where: { id },
    data: {
      name: data.name,
      startDate: data.startDate,
      endDate: data.endDate,
      status: data.status === "ACTIVE" ? "Active" : "Archived",
      teamId: data.teamId || null,
    },
  });

  return prismaStatRangeToDTO(statRange);
}

export async function deleteStatRanges(ids: string[]) {
  const session = await auth();

  if (!session) {
    throw new Error("Unauthorized");
  }

  if (session.user.role !== Role.ADMIN) {
    throw new Error("Forbidden");
  }

  const payload = await prisma.statRange.deleteMany({
    where: { id: { in: ids } },
  });

  return payload;
}
