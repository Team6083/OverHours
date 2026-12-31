/** Positions are in a 640-unit square around its centre. */
export type Spot = { x: number; y: number; size: number };

export const BOX = 640;
/** Kept clear in the middle for the prompt. */
export const HOLE = 138;

const TURN = 2 * Math.PI;
/** How much a bubble grows and shrinks around its size. The places leave room for it. */
export const SWELL = 0.08;

/** The same numbers from 0 to 1 every time, so that nobody jumps around when the page loads again. */
function randoms() {
  let state = 6083;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/**
 * Loose circles around each other: large places in the middle ones for the `present` people who are in, and small ones on
 * the inner and outer circle for the `absent`. Sizes and gaps vary a little, so that it does not look like beads.
 */
export function seats(present: number, absent: number): { large: Spot[]; small: Spot[] } {
  // The radii of the circles, then the largest size on them.
  const [large, small, largest, smallest] = present <= 20
    ? [[229], [159, 294], 64, 28]
    : present <= 44
      ? [[196, 258], [152, 305], 56, 22]
      : [[181, 229, 277], [148, 310], 40, 18];

  for (let scale = 1; ; scale *= 0.96) {
    const random = randoms();
    const circles = (radii: number[], count: number, min: number, max: number) => {
      const around = radii.reduce((sum, radius) => sum + radius, 0);
      let left = count;
      return radii.flatMap((radius, i) => {
        const sites = i === radii.length - 1 ? left : Math.round(count * radius / around);
        left -= sites;
        const step = TURN / sites, start = TURN * random();
        const loose = Math.max(0, 1 - max * scale * (1 + SWELL) / (step * radius)) * 0.8;
        return Array.from({ length: sites }, (_, j) => {
          const angle = start + step * (j + loose * (random() - 0.5));
          const out = radius + (large.length === 1 ? 10 : 3) * (random() - 0.5);
          return { x: out * Math.cos(angle), y: out * Math.sin(angle), size: (min + (max - min) * random()) * scale };
        });
      });
    };
    const spots = { large: circles(large, present, largest * 0.78, largest), small: circles(small, absent, smallest * 0.7, smallest) };
    const all = [...spots.large, ...spots.small];
    const reach = (s: Spot) => (s.size / 2) * (1 + SWELL);
    const fits = all.every((s, i) => {
      const radius = Math.hypot(s.x, s.y);
      return radius - reach(s) >= HOLE && radius + reach(s) <= BOX / 2
        && all.slice(i + 1).every(o => Math.hypot(o.x - s.x, o.y - s.y) >= reach(s) + reach(o));
    });
    if (fits) return spots;
  }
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
