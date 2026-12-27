import "server-only";

import { getTranslations } from "next-intl/server";

import type { ChecklistTemplate } from "../closing-checklist";
import prisma from "../prisma";

export const checklistId = "closing";

export async function getChecklist(db: Pick<typeof prisma, "labChecklist"> = prisma): Promise<ChecklistTemplate> {
  const row = await db.labChecklist.findUnique({ where: { id: checklistId } });
  if (row) return { labels: row.labels, block: row.block, version: row.version };
  const t = await getTranslations("ClosingChecklist");
  return { labels: ["windows", "doors", "lights", "batteryChargerSwitch", "fans"].map(key => t(key)), block: false, version: 0 };
}
