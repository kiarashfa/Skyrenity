import type { Geo } from '../sim/math/geo.ts';
import { FLOWS, luck } from './cars.ts';
import { truePlace } from './true-place.ts';

/** Kinds of lamps in the order of scripts/pipeline/lamps.py. */
export const LAMP_KINDS = ['street', 'avenue', 'freeway', 'lot', 'red'] as const;
/** Added to the kind of a lamp that stands close to water. */
export const SHORE = 64;
/** Added to the kind of a road at the first point of a way. */
export const FIRST = 128;
export const RED = 4;

/** What a kind of lamp is like. */
export interface LampLook {
  /** Height of the light above the ground, and how far the arm reaches over the road, m. */
  high: number;
  arm: number;
  /** Radius of the light on the ground, m, and how bright it is in its middle: 1 is about 20 lux. */
  wide: number;
  bright: number;
}

export const LAMP_LOOKS: readonly LampLook[] = [
  { high: 8, arm: 1.8, wide: 19, bright: 0.5 },
  { high: 10, arm: 2.6, wide: 25, bright: 0.85 },
  { high: 12.5, arm: 3.4, wide: 32, bright: 0.95 },
  { high: 8, arm: 0, wide: 22, bright: 0.75 },
  { high: 0, arm: 0, wide: 0, bright: 0 },
];

export interface LampIndex {
  zoom: number;
  tiles: [number, number, string, number][];
}

/** Lamps and main roads of one square, places in true meters from its middle: east, up, south. */
export interface LampSquare {
  lamps: Float32Array<ArrayBuffer>;
  /**
   * Direction of the arm (1/256 of a turn, clockwise from north); kind; 1 close to water and 2 more for an old
   * lamp with orange light; a number by chance. The red ones come first, all others in no order.
   */
  looks: Uint8Array<ArrayBuffer>;
  /** Pieces of road that traffic runs along: both ends. */
  from: Float32Array<ArrayBuffer>;
  to: Float32Array<ArrayBuffer>;
  /** Kind of road, place in the row, a number for the row. */
  rows: Uint8Array<ArrayBuffer>;
  /** So many pieces, the first ones, have traffic in both directions. */
  both: number;
}

const RADIUS = 6.371e6;

async function unpack(buffer: ArrayBuffer, from: number): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([new Uint8Array(buffer, from)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads one file of scripts/pipeline/lamps.py. */
export async function readLamps(
  buffer: ArrayBuffer,
  square: { middle: Geo; side: number },
): Promise<LampSquare> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x314e4b53) throw new Error('Not a file of lamps');
  const [n, m] = [head.getUint32(4, true), head.getUint32(8, true)];
  const raw = await unpack(buffer, 12);
  if (raw.length !== 8 * n + 7 * m) throw new Error('A file of lamps is damaged');
  const two = (at: number, count: number, k: number) => raw[at + k]! + 256 * raw[at + count + k]!;
  const { side, middle } = square;
  const settled = truePlace(middle);
  const put = (out: Float32Array, k: number, east: number, north: number, up: number) => {
    const [x, z] = settled((east - 0.5) * side, (0.5 - north) * side);
    out[3 * k] = x;
    out[3 * k + 1] = up / 10 - 100 - (x * x + z * z) / (2 * RADIUS);
    out[3 * k + 2] = z;
  };
  const lamps = new Float32Array(3 * n);
  const looks = new Uint8Array(4 * n);
  // Whole quarters have new lamps, others still wait for them.
  const quarter = Math.round(middle.lat * 1e5) + Math.round(middle.lon * 1e5) * 31;
  let i = 0;
  for (const reds of [true, false]) {
    for (let k = 0; k < n; k++) {
      const kind = raw[7 * n + k]! & (SHORE - 1);
      if ((kind === RED) !== reds) continue;
      const [east, north] = [two(0, n, k) / 65536, two(2 * n, n, k) / 65536];
      put(lamps, i, east, north, two(4 * n, n, k));
      const here = luck(quarter + Math.floor(east * 9), Math.floor(north * 9));
      const own = Math.floor(luck(k, quarter) * 256);
      const old = luck(own, k) < (here < 0.2 ? 0.85 : here < 0.45 ? 0.3 : 0.05);
      const shore = raw[7 * n + k]! & SHORE ? 1 : 0;
      looks.set([raw[6 * n + k]!, kind, shore + (old ? 2 : 0), own], 4 * i++);
    }
  }
  const o = 8 * n;
  const points = new Float32Array(3 * m);
  const starts = raw.subarray(o + 6 * m);
  for (let k = 0; k < m; k++) {
    const [x, y] = [two(o, m, k) / 32768 - 0.5, two(o + 2 * m, m, k) / 32768 - 0.5];
    put(points, k, x, y, two(o + 4 * m, m, k));
  }
  let pieces = 0;
  for (let k = 0; k < m; k++) if (!(starts[k]! & FIRST)) pieces++;
  const from = new Float32Array(3 * pieces);
  const to = new Float32Array(3 * pieces);
  const rows = new Uint8Array(4 * pieces);
  i = 0;
  let both = 0;
  for (const oneWay of [false, true]) {
    for (let k = 1, place = 0, row = 0; k < m; k++) {
      if (starts[k]! & FIRST) {
        place = 0;
        row++;
        continue;
      }
      const at = place++ & 255;
      if (FLOWS[starts[k]!]!.oneWay !== oneWay) continue;
      from.set(points.subarray(3 * k - 3, 3 * k), 3 * i);
      to.set(points.subarray(3 * k, 3 * k + 3), 3 * i);
      rows.set([starts[k]!, at, (row * 77) & 255, 0], 4 * i++);
    }
    if (!oneWay) both = i;
  }
  return { lamps, looks, from, to, rows, both };
}

/** Kinds of lamps on airports in the order of LIGHTS in scripts/pipeline/airfield.py. */
export const FIELD_LAMPS = [
  ...(['edge', 'inset', 'approach', 'flash', 'taxi', 'taxiline'] as const),
  ...(['mast', 'beacon', 'guard', 'red'] as const),
];
export const MAST = 6;

export interface FieldLamps {
  /** East, up and south of the airport's origin, m. */
  places: Float32Array<ArrayBuffer>;
  /** Kind, direction (1/256 of a turn), both colors, number; and one spare. */
  looks: Uint8Array<ArrayBuffer>;
}

export async function readFieldLamps(buffer: ArrayBuffer): Promise<FieldLamps> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x334c4b53) throw new Error('Not a file of airport lamps');
  const n = head.getUint32(4, true);
  const raw = await unpack(buffer, 8);
  if (raw.length !== 17 * n) throw new Error('A file of airport lamps is damaged');
  const looks = new Uint8Array(8 * n);
  for (let k = 0; k < n; k++) looks.set(raw.subarray(12 * n + 5 * k, 12 * n + 5 * k + 5), 8 * k);
  return { places: new Float32Array(raw.buffer, 0, 3 * n), looks };
}

/**
 * How many of the lamps are on: they switch one after the other while the sun goes down. From the sine of
 * the height of the sun; dark weather brings them on earlier. 0 to 1.
 */
export function lampsOn(sun: number, dark: number): number {
  const from = 0.02 + 0.12 * dark;
  return Math.max(0, Math.min(1, (from - sun) / 0.075));
}

/** Share of the windows with light behind them, homes and offices, by the hour of the local day. */
export function windowsLit(hour: number): { homes: number; offices: number } {
  const at = (points: [number, number][]) => {
    const h = ((hour % 24) + 24) % 24;
    const k = points.findIndex(([t]) => t > h);
    const [a, b] = [points[k - 1]!, points[k]!];
    return a[1] + ((b[1] - a[1]) * (h - a[0])) / (b[0] - a[0]);
  };
  return {
    homes: at([
      [0, 0.16],
      [2, 0.06],
      [4.5, 0.05],
      [6.5, 0.26],
      [9, 0.14],
      [16, 0.16],
      [20, 0.5],
      [22, 0.46],
      [24.01, 0.16],
    ]),
    offices: at([
      [0, 0.16],
      [4, 0.1],
      [6, 0.22],
      [8, 0.75],
      [17, 0.75],
      [19, 0.5],
      [22, 0.26],
      [24.01, 0.16],
    ]),
  };
}
