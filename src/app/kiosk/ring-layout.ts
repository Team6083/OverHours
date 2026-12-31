/** Positions are in a 640-unit square around its centre. */
export type Spot = { x: number; y: number; size: number };

export const BOX = 640;
/** Kept clear in the middle for the prompt. */
export const HOLE = 138;

const TURN = 2 * Math.PI;
const PER_RING = 16;
// Four staggered rings, like a halftone: the middle two carry the large dots, the inner and outer ones the small.
const INNER = { radius: 152, size: 24, dot: 15 };
const MIDDLE = [{ radius: 196, size: 56, dot: 32 }, { radius: 254, size: 52, dot: 28 }];
const OUTER = { radius: 298, size: 34, dot: 9 };

/** The same number for the same seed, so the pattern does not change on every render. */
function vary(seed: number) {
  const n = Math.sin(seed * 127.1 + 11.7) * 43758.5453;
  return n - Math.floor(n);
}

type Site = Spot & { dot: number };

function ringSites(ring: typeof INNER, index: number, density: number): Site[] {
  const sites = Math.ceil(PER_RING * density);
  return Array.from({ length: sites }, (_, i) => {
    const angle = TURN * (i + (index % 2) / 2) / sites;
    const size = (0.84 + 0.16 * vary(index * 100 + i)) / density;
    return {
      x: ring.radius * Math.cos(angle),
      y: ring.radius * Math.sin(angle),
      size: ring.size * size,
      dot: ring.dot * size * (0.6 + 0.4 * vary(index * 100 + i + 50)),
    };
  });
}

/** The rings by turns, each time the site least crowded by those before it, so a few people are spread all around. */
function spread(...rings: Site[][]): Site[] {
  const rest = rings.map(ring => ring.map(site => ({ site, crowd: 0 })));
  const order: Site[] = [];
  for (let turn = 0; rest.some(ring => ring.length); turn++) {
    const ring = rest[turn % rest.length];
    if (!ring.length) continue;
    const next = ring.reduce((best, r, i) => (r.crowd < ring[best].crowd - 1e-9 ? i : best), 0);
    const [{ site }] = ring.splice(next, 1);
    order.push(site);
    rest.flat().forEach(r => { r.crowd += 1 / ((r.site.x - site.x) ** 2 + (r.site.y - site.y) ** 2); });
  }
  return order;
}

/**
 * Where `count` people go on the pattern, and the plain dots that fill the rest. The large places fill first, and
 * someone new takes the next place without moving the others.
 */
export function pattern(count: number): { people: Spot[]; dots: Spot[] } {
  const density = Math.max(1, count / (PER_RING * 4));
  const sites = [
    ...spread(ringSites(MIDDLE[0], 1, density), ringSites(MIDDLE[1], 2, density)),
    ...spread(ringSites(OUTER, 3, density)),
    ...spread(ringSites(INNER, 0, density)),
  ];
  return {
    people: sites.slice(0, count).map(({ x, y, size }) => ({ x, y, size })),
    dots: sites.slice(count).map(({ x, y, dot }) => ({ x, y, size: dot })),
  };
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
