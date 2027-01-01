import { createHash } from "node:crypto";

import type { LabSession } from "@/generated/prisma";
import { planKey, type LabDay } from "./lab-hours";

export function rosterKey(row: LabDay & { roster?: LabSession["roster"] }) {
  return createHash("sha256").update(JSON.stringify([planKey(row), row.roster ?? null])).digest("hex");
}
