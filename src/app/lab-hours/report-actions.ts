"use server";

import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import { calendarDateInZone } from "@/lib/attendance";
import { closingSnapshot } from "@/lib/closing-checklist";
import { getTimeZone } from "@/lib/config";
import { getChecklist } from "@/lib/data/closing-checklist";
import { lockSchedules, readCalendar } from "@/lib/data/lab-schedules";
import { canReportOpening } from "@/lib/lab-duties";
import { canUndoReport, labStatus, type ReportInput, reportSchema } from "@/lib/lab-status";
import prisma from "@/lib/prisma";
import { reportKey } from "@/lib/report-key";

export async function reportLab(input: ReportInput) {
  const session = await auth();
  if (!session?.user.id) throw new Error("Unauthorized");
  const actorId = session.user.id;
  const admin = session.user.role === Role.ADMIN;
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return "invalid";
  const { date, revision, action } = parsed.data;
  try {
    const result = await prisma.$transaction(async tx => {
      await lockSchedules(tx);
      const { rows: [row] } = await readCalendar([date], undefined, tx);
      const at = new Date();
      const zone = getTimeZone();
      const today = calendarDateInZone(at, zone);
      if (!row || reportKey(row) !== revision) return "changed";
      const { next, opened, closed } = labStatus(row, at, zone);
      if (action.kind === "reminders") {
        if (date !== today) return "changed";
        if (!admin) return "forbidden";
        const day = row;
        if (day.status !== "OPEN" || day.opens || (action.start && action.end && action.start >= action.end)) return "invalid";
        const data = { remindOpen: action.start, remindClose: action.end };
        if (row.stored) await tx.labSession.update({ where: { date }, data });
        else if (action.start || action.end) await tx.labSession.create({ data: { date, ...data } });
      } else {
        if (action.kind === "undo") {
          const last = closed ?? opened;
          if (!last || !canUndoReport(row.date, opened, closed, at, zone)) return "changed";
          if (!admin && last.actorId !== actorId) return "forbidden";
        } else if (action.kind !== next) return "changed";
        if (action.kind === "open" && !canReportOpening(row.opener, actorId, admin)) return "forbidden";
        const checklist = action.kind === "close" ? closingSnapshot(await getChecklist(tx), action) : null;
        if (typeof checklist === "string") return checklist;
        const report = { checklist, kind: action.kind, actorId, at, reason: action.kind === "undo" ? action.reason : null };
        if (row.stored) await tx.labSession.update({ where: { date }, data: { reports: { set: [...row.reports, report] } } });
        else await tx.labSession.create({ data: { date, reports: [report] } });
      }
      return "saved";
    });
    revalidatePath("/");
    revalidatePath("/lab-hours");
    return result;
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "P2034" || error.code === "P2002")) {
      revalidatePath("/");
      revalidatePath("/lab-hours");
      return "changed";
    }
    throw error;
  }
}
