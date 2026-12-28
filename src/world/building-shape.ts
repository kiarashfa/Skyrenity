import type { CityPart } from './city.ts';
import { FIELDS, FLATS, planOf, PLANS, ROW, SHED } from './facade-plan.ts';

/** Whether a place lies inside of an outline. `p` holds pairs from `from` on. */
export function holds(
  p: ArrayLike<number>,
  from: number,
  n: number,
  x: number,
  y: number,
): boolean {
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = [p[from + 2 * i]!, p[from + 2 * i + 1]!];
    const [xj, yj] = [p[from + 2 * j]!, p[from + 2 * j + 1]!];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Numbers by chance that are the same each time a building is made. */
export function dice(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What the walls, the roof and the parts of a building have to agree on. Lengths in meters. */
export interface Shape {
  /** Corners, counterclockwise: east and north. */
  e: number[];
  n: number[];
  tall: number;
  base: number;
  /** Kind of building and row in PLANS. */
  style: number;
  plan: number;
  seed: number;
  area: number;
  hollow: boolean;
  /** Many corners in a circle, as tanks have them. */
  round: boolean;
  /** Direction of the longest wall. */
  axis: [number, number];
  roof: 'flat' | 'hipped' | 'gabled' | 'ring';
  /** Height at which slopes begin, and what they rise. */
  eave: number;
  rise: number;
  /** Ends of the ridge, and the side of a rectangle that the first one stands over. */
  ridge: [number, number, number, number];
  first: number;
  /** Fields of the facade that have been passed at each corner, whole ones where walls meet. */
  fields: number[];
  /** Floors up to the eave. */
  floors: number;
}

/** Works out one building, whose corners begin at `from`. */
export function shapeOf(city: CityPart, b: number, from: number): Shape {
  const c = city.count[b]!;
  const tall = city.height[b]!;
  const mark = city.look[4 * b + 3]!;
  const style = mark & 7;
  const which = planOf(mark);
  const e = Array.from({ length: c }, (_, i) => city.corners[2 * (from + i)]!);
  const n = Array.from({ length: c }, (_, i) => city.corners[2 * (from + i) + 1]!);
  const seed =
    (Math.imul(city.look[4 * b]! + 7 * city.look[4 * b + 1]!, 73856093) ^
      Math.imul(Math.round(tall * 10), 19349663) ^
      Math.imul(Math.round((e[1]! - e[0]!) * 4 + 977 * (n[1]! - n[0]!)), 83492791)) >>>
    0;
  const chance = dice(seed);

  let [area, around, mx, my] = [0, 0, 0, 0];
  const length: number[] = [];
  const ways: [number, number][] = [];
  let axis: [number, number] = [1, 0];
  let longest = 0;
  for (let i = 0; i < c; i++) {
    const k = (i + 1) % c;
    area += (e[i]! * n[k]! - e[k]! * n[i]!) / 2;
    const [dx, dy] = [e[k]! - e[i]!, n[k]! - n[i]!];
    const l = Math.hypot(dx, dy) || 1e-3;
    length.push(l);
    ways.push([dx / l, dy / l]);
    if (l > longest) [axis, longest] = [[dx / l, dy / l], l];
    around += l;
    mx += e[i]! / c;
    my += n[i]! / c;
  }
  const turn = (i: number) => {
    const [a, d] = [ways[(i + c - 1) % c]!, ways[i % c]!];
    return Math.atan2(a[0] * d[1] - a[1] * d[0], a[0] * d[0] + a[1] * d[1]);
  };
  let hollow = false;
  for (let i = 0; i < c; i++)
    if (Math.sin(turn(i)) * length[i]! * length[(i + c - 1) % c]! < -2) hollow = true;
  const round = c >= 10 && !hollow && (4 * Math.PI * area) / around ** 2 > 0.93;

  let kind = (mark >> 3) & 3;
  // Most houses that stand wall to wall hide a flat roof behind their front.
  if (style === ROW && chance() < 0.7) kind = 0;
  // On an outline with a corner turned in, the inner ring has to stay inside of it.
  const pitched = kind > 0 && c <= 14 && (!hollow || holds(city.corners, 2 * from, c, mx, my));
  // How far a slope of the roof runs: half the narrow side of a rectangle of this size.
  const run = Math.min(9, (around / 2 - Math.sqrt(Math.max(0, (around / 2) ** 2 - 4 * area))) / 4);
  const rise = pitched ? Math.min(3.2, run * 0.5, tall * 0.4) : 0;
  const eave = tall - rise * 0.65;
  let roof: Shape['roof'] = 'flat';
  let ridge: Shape['ridge'] = [mx, my, mx, my];
  let first = 0;
  if (pitched && (c !== 4 || hollow)) roof = 'ring';
  else if (pitched) {
    // A ridge between the middles of the short sides; on a hipped roof it starts farther in.
    first = length[0]! + length[2]! >= length[1]! + length[3]! ? 1 : 0;
    const middle = (i: number) => {
      const [a, d] = [i % 4, (i + 1) % 4];
      return [(e[a]! + e[d]!) / 2, (n[a]! + n[d]!) / 2] as const;
    };
    const [[ax, ay], [bx, by]] = [middle(first), middle(first + 2)];
    roof = kind === 1 ? 'hipped' : 'gabled';
    const k = kind === 1 ? Math.min(0.49, run / (Math.hypot(bx - ax, by - ay) || 1)) : 0;
    ridge = [ax + (bx - ax) * k, ay + (by - ay) * k, bx + (ax - bx) * k, by + (ay - by) * k];
  }

  // Each straight or gently bent run of walls holds whole fields, so no window is cut at a corner.
  const plan = PLANS[which]!;
  const sharp = ways.map((_, i) => Math.abs(turn(i)) > 0.5);
  const start = Math.max(0, sharp.indexOf(true));
  const steps = new Array<number>(c).fill(0);
  for (let i = 0; i < c;) {
    let [m, run_] = [1, length[(start + i) % c]!];
    while (i + m < c && !sharp[(start + i + m) % c]) run_ += length[(start + i + m++) % c]!;
    const whole = run_ < plan.wide * 0.5 || round ? 0 : Math.max(1, Math.round(run_ / plan.wide));
    for (let k = 0; k < m; k++) {
      const at = (start + i + k) % c;
      steps[at] = (whole * length[at]!) / run_;
    }
    i += m;
  }
  // Fields are counted from the first corner; a run may already have begun there.
  const before = steps.slice(0, start).reduce((a, d) => a + d, 0);
  const offset = Math.floor(chance() * FIELDS) + (Math.ceil(before - 1e-6) - before);
  const fields = [offset];
  for (let i = 0; i < c; i++) fields.push(fields[i]! + steps[i]!);
  // Tanks and silos are bare.
  if (round && style === SHED) fields.fill(1.5);
  const above = Math.round((eave - plan.first) / plan.floor);
  const floors = above >= 1 ? 1 + above : Math.min(1, Math.max(0.5, eave / plan.first / 0.85));
  return {
    e,
    n,
    tall,
    base: city.base[b]!,
    style,
    plan: which,
    seed,
    area,
    hollow,
    round,
    axis,
    roof,
    eave,
    rise,
    ridge,
    first,
    fields,
    floors: round && style === SHED ? 0.98 : floors,
  };
}

/** The upper ring of a roof over an outline that is no rectangle: its ridge runs along the longest wall. */
export function upperRing(s: Shape): [number, number][] {
  let [ux, uy] = s.axis;
  let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
  s.e.forEach((e, i) => {
    const [a, b] = [e * ux + s.n[i]! * uy, s.n[i]! * ux - e * uy];
    [a0, a1, b0, b1] = [Math.min(a0, a), Math.max(a1, a), Math.min(b0, b), Math.max(b1, b)];
  });
  if (b1 - b0 > a1 - a0) [ux, uy, a0, a1, b0, b1] = [-uy, ux, b0, b1, -a1, -a0];
  const [am, bm] = [(a0 + a1) / 2, (b0 + b1) / 2];
  const along = Math.max(0.05, 1 - (0.9 * (b1 - b0)) / Math.max(1, a1 - a0));
  return s.e.map((e, i) => {
    const a = am + (e * ux + s.n[i]! * uy - am) * along;
    const b = bm + (s.n[i]! * ux - e * uy - bm) * 0.05;
    return [a * ux - b * uy, a * uy + b * ux];
  });
}

/** Small houses of flats, up to so large and tall, that may be town houses as well: m2 and m. */
const TOWN = { least: 60, most: 330, tall: 15 };

/** Maps call every house with several homes the same; most of the small ones are painted town houses. */
export function sortHouses(city: CityPart): void {
  let from = 0;
  city.count.forEach((c, b) => {
    const mark = city.look[4 * b + 3]!;
    let area = 0;
    for (let i = 0; i < c; i++) {
      const [a, d] = [2 * (from + i), 2 * (from + ((i + 1) % c))];
      area +=
        (city.corners[a]! * city.corners[d + 1]! - city.corners[d]! * city.corners[a + 1]!) / 2;
    }
    from += c;
    if ((mark & 7) !== FLATS || city.height[b]! > TOWN.tall) return;
    if (area < TOWN.least || area > TOWN.most) return;
    const luck = dice(city.look[4 * b]! * 65536 + city.look[4 * b + 1]! * 256 + mark)();
    if (luck < 0.62) city.look[4 * b + 3] = (mark & ~7) | ROW;
  });
}
