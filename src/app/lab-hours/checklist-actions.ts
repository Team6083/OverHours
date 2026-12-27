"use server";

import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import { type ChecklistTemplate, templateSchema } from "@/lib/closing-checklist";
import { checklistId } from "@/lib/data/closing-checklist";
import prisma from "@/lib/prisma";

export async function saveChecklist(input: ChecklistTemplate) {
  const viewer = await auth();
  if (!viewer?.user.id || viewer.user.role !== Role.ADMIN) throw new Error("Forbidden");
  const parsed = templateSchema.safeParse(input);
  if (!parsed.success) return "invalid";
  const { version, labels, block } = parsed.data;
  let saved = false;
  try {
    if (version === 0) {
      await prisma.labChecklist.create({ data: { id: checklistId, labels, block, version: 1 } });
      saved = true;
    } else {
      const result = await prisma.labChecklist.updateMany({
        where: { id: checklistId, version }, data: { labels, block, version: { increment: 1 } },
      });
      saved = result.count === 1;
    }
  } catch (error) {
    if (!(error instanceof Error && "code" in error && (error.code === "P2002" || error.code === "P2034"))) throw error;
  }
  revalidatePath("/admin/lab-hours");
  revalidatePath("/lab-hours");
  return saved ? "saved" : "changed";
}
