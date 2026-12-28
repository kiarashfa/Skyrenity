import { dice, holds, type Shape, shapeOf, upperRing } from './building-shape.ts';
import type { CityPart } from './city.ts';
import {
  CIVIC,
  type Field,
  FIELDS,
  FLATS,
  HOUSE,
  OFFICE,
  PLANS,
  ROW,
  SHED,
  SHOP,
  TOWER,
} from './facade-plan.ts';

/** What a part is made of, as the shader knows it. */
export const PAINT = 0;
export const TRIM = 1;
export const ROOF = 2;
export const OWN = 3;
export const PANE = 4;
export const FAN = 5;
export const LOUVERS = 6;
export const SOLAR = 7;
export const FACADE = 8;

/** Ways at which parts of three sizes are gone, m. */
export const PART_REACH = [1500, 750, 380] as const;
const [BIG, MIDDLE, SMALL] = [0, 1, 2] as const;
type Size = typeof BIG | typeof MIDDLE | typeof SMALL;

/** Everything that stands out of walls and roofs of the buildings in one small square. */
export interface PartsMesh {
  /** From the middle of the map square: east, up, south, m. */
  place: Float32Array<ArrayBuffer>;
  /** Fields and floors for facades, meters or shares of a surface for all others. */
  wall: Uint16Array<ArrayBuffer>;
  look: Uint8Array<ArrayBuffer>;
  /** Color or brightness, and what it is made of. */
  stuff: Uint8Array<ArrayBuffer>;
  /** Way that hides a part inside of its building, 0.1 m, and its size. */
  hide: Int8Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer>;
  /** End of the large, of the large and middle, and of all triangles in the index. */
  ends: [number, number, number];
  middle: [number, number, number];
  radius: number;
}

type P3 = [number, number, number];
type Stuff = readonly [r: number, g: number, b: number, kind: number];
const UNIT: [number, number][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

const paint = (light = 1): Stuff => [light * 128, 0, 0, PAINT];
const trim = (light = 1): Stuff => [light * 128, 0, 0, TRIM];
const own = (r: number, g: number, b: number, kind = OWN): Stuff => [r, g, b, kind];
const METAL = own(158, 161, 163);
const DARK = own(62, 64, 67);
const CURB = own(120, 118, 114);
const BRICK = own(134, 78, 60);
const AWNINGS = [
  own(142, 44, 38),
  own(36, 74, 58),
  own(38, 58, 96),
  own(196, 186, 164),
  own(70, 66, 64),
  own(176, 122, 44),
];

/** Collects the surfaces of parts. */
class Maker {
  place: number[] = [];
  wall: number[] = [];
  look: number[] = [];
  stuff: number[] = [];
  hide: number[] = [];
  index: [number[], number[], number[]] = [[], [], []];
  /** Of the building at work. */
  own: ArrayLike<number> = [];
  base = 0;
  size: Size = SMALL;
  into: P3 = [0, 0, 0];

  private readonly half: number;

  constructor(half: number) {
    this.half = half;
  }

  /** Four corners, counterclockwise as seen from outside: east, north, above the ground. */
  quad(a: P3, b: P3, c: P3, d: P3, s: Stuff, uv: [number, number][] = UNIT): void {
    const v = this.place.length / 3;
    [a, b, c, d].forEach((p, k) => {
      this.place.push(p[0] - this.half, this.base + p[2], this.half - p[1]);
      this.wall.push(Math.round(uv[k]![0] * 64), Math.round(uv[k]![1] * 64));
      this.look.push(this.own[0]!, this.own[1]!, this.own[2]!, this.own[3]!);
      this.stuff.push(s[0], s[1], s[2], s[3]);
      const [x, y, z] = this.into;
      const tenth = (m: number) => Math.max(-127, Math.min(127, Math.round(m * 10)));
      this.hide.push(tenth(x), tenth(z), tenth(-y), this.size);
    });
    this.index[this.size].push(v, v + 1, v + 2);
    if (c !== d) this.index[this.size].push(v, v + 2, v + 3);
  }

  /** A box around a place, turned by the direction u: half its length along u and across. */
  box(
    [x, y]: readonly [number, number],
    [ux, uy]: readonly [number, number],
    along: number,
    across: number,
    low: number,
    high: number,
    side: Stuff,
    top: Stuff = side,
    sides = 4,
  ): void {
    const p = ([a, c]: readonly [number, number], z: number): P3 => [
      x + ux * a * along - uy * c * across,
      y + uy * a * along + ux * c * across,
      z,
    ];
    const ring = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    for (let i = 0; i < sides; i++) {
      const [a, b] = [ring[(i + 3) % 4]!, ring[i]!];
      this.quad(p(a, low), p(b, low), p(b, high), p(a, high), side);
    }
    const [a, b, c, d] = ring.map((r) => p(r, high)) as [P3, P3, P3, P3];
    this.quad(a, b, c, d, top);
  }

  finish(): PartsMesh | null {
    const n = this.place.length / 3;
    if (!n) return null;
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let k = 0; k < this.place.length; k++) {
      const [axis, v] = [k % 3, this.place[k]!];
      box[axis] = Math.min(box[axis]!, v);
      box[axis + 3] = Math.max(box[axis + 3]!, v);
    }
    const [a, b, c] = this.index;
    return {
      place: Float32Array.from(this.place),
      wall: Uint16Array.from(this.wall),
      look: Uint8Array.from(this.look),
      stuff: Uint8Array.from(this.stuff, (v) => Math.max(0, Math.min(255, Math.round(v)))),
      hide: Int8Array.from(this.hide),
      index: Uint32Array.from(a.concat(b, c)),
      ends: [a.length, a.length + b.length, a.length + b.length + c.length],
      middle: [0, 1, 2].map((k) => (box[k]! + box[k + 3]!) / 2) as P3,
      radius: Math.hypot(box[3]! - box[0]!, box[4]! - box[1]!, box[5]! - box[2]!) / 2,
    };
  }
}

/** The outline moved outward by some meters, inward for less than 0. */
function moved(s: Shape, by: number): [number, number][] {
  const c = s.e.length;
  const normal = (i: number): [number, number] => {
    const [a, b] = [(i + c) % c, (i + c + 1) % c];
    const [dx, dy] = [s.e[b]! - s.e[a]!, s.n[b]! - s.n[a]!];
    const l = Math.hypot(dx, dy) || 1;
    return [dy / l, -dx / l];
  };
  return s.e.map((e, i) => {
    const [a, b] = [normal(i - 1), normal(i)];
    const k = by / Math.max(0.35, 1 + a[0] * b[0] + a[1] * b[1]);
    return [e + (a[0] + b[0]) * k, s.n[i]! + (a[1] + b[1]) * k];
  });
}

interface Wall {
  /** First corner, direction, outward direction, length. */
  at: [number, number];
  way: [number, number];
  out: [number, number];
  long: number;
  /** Fields at both ends. */
  from: number;
  to: number;
}

function wallsOf(s: Shape): Wall[] {
  return s.e.map((e, i) => {
    const k = (i + 1) % s.e.length;
    const [dx, dy] = [s.e[k]! - e, s.n[k]! - s.n[i]!];
    const long = Math.hypot(dx, dy) || 1e-3;
    const way: [number, number] = [dx / long, dy / long];
    const [from, to] = [s.fields[i]!, s.fields[i + 1]!];
    return { at: [e, s.n[i]!], way, out: [way[1], -way[0]], long, from, to };
  });
}

/** Middle of each field of a wall that shows `what`, with its width in meters. */
function* fieldsOf(w: Wall, row: Field[], what: Field): Generator<[x: number, wide: number]> {
  const wide = w.long / (w.to - w.from);
  if (!Number.isFinite(wide)) return;
  for (let k = Math.ceil(w.from - 0.01); k + 1 <= w.to + 0.01; k++)
    if (row[k % FIELDS] === what) yield [(k + 0.5 - w.from) * wide, wide];
}

const on = (w: Wall, x: number, out = 0): [number, number] => [
  w.at[0] + w.way[0] * x + w.out[0] * out,
  w.at[1] + w.way[1] * x + w.out[1] * out,
];
const at3 = ([x, y]: [number, number], z: number): P3 => [x, y, z];

/** A rounded upright part with few sides: pipes, tanks, masts. */
function pillar(
  m: Maker,
  [x, y]: [number, number],
  r: number,
  low: number,
  high: number,
  side: Stuff,
  sides = 6,
  tip = 0,
): void {
  const p = (k: number, z: number): P3 => {
    const a = (k / sides) * 2 * Math.PI;
    return [x + r * Math.cos(a), y + r * Math.sin(a), z];
  };
  for (let k = 0; k < sides; k++) {
    m.quad(p(k, low), p(k + 1, low), p(k + 1, high), p(k, high), side);
    const end: P3 = [x, y, high + tip];
    m.quad(p(k, high), p(k + 1, high), end, end, side);
  }
}

/** A roof with eaves over a sloped one, chimney, gutters, pipes, and panels toward the sun. */
function slopes(m: Maker, s: Shape, chance: () => number): void {
  const { eave, rise } = s;
  const high = eave + rise;
  const [over, lift] = [s.style === ROW ? 0.3 : 0.5, 0.07];
  const c = s.e.length;
  const outer = moved(s, over);
  m.size = BIG;
  m.into = [0, 0, -0.4];
  const board = (a: P3, b: P3) => {
    const down = (p: P3): P3 => [p[0], p[1], p[2] - 0.2];
    m.quad(down(a), down(b), b, a, trim(1));
  };
  if (s.roof === 'ring') {
    const upper = upperRing(s);
    const low = eave - over * 0.4 + lift;
    for (let i = 0; i < c; i++) {
      const k = (i + 1) % c;
      const [a, b] = [at3(outer[i]!, low), at3(outer[k]!, low)];
      m.quad(a, b, at3(upper[k]!, high + lift), at3(upper[i]!, high + lift), [128, 0, 0, ROOF]);
      board(a, b);
    }
  } else {
    const k = s.first;
    const corner = (i: number) => outer[(k + i) % 4]!;
    const wide = Math.hypot(s.e[1]! - s.e[0]!, s.n[1]! - s.n[0]!);
    const deep = Math.hypot(s.e[2]! - s.e[1]!, s.n[2]! - s.n[1]!);
    const steep = rise / (Math.min(wide, deep) / 2);
    const low = eave - over * steep + lift;
    const [ax, ay, bx, by] = s.ridge;
    const l = Math.hypot(bx - ax, by - ay) || 1;
    const [ux, uy] = [(bx - ax) / l, (by - ay) / l];
    const reach = s.roof === 'gabled' ? over : 0;
    const r1: P3 = [ax - ux * reach, ay - uy * reach, high + lift];
    const r2: P3 = [bx + ux * reach, by + uy * reach, high + lift];
    const [p0, p1, p2, p3] = [0, 1, 2, 3].map((i) => at3(corner(i), low)) as [P3, P3, P3, P3];
    const roof: Stuff = [128, 0, 0, ROOF];
    m.quad(p1, p2, r2, r1, roof);
    m.quad(p3, p0, r1, r2, roof);
    board(p1, p2);
    board(p3, p0);
    if (s.roof === 'hipped') {
      m.quad(p0, p1, r1, r1, roof);
      m.quad(p2, p3, r2, r2, roof);
      board(p0, p1);
      board(p2, p3);
    } else {
      for (const [a, r, b] of [
        [p0, r1, p1],
        [p2, r2, p3],
      ] as const) {
        board(a, r);
        board(r, b);
      }
      // A small window or a grille below the gable.
      if (rise > 1.3 && chance() < 0.7) {
        m.size = SMALL;
        const w = wallsOf(s)[k]!;
        const [x, z] = [w.long / 2, eave + rise * 0.3];
        const h = Math.min(0.9, rise * 0.4);
        const q = (dx: number, dz: number) => at3(on(w, x + dx, 0.05), z + dz);
        m.into = [-w.out[0] * 0.3, -w.out[1] * 0.3, 0];
        m.quad(q(-0.45, 0), q(0.45, 0), q(0.45, h), q(-0.45, h), own(1, 1, 0, PANE));
      }
    }
    // What stands on the slopes, along the ridge.
    const place = (t: number, off: number): [number, number] => [
      ax + ux * l * t - uy * off,
      ay + uy * l * t + ux * off,
    ];
    if (l > 1 && s.area > 60) {
      m.size = MIDDLE;
      m.into = [0, 0, -1.6];
      if (chance() < 0.55) {
        const t = 0.15 + 0.7 * chance();
        const off = (chance() - 0.5) * 1.6;
        const stone = chance() < 0.6 ? BRICK : paint(0.95);
        const foot = high - Math.abs(off) * steep - 0.3;
        m.box(place(t, off), [ux, uy], 0.42, 0.32, foot, high + 0.75, stone);
        m.box(place(t, off), [ux, uy], 0.5, 0.4, high + 0.75, high + 0.88, CURB, DARK);
      }
      // Panels lie on the slope that looks south.
      if (chance() < 0.16 && Math.abs(ux) > 0.45 && l > 4) {
        const side = ux > 0 ? -1 : 1;
        const [d0, d1] = [0.5, Math.min(wide, deep) / 2 - 0.5];
        const [t0, t1] = [0.12, 0.3 + 0.5 * chance()];
        const z = (d: number) => high - d * steep + 0.2;
        const p = (t: number, d: number): P3 => at3(place(t, side * d), z(d));
        const [a, b, c2, d] = [p(t0, d1), p(t1, d1), p(t1, d0), p(t0, d0)];
        const uv: [number, number][] = [
          [0, 0],
          [Math.max(1, Math.round((l * (t1 - t0)) / 1.05)), 0],
          [Math.max(1, Math.round((l * (t1 - t0)) / 1.05)), Math.max(1, Math.round(d1 - d0) / 1.7)],
          [0, Math.max(1, Math.round(d1 - d0) / 1.7)],
        ];
        if (side < 0) m.quad(a, b, c2, d, own(0, 0, 0, SOLAR), uv);
        else m.quad(b, a, d, c2, own(0, 0, 0, SOLAR), uv);
      }
      m.size = SMALL;
      m.into = [0, 0, -0.6];
      for (let j = 0; j < 2; j++) {
        const off = (chance() < 0.5 ? -1 : 1) * (0.8 + chance());
        const z = high - Math.abs(off) * steep;
        pillar(m, place(0.1 + 0.8 * chance(), off), 0.07, z - 0.1, z + 0.45, METAL, 4);
      }
    }
  }
}

/** The raised rim of a flat roof, and a cornice where the kind of building has one. */
function rim(m: Maker, s: Shape, chance: () => number): void {
  if (s.area < 25 || s.round) return;
  const { tall } = s;
  const least = [0.35, 0.6, 0.6, 0.9, 0.8, 0.35, 0.9, 1.1][s.style]!;
  const h = least * (0.8 + 0.5 * chance());
  const [outer, inner] = [moved(s, 0.05), moved(s, s.area < 60 ? -0.16 : -0.28)];
  m.size = s.area > 400 || tall > 14 ? BIG : MIDDLE;
  m.into = [0, 0, -h - 0.1];
  const c = s.e.length;
  const top = tall + h;
  const metal = s.style === SHED || s.style === TOWER;
  for (let i = 0; i < c; i++) {
    const k = (i + 1) % c;
    const [a, b, d, e] = [outer[i]!, outer[k]!, inner[k]!, inner[i]!];
    m.quad(at3(a, tall - 0.12), at3(b, tall - 0.12), at3(b, top), at3(a, top), paint(1));
    m.quad(at3(a, top), at3(b, top), at3(d, top), at3(e, top), metal ? METAL : trim(0.95));
    m.quad(at3(d, tall - 0.1), at3(e, tall - 0.1), at3(e, top), at3(d, top), paint(0.8));
  }
  const old = s.plan % 2 === 1;
  const crowned =
    (s.style === ROW && !old) ||
    (s.style === CIVIC && !old) ||
    ((s.style === FLATS || s.style === OFFICE || s.style === SHOP) && old);
  if (!crowned) return;
  const out = s.style === ROW ? 0.4 : Math.min(0.9, 0.35 + tall * 0.02);
  m.into = [0, 0, -0.1];
  for (const w of wallsOf(s)) {
    if (w.long < 2) continue;
    // Houses in a row have it on the street and to the yard only.
    if (s.style === ROW && w.long > Math.sqrt(s.area) * 1.15) continue;
    const [z0, z1, z2] = [tall - 0.45, tall - 0.12, tall + 0.18];
    m.into = [-w.out[0] * out, -w.out[1] * out, 0];
    const p = (x: number, d: number, z: number) => at3(on(w, x, d), z);
    const [l, r] = [-0.02, w.long + 0.02];
    m.quad(p(l, 0.02, z0), p(r, 0.02, z0), p(r, out, z1), p(l, out, z1), trim(0.75));
    m.quad(p(l, out, z1), p(r, out, z1), p(r, out, z2), p(l, out, z2), trim(1.05));
    m.quad(p(l, out, z2), p(r, out, z2), p(r, 0, z2), p(l, 0, z2), trim(0.95));
    for (const [x, turn] of [
      [l, 1],
      [r, -1],
    ] as const) {
      const side = [p(x, 0, z0), p(x, out, z1), p(x, out, z2), p(x, 0, z2)] as const;
      if (turn < 0) m.quad(side[0], side[1], side[2], side[3], trim(0.9));
      else m.quad(side[3], side[2], side[1], side[0], trim(0.9));
    }
  }
}

/** Machines, stairs, skylights, pipes and tanks on a flat roof. */
function rooftop(m: Maker, s: Shape, chance: () => number): void {
  if (s.area < 40 || s.round) return;
  const { tall, axis, style } = s;
  const c = s.e.length;
  const outline: number[] = [];
  let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
  const [ux, uy] = axis;
  for (let i = 0; i < c; i++) {
    const a = s.e[i]! * ux + s.n[i]! * uy;
    const b = s.n[i]! * ux - s.e[i]! * uy;
    outline.push(a, b);
    [a0, a1, b0, b1] = [Math.min(a0, a), Math.max(a1, a), Math.min(b0, b), Math.max(b1, b)];
  }
  const taken: [number, number, number, number][] = [];
  /** Finds room for something, half as long and wide as given, away from the edges. */
  const spot = (la: number, lb: number, tries = 7, edge = 0.9): [number, number] | null => {
    const [wa, wb] = [la + edge, lb + edge];
    if (a1 - a0 < 2 * wa || b1 - b0 < 2 * wb) return null;
    for (let t = 0; t < tries; t++) {
      const a = a0 + wa + chance() * (a1 - a0 - 2 * wa);
      const b = b0 + wb + chance() * (b1 - b0 - 2 * wb);
      const free = taken.every(
        ([x, y, p, q]) => Math.abs(a - x) > p + la + 0.3 || Math.abs(b - y) > q + lb + 0.3,
      );
      const inside = [-1, 1].every((i) =>
        [-1, 0, 1].every((k) => holds(outline, 0, c, a + i * wa, b + k * wb)),
      );
      if (!free || !inside) continue;
      taken.push([a, b, la, lb]);
      return [a * ux - b * uy, a * uy + b * ux];
    }
    return null;
  };
  const roomy = Math.sqrt(s.area);
  /** A house for stairs, lifts or machines. */
  const house = (la: number, lb: number, h: number, side: Stuff, size: Size) => {
    const p = spot(la, lb, 12);
    if (!p) return;
    m.size = size;
    m.into = [0, 0, -h];
    m.box(p, axis, la, lb, tall - 0.1, tall + h, side, [118, 0, 0, ROOF]);
    m.size = MIDDLE;
    m.box(p, axis, la + 0.12, lb + 0.12, tall + h, tall + h + 0.18, trim(0.9));
  };
  const unit = (k: number) => {
    const [la, lb, h] = [0.7 + 0.45 * k, 0.5 + 0.25 * k, 0.8 + 0.35 * k];
    const p = spot(la, lb);
    if (!p) return;
    m.size = k > 1.2 ? BIG : MIDDLE;
    m.into = [0, 0, -h - 0.4];
    m.box(p, axis, la * 0.9, lb * 0.85, tall - 0.1, tall + 0.25, DARK);
    const tone = 150 + 50 * chance();
    const [side, top] = [own(tone, tone, tone * 0.98, LOUVERS), own(tone, tone, tone, FAN)];
    m.box(p, axis, la, lb, tall + 0.25, tall + 0.25 + h, side, top);
  };
  const skylight = (la: number, lb: number) => {
    const p = spot(la, lb);
    if (!p) return;
    m.size = la > 2 ? MIDDLE : SMALL;
    m.into = [0, 0, -0.4];
    m.box(p, axis, la, lb, tall - 0.05, tall + 0.3, CURB, own(1, 0, 0, PANE));
  };
  const pipe = () => {
    const p = spot(0.1, 0.1, 3, 0.5);
    if (!p) return;
    m.size = SMALL;
    m.into = [0, 0, -0.9];
    pillar(m, p, 0.09, tall - 0.05, tall + 0.4 + 0.5 * chance(), METAL, 5);
  };
  const duct = () => {
    const [la, lb] = [Math.min(9, roomy * (0.12 + 0.12 * chance())), 0.32];
    const p = spot(la, lb);
    if (!p) return;
    m.size = MIDDLE;
    m.into = [0, 0, -0.9];
    m.box(p, axis, la, lb, tall + 0.25, tall + 0.8, METAL);
  };
  const stack = () => {
    const p = spot(0.45, 0.35, 5, 0.3);
    if (!p) return;
    m.size = MIDDLE;
    m.into = [0, 0, -1.7];
    const stone = chance() < 0.5 ? BRICK : paint(0.9);
    m.box(p, axis, 0.45, 0.32, tall - 0.1, tall + 1.3 + 0.5 * chance(), stone, DARK);
  };
  const tank = () => {
    const p = spot(1.9, 1.9, 10);
    if (!p) return;
    m.size = BIG;
    m.into = [0, 0, -7];
    for (const [i, k] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const)
      m.box([p[0] + i * 1.1, p[1] + k * 1.1], [1, 0], 0.09, 0.09, tall, tall + 2.4, DARK);
    m.box(p, [1, 0], 1.5, 1.5, tall + 2.3, tall + 2.5, DARK);
    pillar(m, p, 1.6, tall + 2.5, tall + 5.4, own(98, 84, 70), 9, 1.0);
  };
  const mast = (h: number) => {
    const p = spot(0.3, 0.3, 6);
    if (!p) return;
    m.size = BIG;
    m.into = [0, 0, -10];
    pillar(m, p, 0.16, tall, tall + h, own(206, 204, 200), 5, 0.5);
    m.box(p, axis, 0.9, 0.05, tall + h * 0.7, tall + h * 0.7 + 0.1, METAL);
  };
  const many = (n: number, make: (k: number) => void) => {
    for (let k = 0; k < n; k++) make(k);
  };
  const share = (area: number, most: number) =>
    Math.min(most, Math.round((s.area / area) * (0.6 + 0.8 * chance())));

  if (style === ROW || style === HOUSE) {
    if (s.area > 90 && chance() < 0.3) house(1.1, 0.8, 2.0, paint(0.95), MIDDLE);
    many(chance() < 0.6 ? 1 + Math.floor(chance() * 2) : 0, () => skylight(0.6, 0.45));
    if (chance() < 0.5) stack();
    many(2, pipe);
    if (chance() < 0.12) solar(m, s, spot, chance);
  } else if (style === FLATS) {
    if (s.area > 130) house(1.7, 1.2, 2.3, paint(0.95), BIG);
    if (tall > 14) house(1.5, 1.3, 3.1, paint(0.9), BIG);
    many(share(110, 4), () => skylight(0.8, 0.55));
    many(share(150, 6), () => unit(0.4 + 0.5 * chance()));
    many(share(120, 3), stack);
    many(share(60, 6), pipe);
    if (tall > 12 && s.plan % 2 && chance() < 0.3) tank();
    if (chance() < 0.12) solar(m, s, spot, chance);
  } else if (style === OFFICE || style === TOWER) {
    const [la, lb] = [(a1 - a0) * (0.14 + 0.1 * chance()), (b1 - b0) * (0.14 + 0.1 * chance())];
    if (s.area > 160) {
      const h = Math.min(6.5, 2.6 + tall * 0.035);
      const side = chance() < 0.5 ? paint(0.9) : own(128, 131, 134, LOUVERS);
      house(Math.min(14, la), Math.min(11, lb), h, side, BIG);
    }
    if (s.area > 500) house(Math.min(7, la * 0.6), Math.min(5, lb * 0.6), 2.8, METAL, BIG);
    many(share(150, 10), () => unit(0.8 + 1.4 * chance()));
    many(share(260, 5), duct);
    many(share(180, 5), pipe);
    if (tall > 16 && tall < 70 && s.plan % 2 && chance() < 0.35) tank();
    if (tall > 45 && chance() < 0.5) mast(6 + chance() * 9);
  } else if (style === SHOP) {
    many(Math.max(1, share(170, 16)), () => unit(0.8 + 1.1 * chance()));
    many(share(420, 6), duct);
    many(share(240, 12), () => skylight(1.1, 0.7));
    many(share(160, 6), pipe);
    if (chance() < 0.15) solar(m, s, spot, chance);
  } else if (style === SHED) {
    many(share(230, 14), () => skylight(Math.min(3.2, roomy * 0.14), 0.6));
    many(share(400, 8), () => {
      const p = spot(0.6, 0.6);
      if (!p) return;
      m.size = MIDDLE;
      m.into = [0, 0, -1.2];
      pillar(m, p, 0.5, tall - 0.1, tall + 0.8, METAL, 8, 0.25);
    });
    many(share(900, 5), () => unit(1 + chance()));
    if (s.area > 900 && chance() < 0.2) solar(m, s, spot, chance);
  } else {
    if (s.area > 300) house(2.2, 1.6, 2.6, paint(0.95), BIG);
    many(share(230, 8), () => unit(0.7 + chance()));
    many(share(200, 6), () => skylight(1.2, 0.8));
    many(share(200, 5), pipe);
    if (chance() < 0.25) solar(m, s, spot, chance);
  }
}

/** Rows of panels on a flat roof, tilted a little to the south. */
function solar(
  m: Maker,
  s: Shape,
  spot: (la: number, lb: number, tries?: number) => [number, number] | null,
  chance: () => number,
): void {
  const { axis, tall } = s;
  const rows = Math.min(8, 1 + Math.floor(s.area / 120));
  const long = Math.min(8, Math.sqrt(s.area) * 0.22) * (0.8 + 0.4 * chance());
  for (let k = 0; k < rows; k++) {
    const p = spot(long, 0.9, 9);
    if (!p) continue;
    m.size = MIDDLE;
    m.into = [0, 0, -0.9];
    // The side across the row that looks more to the south is the lower one.
    const [ux, uy] = axis[0] > 0 ? axis : [-axis[0], -axis[1]];
    const q = (a: number, b: number, z: number): P3 => [
      p[0] + ux * a * long - uy * b * 0.8,
      p[1] + uy * a * long + ux * b * 0.8,
      tall + z,
    ];
    const n = Math.max(1, Math.round((2 * long) / 1.05));
    const uv: [number, number][] = [
      [0, 0],
      [n, 0],
      [n, 1],
      [0, 1],
    ];
    m.quad(q(-1, -1, 0.2), q(1, -1, 0.2), q(1, 1, 0.65), q(-1, 1, 0.65), own(0, 0, 0, SOLAR), uv);
    m.quad(q(1, 1, 0), q(-1, 1, 0), q(-1, 1, 0.65), q(1, 1, 0.65), DARK);
  }
}

/** Bay windows over all upper floors. */
function bays(m: Maker, s: Shape, w: Wall): void {
  const plan = PLANS[s.plan]!;
  const floors = Math.round(s.floors);
  if (floors < 2) return;
  const each = (s.eave * plan.floor) / (plan.first + (floors - 1) * plan.floor);
  const low = s.eave - each * (floors - 1);
  for (const [x, wide] of fieldsOf(w, plan.upper, 'bay')) {
    if (wide < 2.7) continue;
    const [half, front, deep] = [Math.min(1.45, wide * 0.4), Math.min(0.85, wide * 0.24), 0.85];
    m.size = MIDDLE;
    m.into = [-w.out[0] * deep, -w.out[1] * deep, 0];
    const ring: [number, number][] = [
      on(w, x - half, 0),
      on(w, x - front, deep),
      on(w, x + front, deep),
      on(w, x + half, 0),
    ];
    const roof = s.eave - 0.35;
    for (let i = 0; i < 3; i++) {
      const [a, b] = [ring[i]!, ring[i + 1]!];
      m.quad(at3(a, low - 0.25), at3(b, low - 0.25), at3(b, roof), at3(a, roof), paint(1));
      // Windows lie a hand's breadth before the wall of the bay.
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l = Math.hypot(dx, dy);
      const [ox, oy] = [(dy / l) * 0.03, (-dx / l) * 0.03];
      const half_ = Math.min(l / 2 - 0.12, 0.62);
      m.size = MIDDLE;
      for (let f = 0; f < floors - 1; f++) {
        const z = low + f * each;
        const q = (t: number, h: number): P3 => [
          a[0] + dx * t + ox,
          a[1] + dy * t + oy,
          z + h * each,
        ];
        const [t0, t1] = [0.5 - half_ / l, 0.5 + half_ / l];
        m.quad(q(t0, 0.2), q(t1, 0.2), q(t1, 0.82), q(t0, 0.82), own(1, i === 1 ? 0 : 1, 0, PANE));
        if (f === floors - 2) continue;
        const [c0, c1] = [q(0, 0.96), q(1, 0.96)];
        const [d0, d1] = [q(0, 1.04), q(1, 1.04)];
        m.quad(c0, c1, d1, d0, trim(1.05));
      }
      m.quad(at3(a, roof - 0.18), at3(b, roof - 0.18), at3(b, roof), at3(a, roof), trim(1.05));
    }
    const [a, b, c, d] = ring as [
      [number, number],
      [number, number],
      [number, number],
      [number, number],
    ];
    m.quad(at3(a, roof), at3(b, roof), at3(c, roof), at3(d, roof), trim(0.9));
    m.quad(
      at3(d, low - 0.25),
      at3(c, low - 0.25),
      at3(b, low - 0.25),
      at3(a, low - 0.25),
      paint(0.6),
    );
  }
}

/** Balconies, doors with roofs and steps, awnings, stairs outside of old houses. */
function walls(m: Maker, s: Shape, chance: () => number): void {
  if (s.round && s.style === SHED) return;
  const plan = PLANS[s.plan]!;
  const floors = Math.max(1, Math.round(s.floors));
  const each =
    floors > 1 ? (s.eave * plan.floor) / (plan.first + (floors - 1) * plan.floor) : plan.floor;
  const low = s.eave - each * (floors - 1);
  const narrow = Math.sqrt(s.area) * 1.15;
  // One door has a roof, the others are plain.
  let entrances = 0;
  for (const w of wallsOf(s)) {
    if (w.long < 2.4) continue;
    const push = (d: number): void => {
      m.into = [-w.out[0] * d, -w.out[1] * d, 0];
    };
    /** A box on the wall, open to it: from x to x, out from the wall, from height to height. */
    const block = (x0: number, x1: number, d: number, z0: number, z1: number, s_: Stuff) =>
      m.box(on(w, (x0 + x1) / 2, d / 2), w.way, (x1 - x0) / 2, d / 2, z0, z1, s_, s_, 3);
    if (s.style === ROW && w.long <= narrow) bays(m, s, w);
    if (s.style === FLATS && floors <= 14) {
      for (const [x, wide] of fieldsOf(w, plan.upper, 'balcony')) {
        for (let f = 0; f < floors - 1; f++) {
          const z = low + f * each;
          const h = wide * 0.4;
          m.size = MIDDLE;
          push(1.4);
          block(x - h, x + h, 1.35, z - 0.05, z + 0.13, trim(0.95));
          m.size = SMALL;
          const glass = s.seed % 3 === 0;
          const rail = (a: [number, number], b: [number, number]) =>
            m.quad(
              at3(a, z + 0.16),
              at3(b, z + 0.16),
              at3(b, z + 1.1),
              at3(a, z + 1.1),
              glass ? own(1, 2, 0, PANE) : paint(0.92),
            );
          const [p, q, r, t] = [
            on(w, x - h, 0),
            on(w, x - h, 1.35),
            on(w, x + h, 1.35),
            on(w, x + h, 0),
          ];
          rail(p, q);
          rail(q, r);
          rail(r, t);
          // The inner side, for those who look down on it.
          rail(r, q);
        }
      }
      // Iron stairs on the front of old houses of brick.
      if (s.plan % 2 && floors > 2 && w.long > 6 && w.long < 30 && chance() < 0.45) {
        const x = w.long * (0.3 + 0.4 * chance());
        m.size = MIDDLE;
        push(1.1);
        for (let f = 0; f < floors - 1; f++) {
          const z = low + f * each;
          block(x - 1.6, x + 1.6, 1.0, z - 0.04, z + 0.04, DARK);
          const bar = (h: number) => {
            const [a, b] = [on(w, x - 1.6, 1.0), on(w, x + 1.6, 1.0)];
            m.quad(at3(a, z + h), at3(b, z + h), at3(b, z + h + 0.07), at3(a, z + h + 0.07), DARK);
          };
          bar(0.45);
          bar(0.95);
          if (f === floors - 2) continue;
          const [a, b] = f % 2 ? [x - 1.2, x + 1.0] : [x + 1.2, x - 1.0];
          const p = (t: number, d: number, h: number) =>
            at3(on(w, a + (b - a) * t, d), z + t * each + h);
          const flight = [p(0, 0.45, 0), p(1, 0.45, 0), p(1, 0.95, 0), p(0, 0.95, 0)] as const;
          if (b < a) m.quad(flight[0], flight[1], flight[2], flight[3], DARK);
          else m.quad(flight[3], flight[2], flight[1], flight[0], DARK);
          m.quad(p(0, 1.0, 0), p(1, 1.0, 0), p(1, 1.0, 0.16), p(0, 1.0, 0.16), DARK);
          m.quad(p(1, 1.0, 0), p(0, 1.0, 0), p(0, 1.0, 0.16), p(1, 1.0, 0.16), DARK);
        }
      }
    }
    if (low < 2.4) continue;
    for (const [x, wide] of fieldsOf(w, plan.lower, 'door')) {
      if (s.style === ROW ? w.long > narrow : s.style !== SHOP && entrances > 0) continue;
      entrances++;
      const grand =
        s.style === OFFICE || s.style === TOWER || s.style === CIVIC || s.style === FLATS;
      const half = grand ? wide * 0.46 : 0.95;
      const [deep, z] = [grand ? 1.8 : 1.1, Math.min(low - 0.25, grand ? 3.2 : 2.45)];
      push(deep);
      m.size = grand ? MIDDLE : SMALL;
      if (s.style === HOUSE && s.roof !== 'flat') {
        // A small roof on two posts.
        const q = (dx: number, d: number, h: number) => at3(on(w, x + dx, d), z + h);
        const [a, b] = [q(-half, deep + 0.15, 0), q(half, deep + 0.15, 0)];
        m.quad(a, b, q(half, 0, 0.45), q(-half, 0, 0.45), [128, 0, 0, ROOF]);
        m.quad(q(-half, deep + 0.15, -0.14), q(half, deep + 0.15, -0.14), b, a, trim(1.05));
        for (const d of [-0.85, 0.85]) {
          const p = on(w, x + d * half, deep);
          m.box(p, w.way, 0.06, 0.06, 0, z, trim(1));
        }
      } else if (s.style !== ROW && s.style !== SHED)
        block(x - half, x + half, deep, z, z + 0.22, grand ? METAL : trim(1));
      if (s.style === HOUSE || s.style === CIVIC || s.style === ROW) {
        push(1.2);
        m.size = SMALL;
        const steps = s.style === ROW ? 3 : 1;
        for (let k = 0; k < steps; k++)
          block(x - 0.8, x + 0.8, 1.0 - k * 0.32, k * 0.15 - 0.4, (k + 1) * 0.15, CURB);
      }
    }
    if (s.style === SHOP) {
      for (const [x, wide] of fieldsOf(w, plan.lower, 'shop')) {
        if (chance() < 0.45) continue;
        const color = AWNINGS[Math.floor(chance() * AWNINGS.length)]!;
        const half = wide / 2 - 0.3;
        const z = Math.min(low - 0.15, 3.0);
        const q = (dx: number, d: number, h: number) => at3(on(w, x + dx, d), z + h);
        push(1.3);
        m.size = MIDDLE;
        m.quad(q(-half, 1.25, -0.55), q(half, 1.25, -0.55), q(half, 0, 0), q(-half, 0, 0), color);
        m.quad(
          q(-half, 1.25, -0.8),
          q(half, 1.25, -0.8),
          q(half, 1.25, -0.55),
          q(-half, 1.25, -0.55),
          color,
        );
      }
    }
    if (s.style === SHED && s.plan % 2) {
      for (const [x] of fieldsOf(w, plan.lower, 'garage')) {
        push(1.4);
        m.size = SMALL;
        block(x - 2, x + 2, 1.3, Math.min(low - 0.3, 4.0), Math.min(low - 0.3, 4.0) + 0.14, METAL);
      }
    }
  }
}

/** Columns and a gable in front of some of the grander houses. */
function portico(m: Maker, s: Shape, chance: () => number): void {
  if (s.style !== CIVIC || s.plan % 2 || s.area < 250 || chance() > 0.45) return;
  const w = wallsOf(s).reduce((a, b) => (b.long > a.long ? b : a));
  const half = Math.min(8, w.long * 0.3);
  const [deep, high] = [3.2, Math.min(s.eave * 0.8, 9)];
  const x = w.long / 2;
  m.size = BIG;
  m.into = [-w.out[0] * deep, -w.out[1] * deep, 0];
  const n = Math.max(4, 2 * Math.round(half / 2.4));
  for (let k = 0; k < n; k++) {
    const p = on(w, x - half + 0.5 + (k * (2 * half - 1)) / (n - 1), deep - 0.5);
    pillar(m, p, 0.34, 0, high, trim(1.05), 8);
  }
  m.box(on(w, x, deep / 2), w.way, half, deep / 2, high, high + 0.9, trim(1));
  const q = (dx: number, d: number, z: number) => at3(on(w, x + dx, d), high + 0.9 + z);
  const [top, back] = [half * 0.32, q(0, 0, half * 0.32)];
  const front = q(0, deep + 0.2, top);
  m.quad(q(-half, deep + 0.05, 0), q(half, deep + 0.05, 0), front, front, trim(0.95));
  m.quad(q(half, deep + 0.2, 0), q(half, 0, 0), back, front, [128, 0, 0, ROOF]);
  m.quad(q(-half, 0, 0), q(-half, deep + 0.2, 0), front, back, [128, 0, 0, ROOF]);
  m.box(on(w, x, deep / 2 + 0.6), w.way, half + 0.4, deep / 2 + 0.6, -0.5, 0.35, CURB);
}

/**
 * Parts of all buildings whose first corner lies in one of the squares that a map square is cut into.
 * `side` is the edge length of the map square, m; `cuts` how many small ones fit along it.
 */
export function buildParts(
  city: CityPart,
  side: number,
  cuts: number,
  column: number,
  row: number,
): PartsMesh | null {
  const m = new Maker(side / 2);
  let from = 0;
  for (let b = 0; b < city.count.length; b++) {
    const first = from;
    from += city.count[b]!;
    const cell = (v: number) => Math.max(0, Math.min(cuts - 1, Math.floor((v / side) * cuts)));
    if (cell(city.corners[2 * first]!) !== column) continue;
    if (cuts - 1 - cell(city.corners[2 * first + 1]!) !== row) continue;
    const s = shapeOf(city, b, first);
    const chance = dice(s.seed ^ 0x5bd1e995);
    m.own = city.look.subarray(4 * b, 4 * b + 4);
    m.base = s.base;
    if (s.roof === 'flat') {
      rim(m, s, chance);
      rooftop(m, s, chance);
    } else slopes(m, s, chance);
    if (s.tall > 2.6) walls(m, s, chance);
    portico(m, s, chance);
  }
  return m.finish();
}
