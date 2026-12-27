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
  /** x and z from the middle of the square in 0.25 m, height above the sea and of the building in 0.1 m. */
  place: Int16Array<ArrayBuffer>;
  /** Way along the wall and height above the ground, in 0.1 m. */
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

/** Whether a place lies inside of an outline. */
function holds(p: ArrayLike<number>, from: number, n: number, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = [p[from + 2 * i]!, p[from + 2 * i + 1]!];
    const [xj, yj] = [p[from + 2 * j]!, p[from + 2 * j + 1]!];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Walls and roofs. `side` is the edge length of the square, m. */
export function buildCity(city: CityPart, side: number): CityMesh {
  const n = city.count.length;
  let [points, faces] = [0, 0];
  // Most a building can need: two rings of walls, a smaller ring on top.
  for (const c of city.count) [points, faces] = [points + 3 * c + 4, faces + 5 * c + 4];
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
    const tall = city.height[b]!;
    const base = city.base[b]!;
    low = Math.min(low, base);
    const point = (e: number, north: number, up: number, along: number): number => {
      place[4 * v] = Math.round((e - half) * 4);
      place[4 * v + 1] = Math.round((half - north) * 4);
      place[4 * v + 2] = Math.round((base + up) * 10);
      place[4 * v + 3] = Math.round(tall * 10);
      wall[2 * v] = Math.min(65535, Math.round(along * 10));
      wall[2 * v + 1] = Math.round(up * 10);
      for (let k = 0; k < 4; k++) look[4 * v + k] = city.look[4 * b + k]!;
      return v++;
    };
    const tri = (i: number, j: number, k: number) => {
      index[f++] = i;
      index[f++] = j;
      index[f++] = k;
    };
    const e = (i: number) => corners[2 * (from + (i % c))]!;
    const no = (i: number) => corners[2 * (from + (i % c)) + 1]!;
    let area = 0;
    let round = 0;
    let [mx, my] = [0, 0];
    for (let i = 0; i < c; i++) {
      area += (e(i) * no(i + 1) - e(i + 1) * no(i)) / 2;
      round += Math.hypot(e(i + 1) - e(i), no(i + 1) - no(i));
      mx += e(i) / c;
      my += no(i) / c;
    }
    let hollow = false;
    for (let i = 0; i < c; i++) {
      const t =
        (e(i + 1) - e(i)) * (no(i + 2) - no(i + 1)) - (no(i + 1) - no(i)) * (e(i + 2) - e(i + 1));
      if (t < -2) hollow = true;
    }
    const kind = (city.look[4 * b + 3]! >> 3) & 3;
    // On an outline with a corner turned in, the inner ring has to stay inside of it.
    const pitched = kind > 0 && c <= 14 && (!hollow || holds(corners, 2 * from, c, mx, my));
    // How far a slope of the roof runs: half the narrow side of a rectangle of this size.
    const run = Math.min(9, (round / 2 - Math.sqrt(Math.max(0, (round / 2) ** 2 - 4 * area))) / 4);
    const rise = pitched ? Math.min(3.2, run * 0.5, tall * 0.4) : 0;
    const eave = tall - rise * 0.65;
    const first = v;
    let along = 0;
    for (let i = 0; i <= c; i++) {
      point(e(i), no(i), 0, along);
      point(e(i), no(i), eave, along);
      along += Math.hypot(e(i + 1) - e(i), no(i + 1) - no(i));
    }
    for (let i = 0; i < c; i++) {
      const [a, a2] = [first + 2 * i, first + 2 * i + 2];
      tri(a, a2, a2 + 1);
      tri(a, a2 + 1, a + 1);
    }
    const top = (i: number) => first + 2 * (i % c) + 1;
    if (!pitched) {
      if (c === 4 && !hollow) {
        tri(top(0), top(1), top(2));
        tri(top(0), top(2), top(3));
      } else
        for (const t = triangulate(corners, 2 * from, c); t.length;) {
          const [i, j, k] = t.splice(-3) as [number, number, number];
          tri(top(i), top(j), top(k));
        }
    } else if (c === 4 && !hollow) {
      // A ridge between the middles of the short sides; on a hipped roof it starts farther in.
      const long = Math.hypot(e(1) - e(0), no(1) - no(0)) + Math.hypot(e(3) - e(2), no(3) - no(2));
      const wide = Math.hypot(e(2) - e(1), no(2) - no(1)) + Math.hypot(e(0) - e(3), no(0) - no(3));
      const s = long >= wide ? 1 : 0;
      const [ax, ay] = [(e(s) + e(s + 1)) / 2, (no(s) + no(s + 1)) / 2];
      const [bx, by] = [(e(s + 2) + e(s + 3)) / 2, (no(s + 2) + no(s + 3)) / 2];
      const length = Math.hypot(bx - ax, by - ay) || 1;
      const k = kind === 1 ? Math.min(0.49, run / length) : 0;
      const r1 = point(ax + (bx - ax) * k, ay + (by - ay) * k, eave + rise, 0);
      const r2 = point(bx + (ax - bx) * k, by + (ay - by) * k, eave + rise, 0);
      tri(top(s), top(s + 1), r1);
      tri(top(s + 1), top(s + 2), r2);
      tri(top(s + 1), r2, r1);
      tri(top(s + 2), top(s + 3), r2);
      tri(top(s + 3), top(s), r1);
      tri(top(s + 3), r1, r2);
    } else {
      // The ridge runs along the longest wall, in the middle of the box around the house.
      let [ux, uy, longest] = [1, 0, 0];
      for (let i = 0; i < c; i++) {
        const [dx, dy] = [e(i + 1) - e(i), no(i + 1) - no(i)];
        const long = Math.hypot(dx, dy);
        if (long > longest) [ux, uy, longest] = [dx / long, dy / long, long];
      }
      let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let i = 0; i < c; i++) {
        const [s, t] = [e(i) * ux + no(i) * uy, no(i) * ux - e(i) * uy];
        [a0, a1, b0, b1] = [Math.min(a0, s), Math.max(a1, s), Math.min(b0, t), Math.max(b1, t)];
      }
      if (b1 - b0 > a1 - a0) {
        [ux, uy, a0, a1, b0, b1] = [-uy, ux, b0, b1, -a1, -a0];
      }
      const [sm, tm] = [(a0 + a1) / 2, (b0 + b1) / 2];
      const along2 = Math.max(0.05, 1 - (0.9 * (b1 - b0)) / Math.max(1, a1 - a0));
      const inner = v;
      for (let i = 0; i < c; i++) {
        const s = sm + (e(i) * ux + no(i) * uy - sm) * along2;
        const t = tm + (no(i) * ux - e(i) * uy - tm) * 0.05;
        point(s * ux - t * uy, s * uy + t * ux, eave + rise, 0);
      }
      for (let i = 0; i < c; i++) {
        const [a, b2] = [inner + i, inner + ((i + 1) % c)];
        tri(top(i), top(i + 1), b2);
        tri(top(i), b2, a);
        if (i > 0 && i < c - 1) tri(inner, inner + i, inner + i + 1);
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
