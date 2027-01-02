/** Positions are in a 640-unit square around its centre. */
export type Spot = { x: number; y: number; size: number };

export const BOX = 640;
/** Kept clear in the middle for the prompt. */
export const HOLE = 138;
/** The same while QR codes or the PIN pad need more room. */
export const WIDE_HOLE = { qr: 200, two: 235, pad: 235 };

const TURN = 2 * Math.PI;
/** How much a bubble grows and shrinks around its size. The places leave room for it. */
export const SWELL = 0.08;

/** The same numbers from 0 to 1 for the same `seed` every time. */
function randoms(seed: number) {
  let state = 6083 + seed;
  const next = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  // Neighbouring seeds start out alike.
  for (let i = 0; i < 3; i++) next();
  return next;
}

const LARGEST = 72;
const SMALLEST = 17;
/** How much of the room the bubbles take at most. */
const FILL = 0.34;
const TRIES = 40;
const SHRINK = 0.95;
const SMALL_SEED = 5000;

type Seats = { large: Spot[]; small: Spot[] };
/** Finding places takes a slow tablet a while, and mostly the same numbers of people come again. */
const found = new Map<string, Seats>();

/**
 * Places scattered around the middle, `inner` large ones and `outer` small ones in between. Each goes where the most room is left
 * among a few random spots, so they keep apart without lining up. Each has its own random numbers, so that one place more or a page
 * that loads again leaves the others where they are.
 */
export function seats(inner: number, outer: number): Seats {
  const key = `${inner} ${outer}`, known = found.get(key) ?? findSeats(inner, outer);
  found.set(key, known);
  return known;
}

function findSeats(inner: number, outer: number): Seats {
  const sizes = [
    ...Array.from({ length: inner }, (_, i) => LARGEST * (0.62 + 0.38 * randoms(i)())),
    ...Array.from({ length: outer }, (_, i) => SMALLEST * (1 + 0.7 * randoms(SMALL_SEED + i)())),
  ];
  const room = BOX ** 2 - (2 * HOLE) ** 2;
  const fits = Math.sqrt(FILL * room / sizes.reduce((sum, size) => sum + size ** 2, 1));

  for (let scale = 1; ; scale *= SHRINK) {
    if (scale > fits) continue;
    const spots: Spot[] = [];
    for (const [n, full] of sizes.entries()) {
      const random = randoms(10_000 + (n < inner ? n : SMALL_SEED + n - inner));
      const size = full * scale, reach = (size / 2) * (1 + SWELL);
      const from = HOLE + reach, to = BOX / 2 - reach;
      let best: Spot | undefined, most = 0;
      for (let i = 0; i < TRIES; i++) {
        const angle = TURN * random(), radius = Math.sqrt(from ** 2 + (to ** 2 - from ** 2) * random());
        const x = radius * Math.cos(angle), y = radius * Math.sin(angle);
        let gap = BOX;
        for (const o of spots) {
          gap = Math.min(gap, Math.sqrt((o.x - x) ** 2 + (o.y - y) ** 2) - (o.size / 2) * (1 + SWELL) - reach);
          if (gap <= most) break;
        }
        if (gap > most) [best, most] = [{ x, y, size }, gap];
      }
      if (!best) break;
      spots.push(best);
    }
    if (spots.length === sizes.length) return { large: spots.slice(0, inner), small: spots.slice(inner) };
  }
}

export type Seat = Spot & { large: boolean };

/** Each of `ids` gets a spot, the one closest to where they were `before`, so few move and nobody far. */
function settle(ids: string[], spots: Spot[], before: Map<string, Spot>): [string, Spot][] {
  const pairs = ids.flatMap(id => {
    const old = before.get(id);
    return old ? spots.map(spot => ({ id, spot, way: Math.hypot(spot.x - old.x, spot.y - old.y) })) : [];
  }).sort((a, b) => a.way - b.way);
  const free = new Set(spots), placed = new Map<string, Spot>();
  for (const { id, spot } of pairs) if (!placed.has(id) && free.delete(spot)) placed.set(id, spot);
  const rest = [...free];
  return ids.map(id => [id, placed.get(id) ?? rest.shift()!]);
}

/**
 * Where everyone sits. Those who are in get a large place, and so do some of those who left last, so the circle is never empty.
 * Clocking out moves nobody: they keep their place. Clocking in swaps with the closest one who left. There stay as many large
 * places as `before` while that fits.
 */
export function arrange(people: { id: string; inTime: Date | null; outTime: Date | null }[], before = new Map<string, Seat>()): Map<string, Seat> {
  const present = people.filter(person => person.inTime).map(person => person.id);
  const left = people.filter(person => !person.inTime)
    .sort((a, b) => (b.outTime?.getTime() ?? 0) - (a.outTime?.getTime() ?? 0)).map(person => person.id);
  const had = [...before.values()].filter(seat => seat.large).length;
  const wanted = Math.max(16, Math.ceil(present.length / 4) * 4 + 6);
  const fits = had >= Math.max(present.length, Math.min(16, people.length)) && had <= wanted + 8;
  const room = Math.min(people.length, fits ? had : wanted) - present.length;

  const keep = left.filter(id => before.get(id)?.large);
  for (const id of present) {
    const old = before.get(id);
    if (!old || old.large || keep.length <= room) continue;
    const way = (other: string) => Math.hypot(before.get(other)!.x - old.x, before.get(other)!.y - old.y);
    keep.splice(keep.indexOf(keep.reduce((a, b) => (way(b) < way(a) ? b : a))), 1);
  }
  const inner = [...present, ...[...keep, ...left.filter(id => !before.get(id)?.large)].slice(0, room)];
  const outer = people.map(person => person.id).filter(id => !inner.includes(id));
  const { large, small } = seats(inner.length, outer.length);
  return new Map([
    ...settle(inner, large, before).map(([id, spot]): [string, Seat] => [id, { ...spot, large: true }]),
    ...settle(outer, small, before).map(([id, spot]): [string, Seat] => [id, { ...spot, large: false }]),
  ]);
}

/** Each spot's angle on an even circle, in the order they already sit around the middle, so nobody crosses over. */
export function circleAngles(spots: Spot[]): number[] {
  const step = TURN / spots.length;
  const order = spots.map((s, i) => ({ i, angle: Math.atan2(s.y, s.x) })).sort((a, b) => a.angle - b.angle);
  const offset = Math.atan2(
    order.reduce((sum, o, j) => sum + Math.sin(o.angle - step * j), 0),
    order.reduce((sum, o, j) => sum + Math.cos(o.angle - step * j), 0),
  );
  const angles: number[] = [];
  order.forEach((o, j) => { angles[o.i] = step * j + offset; });
  return angles;
}

/** The signed way from `b` to `a`, at most half a turn. */
export const angleBetween = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** Where a pointer at `from` stops after at least `turns` full turns forward, exactly on `target`. */
export const stopAngle = (from: number, target: number, turns: number) =>
  target + TURN * (Math.ceil((from - target) / TURN) + turns);

const numbers = (...n: number[]) => n.map(v => v.toFixed(1)).join(" ");

/** A spinner's pointer to the right: a round hub that narrows into a rounded tip at `tip`. */
export function dialPath(hub: number, tip: number): string {
  const x = hub * Math.cos(0.62), y = hub * Math.sin(0.62);
  const neck = hub * 1.057, end = Math.min(5, hub * 0.1);
  return `M${numbers(x, y)}A${numbers(hub, hub)} 0 1 1 ${numbers(x, -y)}Q${numbers(neck, -hub * 0.24)} ${numbers(tip - end, -end)}Q${numbers(tip + end, 0)} ${numbers(tip - end, end)}Q${numbers(neck, hub * 0.24)} ${numbers(x, y)}Z`;
}

// LuNfc's four arcs, three times its size: where the ends are, half the height, and how far the middle bulges.
const WAVES = [[-18, 11, 3], [-7.6, 17.4, 4.6], [2.7, 23.7, 6.3], [13.1, 30, 8]];

type Point = [number, number];
/** What the icon in the middle can look like. */
export type IconShape = "nfc" | "in" | "out" | "alert" | "timer" | "qr" | "two" | "pad";
/** Four lines of the same number of points each, so any icon can turn into any other. */
export type Strokes = Point[][];
const STEPS = 32;
/** The QR code's width. */
export const QR_SIZE = 176;
/** How far from the middle each of two is. */
export const QR_APART = 98;

/** `points` as evenly spaced ones along the same line. */
function along(points: Point[]): Point[] {
  const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let i = 0, before = 0;
  return Array.from({ length: STEPS + 1 }, (_, n) => {
    const at = total * n / STEPS;
    while (i < lengths.length - 1 && before + lengths[i] < at) before += lengths[i++];
    const part = Math.min(1, (at - before) / lengths[i]);
    return [points[i][0] + (points[i + 1][0] - points[i][0]) * part, points[i][1] + (points[i + 1][1] - points[i][1]) * part];
  });
}

// Lucide's icons, 24 wide there and 72 here.
const lucide = (...lines: Point[][]): Strokes => lines.map(line => along(line.map(([x, y]) => [(x - 12) * 3, (y - 12) * 3])));
const square = (x: number, y: number, half: number): Point[] =>
  along([[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half], [x - half, y - half]]);
/** Half a circle, from `start` on. */
const arc = (x: number, y: number, radius: number, start: number): Point[] =>
  Array.from({ length: 17 }, (_, n) => [x + radius * Math.cos(start + n * Math.PI / 16), y + radius * Math.sin(start + n * Math.PI / 16)]);
const SHAPES: Record<Exclude<IconShape, "nfc">, Strokes> = {
  in: lucide([[3, 12], [15, 12]], [[10, 7], [15, 12]], [[10, 17], [15, 12]], [[15, 3], [19, 3], [20.4, 3.6], [21, 5], [21, 19], [20.4, 20.4], [19, 21], [15, 21]]),
  out: lucide([[9, 3], [5, 3], [3.6, 3.6], [3, 5], [3, 19], [3.6, 20.4], [5, 21], [9, 21]], [[9, 12], [21, 12]], [[16, 7], [21, 12]], [[16, 17], [21, 12]]),
  alert: lucide(arc(12, 12, 10, Math.PI / 2), arc(12, 12, 10, -Math.PI / 2), [[12, 8], [12, 12]], [[12, 16], [12.01, 16]]),
  timer: lucide(arc(12, 14, 8, Math.PI / 2), arc(12, 14, 8, -Math.PI / 2), [[10, 2], [14, 2]], [[12, 14], [15, 11]]),
  // The squares in a QR code's corners.
  qr: [square(-62, -62, 15), square(-62, 62, 15), square(62, -62, 15), square(50, 50, 8)],
  // Two of those for each of two codes.
  two: [square(-QR_APART - 62, -62, 15), square(-QR_APART - 62, 62, 15), square(QR_APART - 62, -62, 15), square(QR_APART + 62, -62, 15)],
  // Four of its keys.
  pad: [square(-79, -40, 26), square(-79, 78, 26), square(79, -40, 26), square(79, 78, 26)],
};

/** The icon's lines. As `morph` goes from 0 to 1 the NFC icon's arcs fold and stretch into the pointer of `dialPath`. */
export function iconStrokes(shape: IconShape, morph: number, hub: number, tip: number): Strokes {
  if (shape !== "nfc") return SHAPES[shape];
  return WAVES.map(([x, height, bulge], i) => {
    const mix = (from: number, to: number) => from + (to - from) * morph;
    const end = mix(x, 0), half = mix(height, 2 + i * 2);
    const peak = mix(x + bulge, hub + (tip - 8 - hub) * (i + 1) / WAVES.length);
    return Array.from({ length: STEPS + 1 }, (_, n) => {
      const t = n / STEPS;
      return [end + (peak - end) * 4 * t * (1 - t), half * (2 * t - 1)];
    });
  });
}

export const mixStrokes = (from: Strokes, to: Strokes, part: number): Strokes =>
  to.map((line, i) => line.map(([x, y], n) => [from[i][n][0] + (x - from[i][n][0]) * part, from[i][n][1] + (y - from[i][n][1]) * part]));

export const strokesPath = (strokes: Strokes) => strokes.map(line => `M${line.map(([x, y]) => numbers(x, y)).join("L")}`).join("");

/** The place further out and smaller, to keep `hole` clear in the middle. */
export function pushedOut(spot: Spot, hole: number): Spot {
  const scale = (BOX / 2 - hole) / (BOX / 2 - HOLE), radius = Math.hypot(spot.x, spot.y);
  const out = (BOX / 2 - (BOX / 2 - radius) * scale) / radius;
  return { x: spot.x * out, y: spot.y * out, size: spot.size * scale };
}

/** How long someone whose bubble was popped is sure to win. */
const CHOSEN_MS = 60_000;

/** Who wins, as an index: `chosen` if they are in the draw and were chosen within the last minute, otherwise anyone. */
export function pickWinner(people: { id: string }[], chosen: { id: string; at: number } | null, now: number): number {
  const index = chosen && now - chosen.at <= CHOSEN_MS ? people.findIndex(person => person.id === chosen.id) : -1;
  return index >= 0 ? index : Math.floor(Math.random() * people.length);
}
