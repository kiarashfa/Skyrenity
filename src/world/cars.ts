import type { RoadPart } from './roads.ts';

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
): CarWays {
  const [place, along, deck]: [number[], number[], number[]] = [[], [], []];
  const [first, count, kinds]: [number[], number[], number[]] = [[], [], []];
  const [start, end]: [number[], number[]] = [[], []];
  const p = roads.points;
  for (let w = 0, from = 0; w < roads.count.length; from += roads.count[w]!, w++) {
    const kind = roads.kind[w]!;
    if (kind === 7 || kind === 8 || kind === 9) continue;
    const n = roads.count[w]!;
    const at = (i: number) => [p[2 * (from + i)]!, p[2 * (from + i) + 1]!] as const;
    const mark = (i: number) => {
      const [x, y] = at(i);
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
    start: Float32Array.from(start),
    end: Float32Array.from(end),
  };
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
];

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
  const rest = (((start - end) % 1) + 1) % 1;
  const cars = Math.max(0, Math.round(long / flow.gap - rest)) + rest;
  if (cars < 0.05) return null;
  const gap = long / cars;
  // On very short pieces the cars would crawl or race.
  if (gap < flow.gap * 0.4 || gap > flow.gap * 2.4) return null;
  const t = start + (flow.speed / flow.gap) * time;
  return { gap, first: (t - Math.floor(t)) * gap, passed: Math.floor(t) };
}
