/** Positions are in a 640-unit square around its centre. */
export type Spot = { x: number; y: number; size: number };

export const BOX = 640;
/** Kept clear in the middle for the prompt. */
export const HOLE = 138;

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

/**
 * Places scattered around the middle, `inner` large ones and `outer` small ones in between. Each goes where the most room is left
 * among a few random spots, so they keep apart without lining up. Each has its own random numbers, so that one place more or a page
 * that loads again leaves the others where they are.
 */
export function seats(inner: number, outer: number): { large: Spot[]; small: Spot[] } {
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
        const gap = Math.min(BOX, ...spots.map(o => Math.hypot(o.x - x, o.y - y) - (o.size / 2) * (1 + SWELL) - reach));
        if (gap > most) [best, most] = [{ x, y, size }, gap];
      }
      if (!best) break;
      spots.push(best);
    }
    if (spots.length === sizes.length) return { large: spots.slice(0, inner), small: spots.slice(inner) };
  }
}

/** Who gets a large place: everyone who is in, and those who left last, so the circle is never empty. */
export function innerCircle(people: { id: string; inTime: Date | null; outTime: Date | null }[]): Set<string> {
  const present = people.filter(person => person.inTime);
  const left = people.filter(person => !person.inTime).sort((a, b) => (b.outTime?.getTime() ?? 0) - (a.outTime?.getTime() ?? 0));
  return new Set([...present, ...left.slice(0, Math.max(4, 16 - present.length))].map(person => person.id));
}

/** `ids` in the order `before` had them, so they keep their places: newcomers take those of the people who left. */
export function keepOrder(before: string[], ids: string[]): string[] {
  const newcomers = ids.filter(id => !before.includes(id));
  const order = before.map(id => (ids.includes(id) ? id : newcomers.shift()));
  order.push(...newcomers);
  for (let i = 0; i < order.length; i++) {
    while (order.length > i && order.at(-1) === undefined) order.pop();
    if (i < order.length && order[i] === undefined) order[i] = order.pop();
  }
  return order as string[];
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

/** The NFC icon's arcs. As `morph` goes from 0 to 1 they fold and stretch into the pointer of `dialPath`. */
export function wavesPath(morph: number, hub: number, tip: number): string {
  return WAVES.map(([x, height, bulge], i) => {
    const mix = (from: number, to: number) => from + (to - from) * morph;
    const end = mix(x, 0), half = mix(height, 2 + i * 2);
    const peak = mix(x + bulge, hub + (tip - 8 - hub) * (i + 1) / WAVES.length);
    return `M${numbers(end, -half)}Q${numbers(2 * peak - end, 0)} ${numbers(end, half)}`;
  }).join("");
}
