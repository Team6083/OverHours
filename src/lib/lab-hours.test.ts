import { describe, expect, it } from "vitest";

import { listPlans } from "./lab-hours";

const none = { status: null, opens: null, closes: null, note: "", regular: null, period: null };
const plan = (seriesId: string) => ({ status: "OPEN" as const, opens: "18:00", closes: "21:00", note: "", seriesId });

describe("listPlans", () => {
  it("shows a repeated schedule once, with its weekdays and days left", () => {
    const plans = listPlans(["2027-01-04", "2027-01-06", "2027-01-11"]
      .map((date, i) => ({ ...none, id: `d${i}`, date, regular: plan("a") })));
    expect(plans).toMatchObject([{ id: "d0", layer: "regular", end: "2027-01-11", weekdays: [0, 2], count: 3 }]);
  });

  it("keeps a schedule covered by another one, and opens it on a day where it applies", () => {
    const plans = listPlans([
      { ...none, id: "d0", date: "2027-01-04", regular: plan("a"), period: plan("b") },
      { ...none, id: "d1", date: "2027-01-05", regular: plan("a"), status: "CLOSED" as const },
      { ...none, id: "d2", date: "2027-01-06", regular: plan("a") },
    ]);
    expect(plans.map(({ layer, id, count }) => [layer, id, count])).toEqual([["regular", "d2", 3], ["period", "d0", 1], ["single", "d1", 1]]);
  });

  it("splits a schedule whose later days were edited, and skips days without a plan", () => {
    const plans = listPlans([
      { ...none, id: "d0", date: "2027-01-04", regular: plan("a") },
      { ...none, id: "d1", date: "2027-01-11", regular: { ...plan("a"), closes: "22:00" } },
      { ...none, id: "d2", date: "2027-01-12" },
    ]);
    expect(plans.map(({ date, closes }) => [date, closes])).toEqual([["2027-01-04", "21:00"], ["2027-01-11", "22:00"]]);
  });

  it("leaves out hours kept on a day that is no longer open", () => {
    const [closed] = listPlans([{ ...none, id: "d0", date: "2027-01-04", status: "CLOSED" as const, opens: "18:00", closes: "21:00" }]);
    expect(closed).toMatchObject({ status: "CLOSED", opens: null, closes: null });
  });
});
