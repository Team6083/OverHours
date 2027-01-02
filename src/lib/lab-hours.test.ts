import { expect, it } from "vitest";

import { covers, firstDate, listPlans, overlaps, resolveDay, seriesSchema } from "./lab-hours";

const date = "2027-01-04";
const rule = { id: "a", start: date, end: null, weekdays: [0, 2], layer: "regular" as const,
  status: "OPEN" as const, opens: "09:00", closes: "17:00", note: "Practice" };
const period = { ...rule, id: "b", layer: "period" as const, end: "2027-01-10" };
const single = { ...rule, id: "c", layer: "single" as const, end: date, status: "CLOSED" as const };

it("resolves one day independent of query order without leaking lower layers", () => {
  const rules = [period, single, rule];
  expect(resolveDay(rules, date)).toEqual({ id: "c", date, layer: "single", fallback: "period", status: "CLOSED",
    opens: null, closes: null, note: "Practice" });
  expect(resolveDay(rules, "2027-01-06")?.layer).toBe("period");
  expect(resolveDay(rules, "2027-01-11")?.layer).toBe("regular");
  expect(resolveDay(rules, "2027-01-05")).toBeNull();
});

it("keeps the configured boundaries even when neither endpoint is scheduled", () => {
  const start = "2027-01-05";
  expect(listPlans([{ ...rule, start, end: "2027-01-15" }], date)[0]).toMatchObject({
    start, end: "2027-01-15", date: "2027-01-06", count: 3, weekdays: [0, 2],
  });
  expect(listPlans([rule], start)[0]).toMatchObject({ start, end: null, count: null });
  expect(listPlans([single], start)).toEqual([]);
});

it("checks actual shared dates for bounded and unbounded rules", () => {
  expect(overlaps(rule, period)).toBe(false);
  expect(overlaps(rule, { ...rule, weekdays: [1] })).toBe(false);
  expect(overlaps(rule, { ...rule, start: "2045-04-01" })).toBe(true);
  expect(overlaps({ ...rule, end: "2027-01-05" }, { ...rule, start: "2027-01-05" })).toBe(false);
  expect(overlaps({ ...rule, end: "2027-01-06" }, { ...rule, start: "2027-01-06" })).toBe(true);
  expect(covers(rule, firstDate(rule, "2045-01-01")!)).toBe(true);
});

it.each([{ end: "2027-01-03" }, { weekdays: [] }, { weekdays: ["6"], end: date },
  { opens: "16:00" }, { status: "CLOSED", opens: "09:00", closes: "10:00" }, { start: "2027-02-30" }])(
  "rejects invalid schedules %j", input => {
    expect(seriesSchema.safeParse({ start: date, end: "", status: "OPEN", weekdays: ["0"], ...input }).success).toBe(false);
  });

it.each(["CLOSED", "ON_REQUEST"] as const)("hides retained times for %s in the schedule list", status => {
  const saved = { ...single, status };
  expect(listPlans([saved], date)[0]).toMatchObject({ opens: null, closes: null });
  expect(saved.opens).toBe("09:00");
});
