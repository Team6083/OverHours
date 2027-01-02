import { describe, expect, it } from "vitest";

import { angleBetween, arrange, BOX, circleAngles, HOLE, iconStrokes, mixStrokes, pickWinner, pushedOut, QR_SIZE, seats, stopAngle, SWELL, WIDE_HOLE } from "./ring-layout";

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

describe("arrange", () => {
  const person = (id: number, present = false, outTime = id) => ({ id: String(id), inTime: present ? new Date(1) : null, outTime: new Date(outTime) });
  const crowd = (present: number, all = 35) => Array.from({ length: all }, (_, i) => person(i, i < present));
  const moved = (a: ReturnType<typeof arrange>, b: ReturnType<typeof arrange>) =>
    [...b].filter(([id, seat]) => a.has(id) && Math.hypot(seat.x - a.get(id)!.x, seat.y - a.get(id)!.y) > 0).map(([id]) => id);
  const large = (seating: ReturnType<typeof arrange>) => [...seating].filter(([, seat]) => seat.large).map(([id]) => Number(id));

  it("fills up with those who left last", () =>
    expect(large(arrange(crowd(2, 30))).sort((a, b) => a - b)).toEqual([0, 1, ...Array.from({ length: 14 }, (_, i) => 16 + i)]));

  it("moves nobody when one clocks out", () => {
    const before = arrange(crowd(14));
    expect(moved(before, arrange(crowd(14).map(p => (p.id === "3" ? person(3, false, 99) : p)), before))).toEqual([]);
  });

  it("swaps with the closest one who left when one clocks in", () => {
    const before = arrange(crowd(14));
    const small = [...before].filter(([, seat]) => !seat.large).map(([id]) => id);
    for (const id of small) {
      const after = arrange(crowd(14).map(p => (p.id === id ? person(Number(id), true) : p)), before);
      expect(after.get(id)!.large).toBe(true);
      const others = moved(before, after).filter(other => other !== id);
      expect(others).toHaveLength(1);
      const from = before.get(id)!, way = (other: string) => Math.hypot(before.get(other)!.x - from.x, before.get(other)!.y - from.y);
      for (const other of large(before).filter(n => n >= 14)) expect(way(others[0])).toBeLessThanOrEqual(way(String(other)));
    }
  });

  it("gives everyone who is in a large place, however many", () => {
    let seating = arrange(crowd(0));
    for (let n = 1; n <= 35; n++) {
      seating = arrange(crowd(n), seating);
      expect(seating.size).toBe(35);
      expect(new Set([...seating.values()].map(seat => `${seat.x} ${seat.y}`)).size).toBe(35);
      for (let i = 0; i < n; i++) expect(seating.get(String(i))!.large).toBe(true);
    }
  });

  it("keeps up with people joining and leaving the list", () => {
    let seating = arrange(crowd(0, 3));
    expect(large(seating)).toHaveLength(3);
    seating = arrange(crowd(1, 30), seating);
    expect(large(seating)).toHaveLength(16);
    expect(arrange([], seating).size).toBe(0);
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

describe("iconStrokes", () => {
  it("can turn any icon into any other", () => {
    const icons = (["nfc", "in", "out", "alert", "timer", "qr", "two", "pad"] as const).map(shape => iconStrokes(shape, 0, 42, 189));
    for (const from of icons) for (const to of icons) {
      expect(mixStrokes(from, to, 0)).toEqual(from);
      const half = mixStrokes(from, to, 0.5).flat(2);
      expect(half).toHaveLength(to.flat(2).length);
      expect(half.every(Number.isFinite)).toBe(true);
    }
  });
});

describe("pushedOut", () => {
  it.each([[WIDE_HOLE.qr, QR_SIZE], [WIDE_HOLE.two, 215], [WIDE_HOLE.pad, 215]])("leaves room up to %i and keeps everyone apart and inside", (hole, clear) => {
    const { large, small } = seats(20, 15);
    const spots = [...large, ...small].map(spot => pushedOut(spot, hole));
    spots.forEach((a, i) => {
      const out = Math.hypot(a.x, a.y);
      expect(out - a.size / 2).toBeGreaterThan(clear);
      expect(out + a.size / 2).toBeLessThan(BOX / 2);
      for (const b of spots.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan((a.size + b.size) / 2);
    });
  });
});

describe("pickWinner", () => {
  const people = ["a", "b", "c"].map(id => ({ id }));
  it("picks the chosen person when they are in the draw", () => {
    for (let i = 0; i < 20; i++) expect(pickWinner(people, { id: "b", at: 1000 }, 61_000)).toBe(1);
  });
  it.each([["nobody is chosen", null], ["the chosen person is not in the draw", { id: "z", at: 1000 }], ["they were chosen over a minute ago", { id: "b", at: 999 }]])("picks anyone when %s", (_, chosen) => {
    const picked = new Set(Array.from({ length: 200 }, () => pickWinner(people, chosen, 61_000)));
    expect([...picked].sort()).toEqual([0, 1, 2]);
  });
});
