import "server-only";

import type { Prisma } from "@/generated/prisma";

/** Hands the users' lab duties to `userId`, or leaves them vacant when it is null. Call it before deleting the users. */
export async function reassignLabDuties(tx: Prisma.TransactionClient, fromIds: string[], userId: string | null) {
  const where = { is: { userId: { in: fromIds } } };
  const data = { upsert: { set: null, update: { userId } } };
  await tx.labSession.updateMany({ where: { opener: where }, data: { opener: data } });
  await tx.labSession.updateMany({ where: { closer: where }, data: { closer: data } });
}
