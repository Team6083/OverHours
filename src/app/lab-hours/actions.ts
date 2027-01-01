"use server";

import { revalidatePath } from "next/cache";

import { auth, Role } from "@/auth";
import type { LabSession, Prisma } from "@/generated/prisma";
import { getToday } from "@/lib/data/attendance-dto";
import { editSchema, layerSchema, listPlans, planKey, repeatKey, resolveDay, seriesSchema, sessionId } from "@/lib/lab-hours";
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

async function removeLayer(tx: Prisma.TransactionClient, rows: LabSession[], layer: "regular" | "period") {
  const clear: string[] = [];
  const empty: string[] = [];
  for (const item of rows) {
    const day = resolveDay(item);
    if (day.layer !== layer) {
      clear.push(item.id);
    } else if (item.reports?.length) {
      // Detach the reported session without losing its ID, duties or history.
      const { status, opens, closes, note } = day;
      await tx.labSession.update({
        where: { id: item.id },
        data: { [layer]: null, seriesId: null, status, opens, closes, note },
      });
    } else if (day.fallback) {
      clear.push(item.id);
    } else {
      empty.push(item.id);
    }
  }
  if (clear.length) await tx.labSession.updateMany({ where: { id: { in: clear } }, data: { [layer]: null } });
  if (empty.length) await tx.labSession.deleteMany({ where: { id: { in: empty } } });
}

// The list opens the stored layer directly, even if every day has an override.
async function editRepeat(tx: Prisma.TransactionClient, row: LabSession, form: FormData) {
  const layer = form.get("whole");
  if (layer !== "regular" && layer !== "period") return "invalid";
  const seriesId = row[layer]?.seriesId;
  const today = getToday();
  if (!seriesId || row.date < today) return "conflict";
  const rows = await tx.labSession.findMany({
    where: { date: { gte: today }, [layer]: { is: { seriesId } } }, orderBy: { date: "asc" },
  });
  const repeat = listPlans(rows).find(plan => plan.layer === layer && plan.id === row.id);
  if (!repeat || repeatKey(repeat) !== form.get("expected")) return "conflict";
  const original = new Set(repeat.dates);
  const affected = rows.filter(item => original.has(item.date));
  if (form.has("remove")) {
    await removeLayer(tx, affected, layer);
    return row.date;
  }

  const result = seriesSchema.safeParse({ ...Object.fromEntries(form), weekdays: form.getAll("weekdays") });
  if (!result.success || result.data[0].date < today) return "invalid";
  // Do not fill gaps left by moved days when only the description or hours change.
  const samePattern = form.get("start") === repeat.date && form.get("end") === repeat.end &&
    form.getAll("weekdays").map(Number).sort().join() === repeat.weekdays.join();
  const dates = samePattern ? repeat.dates : result.data.map(item => item.date);
  const wanted = new Set(dates);
  const added = dates.filter(date => !original.has(date));
  const existing = added.length ? await tx.labSession.findMany({ where: { date: { in: added } } }) : [];
  if (existing.some(item => item[layer])) return "conflict";
  const { status, opens, closes, note } = result.data[0];
  const data = { [layer]: { seriesId, status, opens, closes, note } };
  const keep = [...existing, ...affected.filter(item => wanted.has(item.date))];
  const occupied = new Set(existing.map(item => item.date));
  const create = added.filter(date => !occupied.has(date));
  await removeLayer(tx, affected.filter(item => !wanted.has(item.date)), layer);
  if (keep.length) await tx.labSession.updateMany({ where: { id: { in: keep.map(item => item.id) } }, data });
  if (create.length) await tx.labSession.createMany({ data: create.map(date => ({ date, ...data })) });
  return dates[0];
}

/** Edits or removes a repeated schedule from this day on. Other layers and day overrides stay. */
async function changeSeries(tx: Prisma.TransactionClient, row: LabSession, form: FormData) {
  const { layer } = resolveDay(row);
  if (row.date < getToday() || layer === "single" || form.get("following") !== layer) return "conflict";
  const seriesId = row[layer]?.seriesId;
  if (!seriesId) return "conflict";
  const rows = await tx.labSession.findMany({ where: { date: { gte: row.date }, [layer]: { is: { seriesId } } } });
  const where = { id: { in: rows.map(item => item.id) } };

  if (form.has("remove")) {
    await removeLayer(tx, rows, layer);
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
  const expected = form.get("expected");
  if (typeof expected !== "string") return "invalid";
  return prisma.$transaction(async tx => {
    const row = await tx.labSession.findUnique({ where: { id } });
    if (!row || !(row.status || row.period || row.regular)) return "conflict";
    if (form.has("whole")) return editRepeat(tx, row, form);
    const day = resolveDay(row);
    if (planKey(day) !== expected) return "conflict";
    if (form.has("following")) return changeSeries(tx, row, form);
    const { layer, fallback } = day;
    if (form.has("remove")) {
      if (row.reports?.length || layer !== "single" || fallback || row.date < getToday()) return "conflict";
      await tx.labSession.deleteMany({ where: { id } });
      return row.date;
    }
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
    }
    return saved;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") return "conflict";
    console.error("Failed to save lab hours", error);
    return "failed";
  }
}
