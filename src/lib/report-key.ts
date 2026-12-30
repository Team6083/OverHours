import { createHash } from "node:crypto";

import type { LabSession } from "@/generated/prisma";
import { planKey, resolveDay } from "./lab-hours";

// Keep report details private and ignore unrelated assignments on this document.
export function reportKey(row: LabSession) {
  return createHash("sha256").update(JSON.stringify([
    planKey(resolveDay(row)), row.reports, row.remindOpen, row.remindClose,
  ])).digest("hex");
}
