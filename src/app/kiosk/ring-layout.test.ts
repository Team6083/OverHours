import { describe, expect, it } from "vitest";

import { angleBetween, BOX, circleAngles, HOLE, pattern, stopAngle } from "./ring-layout";

describe("pattern", () => {
  it.each([1, 2, 6, 12, 24, 40, 64, 65, 90])("gives %i people a place around the middle without overlaps", count => {
    const { people, dots } = pattern(count);
    expect(people).toHaveLength(count);
    const all = [...people, ...dots];
    all.forEach((s, i) => {
      const distance = Math.hypot(s.x, s.y);
      expect(distance - s.size / 2).toBeGreaterThanOrEqual(HOLE);
      expect(distance + s.size / 2).toBeLessThanOrEqual(BOX / 2);
      all.slice(i + 1).forEach(o => expect(Math.hypot(s.x - o.x, s.y - o.y)).toBeGreaterThan((s.size + o.size) / 2));
    });
  });

  it("keeps everyone in place when someone joins", () => {
    expect(pattern(13).people.slice(0, 12)).toEqual(pattern(12).people);
  });
});

describe("circleAngles", () => {
  it("spaces everyone evenly", () => {
    const angles = circleAngles(pattern(9).people).sort((a, b) => a - b);
    angles.slice(1).forEach((a, i) => expect(a - angles[i]).toBeCloseTo(2 * Math.PI / 9));
  });
});

describe("stopAngle", () => {
  it.each([[-1.57, 2], [40, -3], [0, 0], [-90, 1.2]])("from %f lands on %f after full turns", (from, target) => {
    const stop = stopAngle(from, target, 7);
    expect(angleBetween(stop, target)).toBeCloseTo(0);
    expect(stop - from).toBeGreaterThanOrEqual(14 * Math.PI - 0.001);
    expect(stop - from).toBeLessThan(16 * Math.PI);
  });
});
