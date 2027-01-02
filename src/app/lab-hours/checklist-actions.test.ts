import { beforeEach, expect, it, vi } from "vitest";

import { type ChecklistTemplate, closingSnapshot } from "@/lib/closing-checklist";
import { saveChecklist } from "./checklist-actions";

const db = vi.hoisted(() => ({ role: "admin", labChecklist: { create: vi.fn(), updateMany: vi.fn() } }));
vi.mock("@/auth", () => ({
  auth: () => ({ user: { id: "viewer", role: db.role } }), Role: { ADMIN: "admin" },
}));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const template: ChecklistTemplate = { labels: ["Power", "Doors"], block: false, version: 0 };
beforeEach(() => {
  vi.resetAllMocks();
  db.role = "admin";
});

it("only allows admins to change the checklist", async () => {
  db.role = "user";
  await expect(saveChecklist(template)).rejects.toThrow("Forbidden");
  expect(db.labChecklist.create).not.toHaveBeenCalled();
});

it("validates custom labels and stores the admin's policy", async () => {
  for (const labels of [[], ["   "], ["A", " A "], ["A\nB"], ["x".repeat(61)], Array.from({ length: 21 }, (_, i) => String(i))]) {
    expect(await saveChecklist({ ...template, labels })).toBe("invalid");
  }
  expect(db.labChecklist.create).not.toHaveBeenCalled();
  expect(await saveChecklist({ ...template, labels: [" Lights "] })).toBe("saved");
  expect(db.labChecklist.create).toHaveBeenCalledWith({ data: { id: "closing", labels: ["Lights"], version: 1, block: false } });
  db.labChecklist.updateMany.mockResolvedValue({ count: 1 });
  expect(await saveChecklist({ ...template, block: true, version: 1 })).toBe("saved");
  expect(db.labChecklist.updateMany).toHaveBeenCalledWith({
    where: { id: "closing", version: 1 }, data: { labels: template.labels, block: true, version: { increment: 1 } },
  });
});

it("rejects a concurrent first save or stale edit", async () => {
  db.labChecklist.create.mockRejectedValue(Object.assign(new Error(), { code: "P2002" }));
  expect(await saveChecklist(template)).toBe("changed");
  db.labChecklist.updateMany.mockResolvedValue({ count: 0 });
  expect(await saveChecklist({ ...template, version: 1 })).toBe("changed");
});

it("enforces strict mode on the server even with a warning confirmation", () => {
  const strict = { ...template, block: true };
  expect(closingSnapshot(strict, {
    kind: "close", checked: true, version: 0, confirmed: true, states: ["done", "unchecked"],
  })).toBe("incomplete");
  expect(closingSnapshot(strict, {
    kind: "close", checked: true, version: 0, confirmed: false, states: ["done", "na"],
  })).toEqual({ labels: template.labels, block: true, states: ["done", "na"] });
});
