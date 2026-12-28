import "server-only";

import type { Prisma } from "@/generated/prisma";

/** Hands the users' lab duties and report authorship to `userId`, or leaves duties vacant when it is null. Call it before deleting the users. */
export async function reassignLabDuties(tx: Prisma.TransactionClient, fromIds: string[], userId: string | null) {
  const where = { is: { userId: { in: fromIds } } };
  const data = { upsert: { set: null, update: { userId } } };
  await tx.labSession.updateMany({ where: { opener: where }, data: { opener: data } });
  await tx.labSession.updateMany({ where: { closer: where }, data: { closer: data } });
  const assignee = { userId: { in: fromIds } };
  const duty = { shifts: { some: assignee } };
  const shifts = { updateMany: { where: assignee, data: { userId } } };
  const duties = { updateMany: { where: duty, data: { shifts } } };
  await tx.labSession.updateMany({
    where: { roster: { is: { duties: { some: duty } } } },
    data: { roster: { upsert: { set: null, update: { duties } } } },
  });
  if (userId) {
    await tx.labSession.updateMany({
      where: { reports: { some: { actorId: { in: fromIds } } } },
      data: { reports: { updateMany: { where: { actorId: { in: fromIds } }, data: { actorId: userId } } } },
    });
  }
}
