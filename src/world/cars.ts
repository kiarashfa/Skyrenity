import { deckHalf, PAINT, type RoadPart } from './roads.ts';

/** Longest step between two points of a way that cars follow, m: the ground is not flat between them. */
const STEP = 24;

/** Ways of one square as cars see them. Several share one list of points. */
export interface CarWays {
  /** First point and number of points of each way. */
  first: Uint32Array<ArrayBuffer>;
  count: Uint16Array<ArrayBuffer>;
  kind: Uint8Array<ArrayBuffer>;
  /** x and z from the middle of the square, m. */
  place: Float32Array<ArrayBuffer>;
  /** Way from the first point, m. */
  along: Float32Array<ArrayBuffer>;
  /** Height of a deck above the sea, m; NaN where the ground tells. */
  deck: Float32Array<ArrayBuffer>;
  /** How much the left and the right half of the road rise to the right, m for each m; NaN where the ground tells. */
  tilt: Float32Array<ArrayBuffer>;
  /** Direction to the right of the way: x and z. */
  right: Float32Array<ArrayBuffer>;
  /** Number that belongs to the place of the first and of the last point, the same in all squares. */
  start: Float32Array<ArrayBuffer>;
  end: Float32Array<ArrayBuffer>;
}

/** A number from 0 to 1 that looks like chance. */
export function luck(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2545f491);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
}

/**
 * Prepares the ways of a square. `west` and `north` are its corner and `wide` its side on the whole
 * map, in tiles of level 15: a place gets the same number from both squares that share it.
 */
export function carWays(
  roads: RoadPart,
  side: number,
  west: number,
  north: number,
  wide: number,
  filed: Float32Array = roads.points,
): CarWays {
  const [place, along, deck]: [number[], number[], number[]] = [[], [], []];
  const [tilt, right]: [number[], number[]] = [[], []];
  const [first, count, kinds]: [number[], number[], number[]] = [[], [], []];
  const [start, end]: [number[], number[]] = [[], []];
  const p = roads.points;
  for (let w = 0, from = 0; w < roads.count.length; from += roads.count[w]!, w++) {
    const kind = roads.kind[w]!;
    if (kind === 7 || kind === 8 || kind === 9 || kind >= PAINT) continue;
    const n = roads.count[w]!;
    const at = (i: number) => [p[2 * (from + i)]!, p[2 * (from + i) + 1]!] as const;
    const mark = (i: number) => {
      const [x, y] = [filed[2 * (from + i)]!, filed[2 * (from + i) + 1]!];
      const [u, v] = [west + (x / side) * wide, north + (1 - y / side) * wide];
      return luck(Math.round(u * 300), Math.round(v * 300));
    };
    first.push(along.length);
    let way = 0;
    let points = 0;
    for (let i = 0; i < n; i++) {
      const [x, y] = at(i);
      const [a, b] = i ? at(i - 1) : [x, y];
      const long = Math.hypot(x - a, y - b);
      const parts = i ? Math.max(1, Math.ceil(long / STEP)) : 1;
      for (let k = i ? 1 : 0; k <= (i ? parts : 0); k++) {
        const f = i ? k / parts : 0;
        place.push(a + (x - a) * f - side / 2, side / 2 - (b + (y - b) * f));
        along.push(way + long * f);
        const d = roads.deck;
        const before = d ? d[from + Math.max(0, i - 1)]! : NaN;
        deck.push(d ? before + (d[from + i]! - before) * f : NaN);
        const e = roads.edges;
        for (const half of [0, 1] as const) {
          const lean = (q: number) => {
            if (!d) return NaN;
            const edge = e ? e[half][from + q]! - d[from + q]! : 0;
            return (half ? edge : -edge) / deckHalf(kind);
          };
          const was = lean(Math.max(0, i - 1));
          tilt.push(was + (lean(i) - was) * f);
        }
        // The first point looks along the step after it, all others along the one before.
        const [c, g] = i ? [x - a, y - b] : [at(1)[0] - x, at(1)[1] - y];
        const step = Math.hypot(c, g) || 1;
        right.push(g / step, c / step);
        points++;
      }
      way += long;
    }
    count.push(points);
    kinds.push(kind);
    start.push(mark(0));
    end.push(mark(n - 1));
  }
  return {
    first: Uint32Array.from(first),
    count: Uint16Array.from(count),
    kind: Uint8Array.from(kinds),
    place: Float32Array.from(place),
    along: Float32Array.from(along),
    deck: Float32Array.from(deck),
    tilt: Float32Array.from(tilt),
    right: Float32Array.from(right),
    start: Float32Array.from(start),
    end: Float32Array.from(end),
  };
}

/**
 * Kinds of cars by the names of scripts/pipeline/cars.py, and how many of a hundred there are: in town,
 * on freeways, and among the parked ones.
 */
export const CAR_KINDS = {
  sedan: [23, 22, 24],
  hatch: [10, 7, 12],
  crossover: [22, 20, 25],
  suv: [8, 9, 9],
  pickup: [9, 11, 8],
  minivan: [5, 5, 6],
  coupe: [3, 3, 4],
  electric: [9, 10, 9],
  taxi: [2, 1, 0.5],
  van: [4, 4, 2],
  truck: [2.5, 3, 0.5],
  bus: [2.5, 0.5, 0],
  semi: [0, 4.5, 0],
} as const;
export type CarKind = keyof typeof CAR_KINDS;

/** Number of the kind that a number from 0 to 1 stands for. */
export function carKind(chance: number, where: 'town' | 'freeway' | 'parked'): number {
  const column = { town: 0, freeway: 1, parked: 2 }[where];
  const shares: number[] = Object.values(CAR_KINDS).map((k) => k[column]!);
  let left = chance * shares.reduce((a, b) => a + b, 0);
  const found = shares.findIndex((s) => (left -= s) < 0);
  return found < 0 ? 0 : found;
}

/** Way between two cars on a lane (m), their speed (m/s), and the middles of the lanes of one direction. */
interface Flow {
  gap: number;
  speed: number;
  lanes: readonly number[];
  oneWay: boolean;
}

/** Traffic of a normal day by kind of road; see `ROAD_HALF` for the order. */
export const FLOWS: readonly (Flow | null)[] = [
  { gap: 62, speed: 29, lanes: [-5.5, -1.85, 1.85, 5.5], oneWay: true },
  { gap: 120, speed: 16, lanes: [0], oneWay: true },
  { gap: 80, speed: 22, lanes: [-5.2, -1.8, 1.8, 5.2], oneWay: true },
  { gap: 95, speed: 15, lanes: [1.8, 5.0], oneWay: false },
  { gap: 120, speed: 14, lanes: [1.8, 4.7], oneWay: false },
  { gap: 150, speed: 12.5, lanes: [2.0], oneWay: false },
  { gap: 380, speed: 9, lanes: [1.7], oneWay: false },
  null,
  null,
  null,
  null,
  { gap: 420, speed: 19, lanes: [1.9], oneWay: false },
];

/** Number of cars on a way between these two marks, not a whole one: its rest is that of the marks. */
function carsOn(flow: Flow, long: number, start: number, end: number): number {
  const rest = (((start - end) % 1) + 1) % 1;
  return Math.max(0, Math.round(long / flow.gap - rest)) + rest;
}

/**
 * Cars of one lane at a time: their gap (changed a little) and the place of the first one, m. Cars leave
 * the end of a way exactly when they enter the next one, because the number of its place tells for both.
 */
export function laneFlow(
  flow: Flow,
  long: number,
  start: number,
  end: number,
  time: number,
): { gap: number; first: number; passed: number } | null {
  const cars = carsOn(flow, long, start, end);
  if (cars < 0.05) return null;
  const gap = long / cars;
  // On very short pieces the cars would crawl or race.
  if (gap < flow.gap * 0.4 || gap > flow.gap * 2.4) return null;
  const t = start + (flow.speed / flow.gap) * time;
  return { gap, first: (t - Math.floor(t)) * gap, passed: Math.floor(t) };
}

/**
 * Marks at both ends of a way for one direction of travel. Opposite directions are half a gap apart, told
 * by the heading and not by the order of the points, which can turn around from one way to the next.
 */
export function laneMarks(ways: CarWays, w: number, back: boolean): [number, number] {
  const [a, n] = [ways.first[w]!, ways.count[w]!];
  const p = ways.place;
  const half = (k: number) => {
    const east = p[2 * k + 2]! - p[2 * k]!;
    const south = p[2 * k + 3]! - p[2 * k + 1]!;
    return east * 0.93 + south * 0.37 > 0 !== back ? 0.5 : 0;
  };
  const [s, e] = [ways.start[w]! + half(a), ways.end[w]! + half(a + n - 2)];
  return back ? [e, s] : [s, e];
}

/** One way in one direction, as part of a chain: the chain it belongs to is found through `up`. */
interface Link {
  up: Link | null;
  /** How far its count of cars is ahead of that of `up`. */
  shift: number;
  id: number;
  /** Number of ways in the chain, right for its first link only. */
  size: number;
}

interface Knot {
  ways: CarWays;
  w: number;
  /** Whether the way ends here, or starts. */
  last: boolean;
  /** Direction away from this place, along the way. */
  x: number;
  z: number;
}

/**
 * Joins ways to chains across all squares that are loaded, so that a car stays the same car when it goes
 * from one piece of road to the next. Two chains that meet become one; that happens where a square has
 * just arrived, far from the camera.
 */
export class CarChains {
  private readonly links = new Map<CarWays, (Link | undefined)[]>();
  private readonly knots = new Map<number, Knot[]>();
  private next = 0;

  /** Number of the chain, and how far the count of cars is ahead. `back`: against the order of the points. */
  link(ways: CarWays, w: number, back: boolean): { chain: number; shift: number } {
    const link = this.links.get(ways)![2 * w + +back]!;
    const { first, shift } = this.first(link);
    return { chain: first.id, shift };
  }

  add(ways: CarWays): void {
    const own = Array.from({ length: 2 * ways.kind.length }, (): Link => ({
      up: null,
      shift: 0,
      id: this.next++,
      size: 1,
    }));
    this.links.set(ways, own);
    for (const [id, knot] of this.ends(ways)) {
      const those = this.knots.get(id);
      if (those) those.push(knot);
      else this.knots.set(id, [knot]);
    }
    for (let w = 0; w < ways.kind.length; w++) {
      if (!FLOWS[ways.kind[w]!]) continue;
      for (const back of FLOWS[ways.kind[w]!]!.oneWay ? [false] : [false, true]) {
        // Cars come in at one end and leave at the other.
        const before = this.beyond(ways, w, back);
        const after = this.beyond(ways, w, !back);
        const link = own[2 * w + +back]!;
        if (after) {
          const to = this.links.get(after.ways)![2 * after.w + +after.last]!;
          this.join(link, to, this.more(ways, w, back));
        }
        if (before) {
          const from = this.links.get(before.ways)![2 * before.w + +!before.last]!;
          this.join(from, link, this.more(before.ways, before.w, !before.last));
        }
      }
    }
  }

  private first(link: Link): { first: Link; shift: number } {
    if (!link.up) return { first: link, shift: 0 };
    const above = this.first(link.up);
    link.up = above.first;
    link.shift += above.shift;
    return { first: link.up, shift: link.shift };
  }

  /** The count of `b` is `more` ahead of that of `a`. The larger chain keeps its number. */
  private join(a: Link, b: Link, more: number): void {
    const [p, q] = [this.first(a), this.first(b)];
    if (p.first === q.first) return;
    const ahead = p.shift + more - q.shift;
    const [large, small, shift] =
      p.first.size >= q.first.size ? [p.first, q.first, ahead] : [q.first, p.first, -ahead];
    small.up = large;
    small.shift = shift;
    large.size += small.size;
  }

  remove(ways: CarWays): void {
    if (!this.links.delete(ways)) return;
    for (const [id] of this.ends(ways)) {
      const rest = this.knots.get(id)?.filter((k) => k.ways !== ways);
      if (rest?.length) this.knots.set(id, rest);
      else this.knots.delete(id);
    }
  }

  private *ends(ways: CarWays): Generator<[number, Knot]> {
    const p = ways.place;
    for (let w = 0; w < ways.kind.length; w++) {
      const kind = ways.kind[w]!;
      const [a, n] = [ways.first[w]!, ways.count[w]!];
      if (!FLOWS[kind] || n < 2) continue;
      for (const last of [false, true]) {
        const [i, j] = last ? [a + n - 1, a + n - 2] : [a, a + 1];
        const [x, z] = [p[2 * j]! - p[2 * i]!, p[2 * j + 1]! - p[2 * i + 1]!];
        const long = Math.hypot(x, z) || 1;
        const mark = last ? ways.end[w]! : ways.start[w]!;
        yield [Math.round(mark * 2 ** 32) * 16 + kind, { ways, w, last, x: x / long, z: z / long }];
      }
    }
  }

  /** The way that goes on most nearly straight from one end of a way. */
  private beyond(ways: CarWays, w: number, last: boolean): Knot | null {
    const mark = last ? ways.end[w]! : ways.start[w]!;
    const those = this.knots.get(Math.round(mark * 2 ** 32) * 16 + ways.kind[w]!) ?? [];
    const own = those.find((k) => k.ways === ways && k.w === w && k.last === last);
    if (!own) return null;
    let best: Knot | null = null;
    let least = -0.5;
    const single = FLOWS[ways.kind[w]!]!.oneWay;
    for (const k of those) {
      if (k === own || (single && k.last === last)) continue;
      const turn = own.x * k.x + own.z * k.z;
      if (turn < least) [best, least] = [k, turn];
    }
    return best;
  }

  /** How many cars the count at the end of a way is ahead of that at its start. */
  private more(ways: CarWays, w: number, back: boolean): number {
    const [s, e] = laneMarks(ways, w, back);
    const long = ways.along[ways.first[w]! + ways.count[w]! - 1]!;
    return Math.round(carsOn(FLOWS[ways.kind[w]!]!, long, s, e) - (s - e));
  }
}
