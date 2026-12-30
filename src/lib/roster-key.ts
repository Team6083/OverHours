import { createHash } from "node:crypto";

import type { LabSession } from "@/generated/prisma";
import { planKey, resolveDay } from "./lab-hours";

export function rosterKey(row: Parameters<typeof resolveDay>[0] & { roster?: LabSession["roster"] }) {
  return createHash("sha256").update(JSON.stringify([planKey(resolveDay(row)), row.roster ?? null])).digest("hex");
}
