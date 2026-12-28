"use server";

import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import type { LabSession, Prisma } from "@/generated/prisma";
import { editSchema, layerSchema, resolveDay, seriesSchema, sessionId } from "@/lib/lab-hours";
import prisma from "@/lib/prisma";

async function retryWriteConflict<T>(write: () => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "P2034") || attempt >= 3) throw error;
    }
  }
}

async function createPlan(form: FormData) {
  const layer = layerSchema.safeParse(form.get("layer") ?? "regular");
  const result = seriesSchema.safeParse({ ...Object.fromEntries(form), weekdays: form.getAll("weekdays") });
  if (!layer.success || !result.success) return "invalid";
  const kind = layer.data;
  const dates = result.data.map(row => row.date);
  if (kind === "single" && dates.length !== 1) return "invalid";
  const { status, opens, closes, note } = result.data[0];
  const plan = { status, opens, closes, note, seriesId: crypto.randomUUID() };

  return prisma.$transaction(async tx => {
    const rows = await tx.labSession.findMany({ where: { date: { in: dates } } });
    if (rows.some(row => kind === "single" || row[kind])) return "conflict";

    // Keep the same ID and all other layers, including any single-day overrides.
    const data = kind === "regular" ? { regular: plan } : kind === "period" ? { period: plan } : plan;
    if (rows.length) {
      await tx.labSession.updateMany({ where: { id: { in: rows.map(row => row.id) } }, data });
    }
    const existing = new Set(rows.map(row => row.date));
    const missing = dates.filter(date => !existing.has(date));
    if (missing.length) await tx.labSession.createMany({ data: missing.map(date => ({ date, ...data })) });
    return dates[0];
  });
}

/** Edits or removes a repeated schedule from this day on. Other layers and day overrides stay. */
async function changeSeries(tx: Prisma.TransactionClient, row: LabSession, form: FormData) {
  const { layer } = resolveDay(row);
  if (layer === "single" || form.get("following") !== layer) return "conflict";
  const seriesId = row[layer]?.seriesId;
  if (!seriesId) return "conflict";
  const rows = await tx.labSession.findMany({ where: { date: { gte: row.date }, [layer]: { is: { seriesId } } } });
  const where = { id: { in: rows.map(item => item.id) } };

  if (form.has("remove")) {
    // A day without any plan left cannot be shown, so its session goes too.
    const other = layer === "regular" ? "period" : "regular";
    if (rows.some(item => item.reports?.length && !item.status && !item[other])) return "conflict";
    const empty = rows.filter(item => !item.status && !item[other]).map(item => item.id);
    await tx.labSession.updateMany({ where, data: { [layer]: null } });
    await tx.labSession.deleteMany({ where: { id: { in: empty } } });
    return row.date;
  }

  const result = editSchema.safeParse({ ...Object.fromEntries(form), date: row.date });
  if (!result.success) return "invalid";
  const { status, opens, closes, note } = result.data;
  await tx.labSession.updateMany({ where, data: { [layer]: { status, opens, closes, note, seriesId } } });
  return row.date;
}

async function changeDay(id: string, form: FormData) {
  if (!sessionId.safeParse(id).success) return "invalid";
  const rawRevision = form.get("revision");
  if (typeof rawRevision !== "string" || !/^\d+$/.test(rawRevision)) return "invalid";
  const expectedRevision = Number(rawRevision);
  if (!Number.isSafeInteger(expectedRevision)) return "invalid";
  return prisma.$transaction(async tx => {
    const row = await tx.labSession.findUnique({ where: { id } });
    if (!row || row.updatedAt.getTime() !== expectedRevision) return "conflict";
    if (form.has("following")) return changeSeries(tx, row, form);
    const { layer, fallback } = resolveDay(row);
    if (form.has("restore")) {
      if (!fallback || form.get("restore") !== layer) return "conflict";
      const data = layer === "single"
        ? { status: null, opens: null, closes: null, note: "", seriesId: null }
        : { period: null };
      await tx.labSession.update({ where: { id }, data });
      return row.date;
    }

    const result = editSchema.safeParse(Object.fromEntries(form));
    if (!result.success) return "invalid";
    const moved = row.date !== result.data.date;
    if (moved && row.reports?.length) return "conflict";
    await tx.labSession.update({
      where: { id },
      data: { ...result.data, ...(moved && { regular: null, period: null, remindOpen: null, remindClose: null }) },
    });
    // When moving an exception, leave the underlying plan on its original date.
    if (moved && fallback) {
      await tx.labSession.create({
        data: { date: row.date, regular: row.regular, period: layer === "single" ? row.period : null },
      });
    }
    return result.data.date;
  });
}

export async function saveHours(id: string | null, form: FormData): Promise<string> {
  const session = await auth();
  if (session?.user.role !== Role.ADMIN) throw new Error("Forbidden");

  try {
    const saved = await retryWriteConflict(() => id === null ? createPlan(form) : changeDay(id, form));
    if (saved !== "conflict" && saved !== "invalid") {
      revalidatePath("/lab-hours");
      revalidatePath("/admin/lab-hours");
    }
    return saved;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") return "conflict";
    console.error("Failed to save lab hours", error);
    return "failed";
  }
}
