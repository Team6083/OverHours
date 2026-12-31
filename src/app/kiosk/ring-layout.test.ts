import { describe, expect, it } from "vitest";

import { angleBetween, BOX, circleAngles, HOLE, innerCircle, keepOrder, seats, stopAngle, SWELL } from "./ring-layout";

describe("seats", () => {
  it.each([[0, 5], [1, 0], [16, 54], [17, 30], [20, 40], [36, 60], [37, 20], [35, 9], [60, 80], [100, 100]])("has room for %i large and %i small, around the middle without overlaps", (present, absent) => {
    const { large, small } = seats(present, absent);
    expect(large).toHaveLength(present);
    expect(small).toHaveLength(absent);
    const all = [...large, ...small].map(s => ({ ...s, size: s.size * (1 + SWELL) }));
    all.forEach((s, i) => {
      const distance = Math.hypot(s.x, s.y);
      expect(distance - s.size / 2).toBeGreaterThanOrEqual(HOLE);
      expect(distance + s.size / 2).toBeLessThanOrEqual(BOX / 2);
      all.slice(i + 1).forEach(o => expect(Math.hypot(s.x - o.x, s.y - o.y)).toBeGreaterThanOrEqual((s.size + o.size) / 2));
    });
    if (present && absent) expect(Math.min(...large.map(s => s.size))).toBeGreaterThan(Math.max(...small.map(s => s.size)));
  });

  it("gives the same places every time", () => expect(seats(14, 26)).toEqual(seats(14, 26)));

  it("leaves everyone large where they are when one more comes in", () =>
    expect(seats(17, 24).large.slice(0, 16)).toEqual(seats(16, 24).large));
});

describe("innerCircle", () => {
  const person = (id: number, present = false) => ({ id: String(id), inTime: present ? new Date(1) : null, outTime: new Date(id) });

  it("fills up with those who left last", () => {
    const people = Array.from({ length: 30 }, (_, i) => person(i, i < 2));
    expect([...innerCircle(people)].map(Number).sort((a, b) => a - b)).toEqual([0, 1, ...Array.from({ length: 14 }, (_, i) => 16 + i)]);
  });

  it("keeps everyone who is in, and a few who just left", () => {
    const inner = innerCircle(Array.from({ length: 40 }, (_, i) => person(i, i < 25)));
    expect(inner.size).toBe(29);
    for (let i = 0; i < 25; i++) expect(inner).toContain(String(i));
  });
});

describe("keepOrder", () => {
  it.each([
    [["a", "b", "c"], ["d", "a", "b", "c"], ["a", "b", "c", "d"]],
    [["a", "b", "c"], ["a", "c", "d"], ["a", "d", "c"]],
    [["a", "b", "c", "d"], ["b", "c", "d"], ["d", "b", "c"]],
    [["a", "b", "c", "d"], ["b"], ["b"]],
    [["a", "b"], [], []],
  ])("turns %j with %j into %j", (before, ids, after) => expect(keepOrder(before, ids).toSorted()).toEqual(after.toSorted()));

  it("moves only who has to", () => {
    expect(keepOrder(["a", "b", "c"], ["d", "a", "c"])).toEqual(["a", "d", "c"]);
    expect(keepOrder(["a", "b", "c", "d"], ["b", "c", "d"])).toEqual(["d", "b", "c"]);
  });
});

describe("circleAngles", () => {
  it("spaces everyone evenly", () => {
    const angles = circleAngles(seats(9, 0).large).sort((a, b) => a - b);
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
