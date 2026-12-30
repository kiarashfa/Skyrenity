import { shapeOf, upperRing } from './building-shape.ts';

/** Buildings of one square of the map, from tall to low, see scripts/pipeline/city.py. */
export interface CityPart {
  /** Corners of each building. */
  count: Uint8Array;
  /** Height and ground below it, m. */
  height: Float32Array;
  base: Float32Array;
  /** Roof color and kind, 4 bytes a building. */
  look: Uint8Array;
  /** East and north from the southwestern corner, m. */
  corners: Float32Array;
}

/** What the graphics chip gets. Buildings keep their order, so that a part of the index is enough far away. */
export interface CityMesh {
  /**
   * x and z from the middle of the square in 0.25 m, height above the sea in 0.1 m. The last one holds the
   * height of the building and the direction of its axis.
   */
  place: Int16Array<ArrayBuffer>;
  /** Fields and floors of the facade. */
  wall: Uint16Array<ArrayBuffer>;
  look: Uint8Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer>;
  /** For each building its height and the end of its triangles in the index. */
  heights: Float32Array<ArrayBuffer>;
  ends: Uint32Array<ArrayBuffer>;
  low: number;
  high: number;
}

export interface CityIndex {
  zoom: number;
  tallZoom: number;
  /** Column, row, hash, bytes. */
  tiles: [number, number, string, number][];
  tall: [number, number, string, number][];
  /** Houses that stand wall to wall, as one shape. */
  blockZoom: number;
  blocks: [number, number, string, number][];
}

export async function readCity(buffer: ArrayBuffer): Promise<CityPart> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x31434b53) throw new Error('Not a city file');
  const [n, m] = [head.getUint32(4, true), head.getUint32(8, true)];
  const stream = new Blob([new Uint8Array(buffer, 12)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const count = raw.slice(0, n);
  const pair = (at: number, k: number) => raw[at + k]! | (raw[at + n + k]! << 8);
  const height = Float32Array.from(count, (_, k) => pair(n, k) / 10);
  const base = Float32Array.from(count, (_, k) => pair(3 * n, k) / 10 - 100);
  const look = new Uint8Array(4 * n);
  for (let p = 0; p < 4; p++) for (let k = 0; k < n; k++) look[4 * k + p] = raw[(5 + p) * n + k]!;
  const corners = new Float32Array(2 * m);
  const at = 9 * n;
  for (let axis = 0; axis < 2; axis++) {
    const from = at + axis * 3 * m;
    let v = 0;
    for (let b = 0, c = 0; b < n; b++) {
      for (let i = 0; i < count[b]!; i++, c++) {
        const f = raw[from + c]! | (raw[from + m + c]! << 8) | (raw[from + 2 * m + c]! << 16);
        const d = f & 1 ? -((f + 1) >> 1) : f >> 1;
        v = i ? v + d : d;
        corners[2 * c + axis] = v * 0.25;
      }
    }
  }
  return { count, height, base, look, corners };
}

/** Leaves out buildings whose middle is at one of these places (pairs from the southwestern corner, m). */
export function without(city: CityPart, away: readonly number[]): CityPart {
  const stay: number[] = [];
  const from: number[] = [];
  let at = 0;
  city.count.forEach((n, b) => {
    let [e, v] = [0, 0];
    for (let k = at; k < at + n; k++) {
      e += city.corners[2 * k]! / n;
      v += city.corners[2 * k + 1]! / n;
    }
    let gone = false;
    for (let k = 0; k < away.length && !gone; k += 2)
      gone = Math.hypot(away[k]! - e, away[k + 1]! - v) < SAME;
    if (!gone) {
      stay.push(b);
      from.push(at);
    }
    at += n;
  });
  if (stay.length === city.count.length) return city;
  const few = <T extends Uint8Array | Float32Array>(list: T, each = 1): T =>
    (list.constructor as unknown as { from(v: number[]): T }).from(
      stay.flatMap((b) => [...list.subarray(b * each, (b + 1) * each)]),
    );
  return {
    ...{ count: few(city.count), height: few(city.height), base: few(city.base) },
    look: few(city.look, 4),
    corners: Float32Array.from(
      stay.flatMap((b, k) => [
        ...city.corners.subarray(2 * from[k]!, 2 * (from[k]! + city.count[b]!)),
      ]),
    ),
  };
}
/** Two middles that are this close belong to the same building, m. */
const SAME = 1.5;

/** Cuts a simple outline (counterclockwise) into triangles. `p` holds pairs from `from` on. */
export function triangulate(p: ArrayLike<number>, from: number, n: number): number[] {
  const out: number[] = [];
  const left = Array.from({ length: n }, (_, k) => k);
  const x = (k: number) => p[from + 2 * k]!;
  const y = (k: number) => p[from + 2 * k + 1]!;
  const turn = (a: number, b: number, c: number) =>
    (x(b) - x(a)) * (y(c) - y(a)) - (y(b) - y(a)) * (x(c) - x(a));
  let stuck = 0;
  for (let i = 0; left.length > 3 && stuck <= left.length;) {
    const m = left.length;
    const [a, b, c] = [left[i % m]!, left[(i + 1) % m]!, left[(i + 2) % m]!];
    let ear = turn(a, b, c) > 1e-6;
    for (let k = 3; ear && k < m; k++) {
      const q = left[(i + k) % m]!;
      if (turn(a, b, q) >= 0 && turn(b, c, q) >= 0 && turn(c, a, q) >= 0) ear = false;
    }
    if (ear) {
      out.push(a, b, c);
      left.splice((i + 1) % m, 1);
      stuck = 0;
      i %= left.length;
    } else {
      stuck++;
      i = (i + 1) % m;
    }
  }
  if (left.length === 3) out.push(left[0]!, left[1]!, left[2]!);
  return out;
}

/** Steps of the height, 1/m, and how many of them are kept apart from the direction. */
const HEIGHT_STEPS = 4;
export const HEIGHTS = 1400;
/** Directions of a building's axis within a quarter turn. */
export const TURNS = 46;
/** Steps of a field or a floor of a facade. */
export const FACADE_STEPS = 64;

/** Walls and roofs. `side` is the edge length of the square, m. */
export function buildCity(city: CityPart, side: number): CityMesh {
  const n = city.count.length;
  let [points, faces] = [0, 0];
  // Most a building can need: two rings of walls, a smaller ring on top or two gables.
  for (const c of city.count) [points, faces] = [points + 3 * c + 8, faces + 5 * c + 4];
  const place = new Int16Array(points * 4);
  const wall = new Uint16Array(points * 2);
  const look = new Uint8Array(points * 4);
  const index = new Uint32Array(faces * 3);
  const ends = new Uint32Array(n);
  let [v, f, from] = [0, 0, 0];
  let [low, high] = [Infinity, -Infinity];
  const half = side / 2;
  const { corners } = city;
  for (let b = 0; b < n; b++) {
    const c = city.count[b]!;
    const s = shapeOf(city, b, from);
    const { e, n: no, tall, base, eave, rise, fields, floors } = s;
    low = Math.min(low, base);
    const quarter = ((Math.atan2(s.axis[1], s.axis[0]) / (Math.PI / 2)) % 1) + 1;
    const code =
      Math.min(HEIGHTS - 1, Math.round(tall * HEIGHT_STEPS)) +
      HEIGHTS * (Math.round(quarter * TURNS) % TURNS) -
      32_200;
    const point = (x: number, y: number, up: number, along: number, floor: number): number => {
      place[4 * v] = Math.round((x - half) * 4);
      place[4 * v + 1] = Math.round((half - y) * 4);
      place[4 * v + 2] = Math.round((base + up) * 10);
      place[4 * v + 3] = code;
      wall[2 * v] = Math.min(65535, Math.round(along * FACADE_STEPS));
      wall[2 * v + 1] = Math.round(floor * FACADE_STEPS);
      for (let k = 0; k < 4; k++) look[4 * v + k] = city.look[4 * b + k]!;
      return v++;
    };
    const tri = (i: number, j: number, k: number) => {
      index[f++] = i;
      index[f++] = j;
      index[f++] = k;
    };
    const first = v;
    for (let i = 0; i <= c; i++) {
      point(e[i % c]!, no[i % c]!, 0, fields[i]!, 0);
      point(e[i % c]!, no[i % c]!, eave, fields[i]!, floors);
    }
    for (let i = 0; i < c; i++) {
      const [a, a2] = [first + 2 * i, first + 2 * i + 2];
      tri(a, a2, a2 + 1);
      tri(a, a2 + 1, a + 1);
    }
    const top = (i: number) => first + 2 * (i % c) + 1;
    if (s.roof === 'flat') {
      if (c === 4 && !s.hollow) {
        tri(top(0), top(1), top(2));
        tri(top(0), top(2), top(3));
      } else
        for (const t = triangulate(corners, 2 * from, c); t.length;) {
          const [i, j, k] = t.splice(-3) as [number, number, number];
          tri(top(i), top(j), top(k));
        }
    } else if (s.roof === 'ring') {
      const inner = v;
      for (const [x, y] of upperRing(s)) point(x, y, eave + rise, 0, floors);
      for (let i = 0; i < c; i++) {
        const [a, b2] = [inner + i, inner + ((i + 1) % c)];
        tri(top(i), top(i + 1), b2);
        tri(top(i), b2, a);
        if (i > 0 && i < c - 1) tri(inner, inner + i, inner + i + 1);
      }
    } else {
      const { ridge, first: k } = s;
      const r1 = point(ridge[0], ridge[1], eave + rise, 0, floors);
      const r2 = point(ridge[2], ridge[3], eave + rise, 0, floors);
      tri(top(k + 1), top(k + 2), r2);
      tri(top(k + 1), r2, r1);
      tri(top(k + 3), top(k), r1);
      tri(top(k + 3), r1, r2);
      if (s.roof === 'hipped') {
        tri(top(k), top(k + 1), r1);
        tri(top(k + 2), top(k + 3), r2);
      } else {
        // The wall below a gable shows no windows: it stays at the seam between two fields.
        for (const [i, x, y] of [
          [k, ridge[0], ridge[1]],
          [k + 2, ridge[2], ridge[3]],
        ] as const) {
          const corner = (j: number) => point(e[j % 4]!, no[j % 4]!, eave, 0, floors);
          const [a, d] = [corner(i), corner(i + 1)];
          tri(a, d, point(x, y, eave + rise, 0, floors));
        }
      }
    }
    high = Math.max(high, base + eave + rise);
    ends[b] = f;
    from += c;
  }
  return {
    place: place.slice(0, v * 4),
    wall: wall.slice(0, v * 2),
    look: look.slice(0, v * 4),
    index: index.slice(0, f),
    heights: Float32Array.from(city.height),
    ends,
    low,
    high,
  };
}
