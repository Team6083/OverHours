import { createHash } from "node:crypto";

import type { CalendarDay } from "./data/lab-schedules";
import { planKey } from "./lab-hours";

// Keep report details private and ignore unrelated assignments on this document.
export function reportKey(row: CalendarDay) {
  return createHash("sha256").update(JSON.stringify([
    planKey(row), row.reports, row.remindOpen, row.remindClose,
  ])).digest("hex");
}
