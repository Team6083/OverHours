"use server";

import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import { editSchema, seriesSchema, sessionId } from "@/lib/lab-hours";
import prisma from "@/lib/prisma";

async function retryWriteConflict(write: () => Promise<boolean>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "P2034") || attempt >= 3) throw error;
    }
  }
}

export async function saveHours(id: string | null, form: FormData): Promise<string> {
  const session = await auth();
  if (session?.user.role !== Role.ADMIN) throw new Error("Forbidden");

  const fields = Object.fromEntries(form);
  let date: string;
  try {
    if (id === null) {
      const result = seriesSchema.safeParse({ ...fields, weekdays: form.getAll("weekdays") });
      if (!result.success) return "invalid";
      const seriesId = crypto.randomUUID();
      const created = await retryWriteConflict(() => prisma.$transaction(async tx => {
        const existing = await tx.labSession.findFirst({
          where: { date: { in: result.data.map(row => row.date) } },
          select: { date: true },
        });
        if (existing) return false;
        await tx.labSession.createMany({ data: result.data.map(row => ({ ...row, seriesId })) });
        return true;
      }));
      if (!created) return "conflict";
      date = result.data[0].date;
    } else {
      const result = editSchema.safeParse(fields);
      if (!sessionId.safeParse(id).success || !result.success) return "invalid";
      await prisma.labSession.update({ where: { id }, data: result.data });
      date = result.data.date;
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") return "conflict";
    console.error("Failed to save lab hours", error);
    return "failed";
  }
  revalidatePath("/lab-hours");
  return date;
}
