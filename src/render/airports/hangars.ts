import * as THREE from 'three';
import { lampAt } from '../../world/apron-light.ts';
import { triangulate } from '../../world/city.ts';
import {
  type Door,
  FUEL,
  type Hangar,
  type HangarField,
  type Housed,
  housed,
  openHangar,
} from '../../world/hangars.ts';
import { luck } from '../../world/service.ts';
import type { Corner, Wall } from '../../world/terminals.ts';
import { Builder, type Color, type P3 } from './builder.ts';
import {
  BIG,
  CONCRETE,
  FOLD,
  HANGAR_FRAGMENT,
  HANGAR_VERTEX,
  INSIDE,
  LAMP,
  METAL,
  PANE,
  PLAIN,
  ROOF,
  SIGN,
  SLIDE,
  TANK,
} from './hangar-shaders.ts';

const WALLS: readonly Color[] = [
  [222, 221, 214],
  [206, 200, 184],
  [190, 194, 194],
  [214, 208, 196],
  [176, 184, 178],
  [200, 188, 166],
  [230, 230, 226],
];
const TRIMS: readonly Color[] = [
  [52, 84, 122],
  [96, 98, 100],
  [116, 52, 42],
  [46, 86, 70],
  [214, 214, 208],
  [70, 72, 76],
];
const ROOFS: readonly Color[] = [
  [198, 200, 198],
  [176, 178, 176],
  [210, 206, 196],
  [150, 156, 158],
  [160, 148, 138],
];
const WHITE: Color = [232, 232, 228];
const STEEL: Color = [126, 130, 134];
const DARK: Color = [38, 40, 43];
const YELLOW: Color = [226, 170, 28];
const RED: Color = [186, 36, 28];
const STONE: Color = [158, 154, 146];

const pickOf = <T>(list: readonly T[], share: number): T =>
  list[Math.min(list.length - 1, Math.floor(share * list.length))]!;

/** Letters and boards in one picture: signs of 64 pixels, then rows for the boards. */
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-';
const BOARDS = ['AVGAS 100LL', 'SELF SERVE', 'NO SMOKING', 'FUEL'] as const;
const PICTURE = { wide: 1024, high: 512, cell: 64, across: 16, first: 192 } as const;

function signs(): THREE.CanvasTexture {
  const { wide, high, cell, across, first } = PICTURE;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [wide, high];
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, wide, high);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const face = "'Hanken Grotesk', Arial, sans-serif";
  c.font = `700 62px ${face}`;
  [...GLYPHS].forEach((g, k) =>
    c.fillText(g, ((k % across) + 0.5) * cell, (Math.floor(k / across) + 0.5) * cell + 4),
  );
  c.font = `700 70px ${face}`;
  BOARDS.forEach((b, k) => c.fillText(b, wide / 4, first + (k + 0.5) * 80 + 5, wide / 2 - 24));
  const t = new THREE.CanvasTexture(canvas);
  t.anisotropy = 8;
  return t;
}
const area = (x: number, y: number, w: number, h: number): Corner[] => {
  const { wide, high } = PICTURE;
  return [
    [x / wide, 1 - (y + h) / high],
    [(x + w) / wide, 1 - (y + h) / high],
    [(x + w) / wide, 1 - y / high],
    [x / wide, 1 - y / high],
  ];
};
const glyph = (g: string): Corner[] => {
  const k = GLYPHS.indexOf(g);
  const { cell, across } = PICTURE;
  // Letters are narrower than their square.
  return area((k % across) * cell + 8, Math.floor(k / across) * cell, cell - 16, cell);
};
const board = (name: (typeof BOARDS)[number]): Corner[] =>
  area(0, PICTURE.first + BOARDS.indexOf(name) * 80, PICTURE.wide / 2, 80);

/** Draws one hangar. */
class Raiser {
  constructor(
    private readonly b: Builder,
    private readonly h: Hangar,
    private readonly name: string,
  ) {}

  /** A face on a wall from s0 to s1, moved outward; the tops may differ. */
  private face(
    w: Wall,
    [s0, s1]: readonly [number, number],
    off: number,
    z: readonly [number, number, number, number],
    color: Color,
    kind: number,
    [high, id]: readonly [number, number] = [0, 0],
    from = 0,
    uv?: readonly Corner[],
  ): void {
    const at = (s: number, up: number): P3 => [
      w.a[0] + w.along[0] * s + w.out[0] * off,
      w.a[1] + w.along[1] * s + w.out[1] * off,
      up,
    ];
    const { floor } = this.h.hall;
    // Doors count from their own corner.
    const door = kind === SLIDE || kind === FOLD || kind === BIG;
    const [x, y] = door ? [from, z[0]] : [0, floor];
    this.b.quad(
      [at(s0, z[0]), at(s1, z[1]), at(s1, z[2]), at(s0, z[3])],
      [w.out[0], w.out[1], 0],
      ...([color, kind] as const),
      [
        [s0 - x, z[0] - y, high, id],
        [s1 - x, z[1] - y, high, id],
        [s1 - x, z[2] - y, high, id],
        [s0 - x, z[3] - y, high, id],
      ],
      uv,
    );
  }
  /** A flat or upright face between two places of a wall, going inward: jambs, ceilings, floors. */
  private inward(p: readonly P3[], n: P3, color: Color, kind: number, deep: number): void {
    this.b.quad(p, n, color, kind, [
      [0, 0, 0, 0],
      [1, 0, 0, 0],
      [1, 1, deep, 0],
      [0, 1, deep, 0],
    ]);
  }

  raise(): void {
    const { hall, walls, doors, roof } = this.h;
    const own = this.h.luck;
    const color = pickOf(WALLS, (own * 7) % 1);
    const trim = pickOf(TRIMS, (own * 13) % 1);
    const g = hall.gable.map((v) => v / 10);
    const turn = ((g[4] ?? 0) * Math.PI) / 180;
    const beside = (p: Corner) =>
      g.length ? (p[1] - g[1]!) * Math.cos(turn) - (p[0] - g[0]!) * Math.sin(turn) : 1;
    walls.forEach((w, k) => {
      if (!w) return;
      const here = doors.filter((d) => d.wall === w).sort((p, q) => p.from - q.from);
      const cuts = [0, w.length, ...here.flatMap((d) => [d.from, d.to])];
      // The ridge meets this wall somewhere.
      const [u, v] = [beside(w.a), beside(w.b)];
      if (u * v < 0) cuts.push((w.length * u) / (u - v));
      cuts.sort((p, q) => p - q);
      const top = (s: number) => roof(w.a[0] + w.along[0] * s, w.a[1] + w.along[1] * s);
      for (let i = 1; i < cuts.length; i++) {
        const [s0, s1] = [cuts[i - 1]!, cuts[i]!];
        if (s1 - s0 < 0.01) continue;
        const d = here.find((q) => q.from <= s0 + 0.005 && q.to >= s1 - 0.005);
        const tops = [top(s1), top(s0)] as const;
        if (d) {
          const high = d.floor + d.high;
          this.face(w, [s0, s1], 0, [high, high, ...tops], color, METAL, [0, own]);
          this.face(w, [s0, s1], 0, [hall.foot, hall.foot, d.floor, d.floor], STONE, CONCRETE);
        } else this.face(w, [s0, s1], 0, [hall.foot, hall.foot, ...tops], color, METAL, [0, own]);
      }
      for (const d of here) this.door(d, color, trim);
      if (!here.length && hall.kind === 2 && w.length > 12) {
        // Light bands below the eaves, and a door for people.
        const z = Math.min(top(0), top(w.length));
        if (own > 0.35)
          this.face(
            w,
            [1.2, w.length - 1.2],
            0.05,
            [z - 1.7, z - 1.7, z - 0.6, z - 0.6],
            WHITE,
            PANE,
            [1.1, luck(k, 8)],
          );
        this.small(w, w.length * (0.2 + 0.6 * luck(k, 9)), trim);
      }
    });
    this.cover(pickOf(ROOFS, (own * 29) % 1), trim);
  }

  /** A door for people, with a lamp above it. */
  private small(w: Wall, s: number, color: Color): void {
    const { floor } = this.h.hall;
    this.b.box(w, s, 0.03, 1.1, 0.1, floor - 0.3, floor + 2.2, floor, DARK);
    this.b.box(w, s, 0.06, 0.92, 0.1, floor - 0.3, floor + 2.1, floor, color);
    this.b.box(w, s, 0.12, 0.3, 0.24, floor + 2.4, floor + 2.56, floor, WHITE, LAMP);
  }

  private door(d: Door, color: Color, trim: Color): void {
    const { b, h } = this;
    const { wall: w, from, to, floor, high } = d;
    const top = floor + high;
    const wide = to - from;
    const back = d.large ? 0.35 : 0.22;
    const own = this.h.luck;
    const leaf: Color = (own * 5) % 1 < 0.55 ? pickOf(WALLS, (own * 7 + 0.31) % 1) : trim;
    const kind = d.large ? BIG : (own * 3) % 1 < 0.5 ? SLIDE : FOLD;
    const at = (s: number, off: number, z: number): P3 => [
      w.a[0] + w.along[0] * s + w.out[0] * off,
      w.a[1] + w.along[1] * s + w.out[1] * off,
      z,
    ];
    const along: P3 = [w.along[0], w.along[1], 0];
    const less: P3 = [-w.along[0], -w.along[1], 0];
    // Jambs and the lower side of the beam.
    this.inward(
      [at(from, 0, floor), at(from, -back, floor), at(from, -back, top), at(from, 0, top)],
      along,
      color,
      PLAIN,
      0,
    );
    this.inward(
      [at(to, 0, floor), at(to, -back, floor), at(to, -back, top), at(to, 0, top)],
      less,
      color,
      PLAIN,
      0,
    );
    this.inward(
      [at(from, 0, top), at(to, 0, top), at(to, -back, top), at(from, -back, top)],
      [0, 0, -1],
      DARK,
      PLAIN,
      0,
    );
    this.inward(
      [at(from, 0.02, floor), at(to, 0.02, floor), at(to, -back, floor), at(from, -back, floor)],
      [0, 0, 1],
      STONE,
      CONCRETE,
      0,
    );
    // The rail or the beam above it.
    b.box(
      w,
      (from + to) / 2,
      0.1,
      wide + 0.5,
      0.2,
      top - 0.02,
      top + (d.large ? 0.55 : 0.3),
      h.hall.floor,
      trim,
    );
    const flat = (s0: number, s1: number, off: number) =>
      this.face(w, [s0, s1], off, [floor, floor, top, top], leaf, kind, [wide, d.luck], from);
    if (d.open === 'no') flat(from, to, -back);
    else if (d.open === 'folded') {
      // Two halves hang below the beam.
      const half = high * 0.47;
      const low = top - 0.55;
      const [p, q] = [at(from, 0.12, top - 0.05), at(to, 0.12, top - 0.05)];
      const [r, s] = [at(to, half, low + 0.2), at(from, half, low + 0.2)];
      const wall = [
        [0, high, wide, d.luck],
        [wide, high, wide, d.luck],
        [wide, high / 2, wide, d.luck],
        [0, high / 2, wide, d.luck],
      ];
      b.quad([p, q, r, s], [0, 0, 1], leaf, FOLD, wall);
      b.quad(
        [at(from, 0.16, low - 0.1), at(to, 0.16, low - 0.1), r, s],
        [0, 0, -1],
        leaf,
        FOLD,
        wall,
      );
    } else if (d.large) {
      // Its leaves stand behind each other at both ends.
      const share = Math.min(5.5, wide * 0.16);
      flat(from, from + share, -0.1);
      flat(to - share, to, -0.1);
    } else {
      const side = from > wide / 2 + 0.2 ? -1 : 1;
      const [s0, s1] = side < 0 ? [from - wide / 2, from] : [to, Math.min(w.length, to + wide / 2)];
      if (s1 - s0 > 1) flat(s0, s1, 0.2);
    }
    // Doors of one hall open into the same room.
    const shared = this.h.doors.filter(
      (o) =>
        o.wall === w && o.room && d.room && o.room.from === d.room.from && o.room.to === d.room.to,
    );
    if (d.room && shared[0] === d) this.room(d, d.room, shared);
    this.sign(d, trim);
    // A lamp above the door.
    if (lampAt(d))
      b.box(w, (from + to) / 2, 0.32, 0.34, 0.26, top + 0.34, top + 0.5, h.hall.floor, WHITE, LAMP);
  }

  private room(d: Door, r: NonNullable<Door['room']>, open: readonly Door[]): void {
    const { wall: w, floor } = d;
    const at = (s: number, deep: number, z: number): P3 => [
      w.a[0] + w.along[0] * s - w.out[0] * deep,
      w.a[1] + w.along[1] * s - w.out[1] * deep,
      z,
    ];
    const front = d.large ? 0.35 : 0.22;
    const rise = (inward: number) => floor + d.slope * inward;
    const top = floor + Math.max(r.high, d.high + 0.1);
    const light: Color = [196, 194, 186];
    const { from, to, deep } = r;
    const b = this.b;
    const wall = (deep0: number, deep1: number, long: number, id: number) => [
      [0, 0, deep0, id],
      [long, 0, deep1, id],
      [long, top - floor, deep1, id],
      [0, top - floor, deep0, id],
    ];
    const id = d.luck * 0.99;
    b.quad(
      [
        at(from, deep, rise(deep)),
        at(to, deep, rise(deep)),
        at(to, deep, top),
        at(from, deep, top),
      ],
      [w.out[0], w.out[1], 0],
      light,
      INSIDE,
      wall(deep, deep, to - from, id),
    );
    b.quad(
      [
        at(from, front, floor),
        at(from, deep, rise(deep)),
        at(from, deep, top),
        at(from, front, top),
      ],
      [w.along[0], w.along[1], 0],
      light,
      INSIDE,
      wall(front, deep, deep, id),
    );
    b.quad(
      [at(to, front, floor), at(to, deep, rise(deep)), at(to, deep, top), at(to, front, top)],
      [-w.along[0], -w.along[1], 0],
      light,
      INSIDE,
      wall(front, deep, deep, id),
    );
    const ground = [
      [from, 0, front, 2 + id * 0.9],
      [to, 0, front, 2 + id * 0.9],
      [to, deep, deep, 2 + id * 0.9],
      [from, deep, deep, 2 + id * 0.9],
    ];
    b.quad(
      [
        at(from, front, floor),
        at(to, front, floor),
        at(to, deep, rise(deep)),
        at(from, deep, rise(deep)),
      ],
      [0, 0, 1],
      STONE,
      INSIDE,
      ground,
    );
    const above = ground.map(([s, t, u]) => [s!, t!, u!, 3 + id * 0.9]);
    b.quad(
      [at(from, front, top), at(to, front, top), at(to, deep, top), at(from, deep, top)],
      [0, 0, -1],
      light,
      INSIDE,
      above,
    );
    // Behind the front wall, beside and above the door.
    if (!d.large) return;
    const n: P3 = [-w.out[0], -w.out[1], 0];
    const ends = [from, ...open.flatMap((o) => [o.from, o.to]), to];
    const parts = [
      ...open.map((o) => [o.from, o.to, o.floor + o.high] as const),
      ...Array.from(
        { length: ends.length / 2 },
        (_, k) => [ends[2 * k]!, ends[2 * k + 1]!, floor] as const,
      ),
    ];
    for (const [s0, s1, z0] of parts)
      if (s1 - s0 > 0.05 && s0 >= from - 0.01)
        b.quad(
          [at(s0, front, z0), at(s1, front, z0), at(s1, front, top), at(s0, front, top)],
          n,
          light,
          INSIDE,
          wall(front, front, s1 - s0, id),
        );
  }

  /** Its number: beside the door, on large halls above it. */
  private sign(d: Door, trim: Color): void {
    const { wall: w, from, to, floor, high } = d;
    const words = d.large
      ? `HANGAR ${this.name}${this.h.doors.length > 1 ? String.fromCharCode(64 + d.number) : ''}`
      : `${this.name}${d.number}`;
    const size = d.large ? 0.75 : 0.42;
    const above =
      this.h.roof(w.a[0] + w.along[0] * from, w.a[1] + w.along[1] * from) - floor - high;
    let middle = from - 0.42;
    let z = floor + 2.1;
    if (d.large) {
      if (above < size + 0.75) return;
      [middle, z] = [(from + to) / 2, floor + high + 0.62 + size / 2];
    } else if (from < 0.8) middle = to + 0.42;
    if (!d.large && (middle < 0.4 || middle > w.length - 0.4)) return;
    const step = size * 0.66;
    // From outside, words run against the wall's own direction or with it: outside is to the right.
    [...words].forEach((g, k) => {
      if (g === ' ') return;
      const s = d.large ? middle + (k - (words.length - 1) / 2) * step : middle;
      const up = d.large ? z : z - k * size;
      this.face(
        ...([w, [s - step / 2, s + step / 2], d.large ? 0.04 : 0.03] as const),
        [up - size / 2, up - size / 2, up + size / 2, up + size / 2],
        ...([trim, SIGN, [1, 0], 0, glyph(g)] as const),
      );
    });
  }

  private cover(color: Color, trim: Color): void {
    const { b, h } = this;
    const { hall } = h;
    if (!hall.gable.length) {
      const ring = hall.ring.map((v) => v / 10);
      const n = ring.length / 2;
      const z = hall.top - 0.25;
      const first = Array.from({ length: n }, (_, k) =>
        b.corner(
          ...([[ring[2 * k]!, ring[2 * k + 1]!, z], [0, 0, 1], color, ROOF] as const),
          ...([[ring[2 * k]!, ring[2 * k + 1]!, 0, h.luck], [0, 0] as Corner] as const),
        ),
      );
      for (const k of triangulate(ring, 0, n)) b.faces.push(first[k]!);
      // Those of neighbors must not lie in one plane.
      const edge = 0.02 + h.luck * 0.08;
      for (const w of h.walls)
        if (w)
          b.box(
            w,
            w.length / 2,
            edge,
            w.length + 0.1,
            0.16,
            z - 0.3,
            z + 0.14 + edge,
            hall.floor,
            trim,
          );
      return;
    }
    const [mx, my, l, wide] = hall.gable.map((v) => v / 10) as [number, number, number, number];
    const turn = (hall.gable[4]! * Math.PI) / 1800;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const over = 0.45;
    const slope = h.rise / wide;
    const at = (u: number, v: number, z: number): P3 => [mx + u * c - v * s, my + u * s + v * c, z];
    const [long, half] = [l + over, wide + over];
    const eave = hall.top - slope * half + 0.06;
    const ridge = hall.top + 0.06;
    const tilt = Math.hypot(1, slope);
    for (const side of [1, -1]) {
      const n: P3 = [(-s * side * slope) / tilt, (c * side * slope) / tilt, 1 / tilt];
      const v = side * half;
      b.quad(
        [at(-long, 0, ridge), at(long, 0, ridge), at(long, v, eave), at(-long, v, eave)],
        n,
        color,
        ROOF,
        [
          [-long, 0, 1, h.luck],
          [long, 0, 1, h.luck],
          [long, half, 1, h.luck],
          [-long, half, 1, h.luck],
        ],
      );
      // Edges: gutter and ends.
      b.quad(
        [
          at(-long, v, eave - 0.22),
          at(long, v, eave - 0.22),
          at(long, v, eave),
          at(-long, v, eave),
        ],
        [-s * side, c * side, 0],
        trim,
        PLAIN,
        [[0, 3, 0, 0]],
      );
      const u = side * long;
      for (const e of [half, -half])
        b.quad(
          [at(u, 0, ridge - 0.24), at(u, e, eave - 0.24), at(u, e, eave), at(u, 0, ridge)],
          [c * side, s * side, 0],
          trim,
          PLAIN,
          [[0, 3, 0, 0]],
        );
    }
  }
}

/** Tank, pump and boards of a fuel point on its island. */
function fuelPoint(b: Builder, fuel: readonly number[]): void {
  const [x, y, z] = [fuel[0]! / 10, fuel[1]! / 10, fuel[3]! / 100];
  const turn = (fuel[2]! * Math.PI) / 1800;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const at = (u: number, v: number, up: number): P3 => [
    x + u * c - v * s,
    y + u * s + v * c,
    z + up,
  ];
  const dir = (u: number, v: number, up: number): P3 => [u * c - v * s, u * s + v * c, up];
  /** A box: middle, sizes along, across and up. */
  const box = (
    u: number,
    v: number,
    up: number,
    [l, w, h]: readonly [number, number, number],
    color: Color,
    kind = PLAIN,
  ) => {
    const [a, d] = [l / 2, w / 2];
    const side = (p: readonly (readonly [number, number])[], n: P3) =>
      b.quad(
        [at(...p[0]!, up), at(...p[1]!, up), at(...p[1]!, up + h), at(...p[0]!, up + h)],
        n,
        color,
        kind,
        [
          [0, up, 0, 0],
          [1, up, 0, 0],
          [1, up + h, 0, 0],
          [0, up + h, 0, 0],
        ],
      );
    side(
      [
        [u - a, v + d],
        [u + a, v + d],
      ],
      dir(0, 1, 0),
    );
    side(
      [
        [u - a, v - d],
        [u + a, v - d],
      ],
      dir(0, -1, 0),
    );
    side(
      [
        [u + a, v - d],
        [u + a, v + d],
      ],
      dir(1, 0, 0),
    );
    side(
      [
        [u - a, v - d],
        [u - a, v + d],
      ],
      dir(-1, 0, 0),
    );
    b.quad(
      [
        at(u - a, v - d, up + h),
        at(u + a, v - d, up + h),
        at(u + a, v + d, up + h),
        at(u - a, v + d, up + h),
      ],
      [0, 0, 1],
      color,
      kind,
      [[0, up + h, 0, 0]],
    );
  };
  const post = (u: number, v: number, up: number, h: number, r: number, color: Color, n = 10) => {
    for (let k = 0; k < n; k++) {
      const [p, q] = [k, k + 1].map((i) => [
        Math.cos((i / n) * 2 * Math.PI),
        Math.sin((i / n) * 2 * Math.PI),
      ]) as [number[], number[]];
      const i0 = [p, q, q, p].map(([m, o], i) =>
        b.corner(
          at(u + m! * r, v + o! * r, i < 2 ? up : up + h),
          dir(m!, o!, 0),
          color,
          PLAIN,
          [0, i < 2 ? up : up + h, 0, 0],
          [0, 0],
        ),
      );
      const cap = b.corner(at(u, v, up + h), [0, 0, 1], color, PLAIN, [0, up + h, 0, 0], [0, 0]);
      b.faces.push(i0[0]!, i0[1]!, i0[2]!, i0[0]!, i0[2]!, i0[3]!, i0[3]!, i0[2]!, cap);
    }
  };
  const sign = (
    u: number,
    v: number,
    up: number,
    w: number,
    h: number,
    name: (typeof BOARDS)[number],
    paper: Color,
    dark = false,
    front = 1,
  ) => {
    const a = (front * w) / 2;
    b.quad(
      [at(u + a, v, up), at(u - a, v, up), at(u - a, v, up + h), at(u + a, v, up + h)],
      dir(0, front, 0),
      paper,
      SIGN,
      [[0, up, 0, dark ? 1 : 0]],
      board(name),
    );
  };
  const { long, deep, tank, radius, pump } = FUEL;
  box(0, 0, -0.6, [long, deep, 0.76], STONE, CONCRETE);
  for (const v of [-1, 1]) box(0, (v * deep) / 2, 0.02, [long + 0.02, 0.1, 0.15], YELLOW);
  // The tank lies on two saddles; its ends are round.
  const up = 0.16 + 0.45 + radius;
  const middle = -long / 2 + tank / 2 + 0.9;
  for (const u of [-2.2, 2.2]) box(middle + u, -0.2, 0.16, [0.4, 2, 0.75], STEEL);
  const N = 22;
  const rings: [number, number, number][] = [
    [-tank / 2 - 0.42, 0, 1],
    [-tank / 2 - 0.36, 0.55, 0.85],
    [-tank / 2 - 0.16, 0.88, 0.45],
    [-tank / 2, 1, 0],
    [tank / 2, 1, 0],
    [tank / 2 + 0.16, 0.88, -0.45],
    [tank / 2 + 0.36, 0.55, -0.85],
    [tank / 2 + 0.42, 0, -1],
  ];
  const rows = rings.map(([u, r, lean]) =>
    Array.from({ length: N + 1 }, (_, k) => {
      const t = (k / N) * 2 * Math.PI;
      const [m, o] = [Math.cos(t), Math.sin(t)];
      const flat = Math.sqrt(1 - lean * lean);
      return b.corner(
        ...([
          at(middle + u, -0.2 + m * r * radius, up + o * r * radius),
          dir(-lean, m * flat, o * flat),
        ] as const),
        ...([WHITE, TANK, [u, up + o * r * radius, 0, 0], [0, 0] as Corner] as const),
      );
    }),
  );
  for (let i = 1; i < rows.length; i++)
    for (let k = 0; k < N; k++) {
      const [p, q] = [rows[i - 1]!, rows[i]!];
      b.faces.push(p[k]!, q[k]!, q[k + 1]!, p[k]!, q[k + 1]!, p[k + 1]!);
    }
  const front = -0.2 + radius;
  sign(middle, front + 0.03, up - 0.32, 3.4, 0.62, 'AVGAS 100LL', [24, 78, 158]);
  sign(middle + 2.7, front + 0.03, up - 0.16, 1.2, 0.3, 'NO SMOKING', RED);
  sign(middle, -0.2 - radius - 0.03, up - 0.32, 3.4, 0.62, 'AVGAS 100LL', [24, 78, 158], false, -1);
  // Lid, vents, ladder.
  box(middle + 0.6, -0.2, up + radius - 0.05, [0.7, 0.7, 0.24], STEEL);
  post(middle - 1.6, -0.2, up + radius - 0.05, 1.5, 0.05, STEEL, 6);
  for (const v of [-0.42, 0.02])
    post(middle + tank / 2 + 0.62, v, 0.16, up + radius, 0.03, YELLOW, 6);
  for (let k = 0; k < 7; k++)
    box(middle + tank / 2 + 0.62, -0.2, 0.5 + k * 0.36, [0.03, 0.44, 0.03], YELLOW);
  // The pump with its screen, a reel with the hose, a fire extinguisher.
  box(pump, 0.2, 0.16, [1.25, 0.75, 1.75], WHITE);
  box(pump, 0.2, 1.91, [1.35, 0.85, 0.1], [24, 78, 158]);
  box(pump - 0.25, 0.585, 1.2, [0.5, 0.03, 0.36], [30, 60, 66], LAMP);
  box(pump + 0.35, 0.585, 1.14, [0.32, 0.04, 0.5], DARK);
  for (let k = 0; k < 14; k++) {
    const t = (k / 14) * 2 * Math.PI;
    box(pump - 0.2 + 0.3 * Math.cos(t), 0.62, 0.62 + 0.3 * Math.sin(t), [0.15, 0.1, 0.13], DARK);
  }
  post(pump + 0.95, 0.5, 0.16, 0.62, 0.1, RED);
  // A board on two posts, and a lamp that lights the island.
  for (const u of [-0.95, 0.95]) post(pump + u, -1.1, 0.16, 3.1, 0.05, STEEL, 8);
  box(pump, -1.1, 2.42, [2.1, 0.08, 0.86], WHITE);
  sign(pump, -1.05, 2.86, 2, 0.4, 'FUEL', RED);
  sign(pump, -1.05, 2.44, 2, 0.4, 'SELF SERVE', WHITE, true);
  post(long / 2 - 0.4, -1.3, 0.16, 5.2, 0.07, STEEL, 8);
  box(long / 2 - 0.75, -1.0, 5.28, [0.8, 0.34, 0.1], WHITE, LAMP);
  // Bollards all around.
  for (const u of [-long / 2 - 0.5, -long / 6, long / 6, long / 2 + 0.5])
    for (const v of [-1, 1]) post(u, v * (deep / 2 + 0.45), -0.3, 1.35, 0.09, YELLOW);
}

/** Hangars and fuel points of the airports. */
export class Hangars {
  readonly material: THREE.ShaderMaterial;
  private readonly signs = signs();
  private readonly fields = new Map<string, { field: HangarField; hangars: Hangar[] }>();

  constructor(uniforms: Record<string, THREE.IUniform>, fields: readonly HangarField[]) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: HANGAR_VERTEX,
      fragmentShader: HANGAR_FRAGMENT,
      uniforms: { ...uniforms, uSigns: { value: this.signs } },
      side: THREE.DoubleSide,
    });
    fields.forEach((field, n) => {
      const hangars = field.halls.map((h, k) => openHangar(h, n * 211 + k));
      this.fields.set(field.ident, { field, hangars });
    });
  }

  known(ident: string): { field: HangarField; hangars: Hangar[] } | undefined {
    return this.fields.get(ident);
  }

  get idents(): string[] {
    return [...this.fields.keys()];
  }

  /** Aircraft behind open doors. */
  aircraft(ident: string): Housed[] {
    const found = this.fields.get(ident);
    return found ? housed(found.field, found.hangars) : [];
  }

  /** All hangars of an airport in one mesh, in the space of what stands there. */
  of(ident: string): THREE.Mesh | null {
    const found = this.fields.get(ident);
    if (!found) return null;
    const { field, hangars } = found;
    const b = new Builder(field.at[2]);
    hangars.forEach((h, k) => {
      const letter =
        String.fromCharCode(65 + (k % 26)) + (k >= 26 ? String(Math.floor(k / 26)) : '');
      new Raiser(b, h, h.hall.kind === 2 ? `${k + 1}` : `${letter}${k >= 26 ? '-' : ''}`).raise();
    });
    if (field.fuel.length) fuelPoint(b, field.fuel);
    if (!b.faces.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
    g.setAttribute('aColor', new THREE.Uint8BufferAttribute(b.color, 4));
    g.setAttribute('aWall', new THREE.Float32BufferAttribute(b.wall, 4));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setIndex(b.faces);
    g.computeBoundingSphere();
    return new THREE.Mesh(g, this.material);
  }

  dispose(): void {
    this.material.dispose();
    this.signs.dispose();
  }
}
