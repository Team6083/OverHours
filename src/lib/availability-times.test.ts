import { describe, expect, it } from "vitest";

import { availabilityTime, coverage } from "./availability-times";

describe("availability times", () => {
  it("accepts missing endpoints without assuming a full day", () => {
    for (const value of [{}, { arrival: "00:00" }, { departure: "23:59" }]) {
      expect(availabilityTime.safeParse(value).success).toBe(true);
    }
  });

  it.each([["08:00", "08:00"], ["20:00", "09:00"], ["9:00", "10:00"], ["12:60", "13:00"], ["12:00", "24:00"]])(
    "rejects %s to %s", (arrival, departure) => {
      expect(availabilityTime.safeParse({ arrival, departure }).success).toBe(false);
    });

  it("counts overlaps without double counting a handover, or inventing times for legacy answers", () => {
    expect(coverage([
      { arrival: "09:00", departure: "12:00", confirmed: true },
      { arrival: "11:00", departure: "13:00", confirmed: false },
      { arrival: "12:00", departure: "13:00", confirmed: true },
      { arrival: "14:00", confirmed: true },
      { confirmed: false },
    ])).toEqual({
      intervals: [
        { start: "09:00", end: "11:00", confirmed: 1, available: 0 },
        { start: "11:00", end: "12:00", confirmed: 1, available: 1 },
        { start: "12:00", end: "13:00", confirmed: 1, available: 1 },
      ],
      unknown: { confirmed: 1, available: 1 },
    });
  });
});
