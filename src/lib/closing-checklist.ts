import { z } from "zod";

export const maxItems = 20;
export const maxLabel = 60;
export const states = ["unchecked", "done", "na"] as const;
export type CheckState = typeof states[number];

export const templateSchema = z.object({
  version: z.int().nonnegative(),
  labels: z.array(z.string().trim().min(1).max(maxLabel).regex(/^[^\r\n]+$/)).min(1).max(maxItems)
    .refine(labels => new Set(labels).size === labels.length),
  block: z.boolean(),
});
export type ChecklistTemplate = z.infer<typeof templateSchema>;

export const closeSchema = z.object({
  kind: z.literal("close"),
  checked: z.literal(true),
  version: z.int().nonnegative(),
  states: z.array(z.enum(states)).min(1).max(maxItems),
  confirmed: z.boolean(),
});

export function closingSnapshot(template: ChecklistTemplate, action: z.infer<typeof closeSchema>) {
  const { labels, block, version } = template;
  if (version !== action.version || labels.length !== action.states.length) return "checklistChanged";
  if (action.states.includes("unchecked") && (block || !action.confirmed)) return "incomplete";
  return { labels, block, states: action.states };
}
