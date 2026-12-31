import type { ParkedKind } from './airfields.ts';
import { type Bridge, dockedAt, doorOf, type Pose, ROOM, USUAL_DOOR, WHEEL } from './bridges.ts';
import { Drive, type Piece, type Spot, waysTo } from './drives.ts';
import type { Corner, Gate } from './terminals.ts';

/** What stands and drives around an aircraft at its gate. */
export const GEAR = [
  'tractor',
  'cart',
  'tug',
  'fuel',
  'stairs',
  'food',
  'belt',
  'power',
  'tower',
  'cone',
  'chock',
] as const;
export type Gear = (typeof GEAR)[number];

/** Something with a place in the yard. A train is a tractor with its carts. */
export const UNITS = ['power', 'tug', 'belt', 'train', 'fuel', 'food', 'stairs', 'tower'] as const;
export type Unit = (typeof UNITS)[number];

/** Room from the middle ahead, behind and to each side, m; whether it is too high for a wing; its sharpest turn. */
const SIZE: Readonly<
  Record<Unit, { ahead: number; behind: number; half: number; tall: boolean; radius: number }>
> = {
  tower: { ahead: 2.1, behind: 1.4, half: 1.1, tall: true, radius: 5 },
  power: { ahead: 2.4, behind: 1.5, half: 0.8, tall: false, radius: 5 },
  tug: { ahead: 3.6, behind: 3.4, half: 1.5, tall: true, radius: 4.2 },
  belt: { ahead: 4.1, behind: 3.6, half: 1.3, tall: false, radius: 4.4 },
  train: { ahead: 1.7, behind: 1.6, half: 0.85, tall: false, radius: 3.7 },
  fuel: { ahead: 4.9, behind: 4.2, half: 1.6, tall: true, radius: 6.5 },
  food: { ahead: 4.9, behind: 4.2, half: 1.35, tall: true, radius: 6.5 },
  stairs: { ahead: 4, behind: 2.9, half: 1.4, tall: true, radius: 5.5 },
};
/** From the middle of a tug to the end of its tow bar, which is thin, m. */
export const BAR = 7.9;
const barOf = (unit: Unit): { bar?: number } => (unit === 'tug' ? { bar: BAR } : {});
/** From the tractor to its first cart, and from one cart to the next, m. */
export const HITCH = 3.25;
export const CART = 3.4;
const trainLong = (carts: number) => HITCH + CART * (carts - 1) + 1.6;

/** Those that never go to an aircraft. */
export const STANDS: ReadonlySet<Unit> = new Set(['power', 'tower']);

/** A place in the yard where a unit waits. */
export interface Slot extends Spot {
  unit: Unit;
  /** Carts of a train. */
  carts: number;
}

/** What never moves around the gates of an airport. */
export interface Yard {
  gates: readonly Gate[];
  bridges: readonly Bridge[];
  rings: readonly (readonly Corner[])[];
  /** Middle lines of taxiways. */
  lanes: readonly (readonly [Corner, Corner])[];
}

/** Waiting places as they are kept: made by scripts/pipeline/yards.ts. */
export interface YardFile {
  /** Outlines of buildings close to the gates, tenths of a meter. */
  rings: number[][];
  /** By the number of the stand, five numbers for each place: unit, carts, x and y (0.1 m), direction (degrees). */
  gates: Record<string, number[]>;
  /** Stands where a tug gets to the usual types: aircraft leave from there. */
  tugs: number[];
}
export function slotsOf(file: YardFile, stand: number): Slot[] {
  const v = file.gates[stand] ?? [];
  return Array.from({ length: v.length / 5 }, (_, k) => {
    const [unit, carts, x, y, turn] = v.slice(5 * k, 5 * k + 5) as [
      number,
      number,
      number,
      number,
      number,
    ];
    return {
      ...{ unit: UNITS[unit]!, carts, x: x / 10, y: y / 10, turn: (turn * Math.PI) / 180 },
    };
  });
}

/** An aircraft as the vehicles around it see it: m ahead of the middle of the stand and beside it. */
export interface CraftShape {
  half: number;
  nose: number;
  tail: number;
  span: number;
  /** Front and rear edge of the wing at the hull and at its tip. */
  wing: [number, number, number, number];
  /** Engines below the wing: beside the middle, and half as wide. */
  engines: [number, number][];
  /** Main wheels: ahead of the middle of the stand, and beside it. */
  mains: [number, number];
  doors: number[];
  /** Floor of the cabin and of the hold above the ground. */
  sill: number;
  hold: number;
}

const ENGINES: Readonly<Record<string, [number, number][]>> = {
  ...{
    b738: [[4.83, 1.1]],
    a320: [[5.75, 1.2]],
    a321: [[5.75, 1.2]],
    e175: [[4.2, 0.9]],
    crj9: [],
  },
  ...{ b763: [[7.9, 1.5]], b789: [[9.9, 1.9]], b77w: [[9.6, 2.1]], a359: [[10.5, 1.9]] },
  b748: [
    [11.7, 1.7],
    [20.8, 1.7],
  ],
  md11: [[8.5, 1.6]],
};

/** Main wheels ahead of the middle of the wing and beside the hull's middle; with several axles the first one. */
const MAINS: Readonly<Record<string, [number, number]>> = {
  ...{ b738: [-0.95, 2.85], a320: [-0.45, 3], a321: [-1.05, 3], e175: [-1.05, 2.25] },
  ...{ crj9: [-4.3, 2.05], b763: [-1.75, 3.9], b789: [-2, 4.45], b77w: [-2.45, 4.85] },
  ...{ a359: [-2.4, 4.6], b748: [-1.5, 4.9], md11: [-4.5, 4.8] },
};

export function craftShape(kind: ParkedKind, place: number): CraftShape | null {
  if (!kind.outline || !kind.skin) return null;
  const shift = WHEEL[place]! - kind.wheel;
  const [nose, tail] = kind.outline.hull as [number, number];
  const [front, deep, tip, tipDeep, span] = kind.outline.wing as [
    number,
    number,
    number,
    number,
    number,
  ];
  const [middle, half] = kind.body;
  const [main, track] = MAINS[kind.name] ?? [-1, half + 0.9];
  return {
    ...{ half, nose: nose + shift, tail: tail + shift, span },
    wing: [front + shift, front - deep + shift, tip + shift, tip - tipDeep + shift],
    mains: [main + shift, track],
    engines: ENGINES[kind.name] ?? [[span * 0.3, 1.5]],
    doors: kind.skin.doors.map((d) => d + shift),
    ...{ sill: middle - 0.36 * half, hold: middle - 0.8 * half },
  };
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** The same number from 0 to 1 every time. */
export function luck(a: number, b: number): number {
  let n = Math.imul(a + 11, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  return ((n ^ (n >>> 15)) >>> 0) / 2 ** 32;
}

/** A place told from the middle of a stand: ahead, to the left, and direction against the nose. */
export function fromStand(g: Gate, ahead: number, left: number, turn = 0): Spot {
  const [c, s] = [Math.cos(g.turn), Math.sin(g.turn)];
  return { x: g.x + ahead * c - left * s, y: g.y + ahead * s + left * c, turn: g.turn + turn };
}
const toStand = (g: Gate, x: number, y: number): [number, number] => {
  const [c, s] = [Math.cos(g.turn), Math.sin(g.turn)];
  const [dx, dy] = [x - g.x, y - g.y];
  return [dx * c + dy * s, dy * c - dx * s];
};
/** The same spot moved ahead and to the left. */
const moved = (s: Spot, ahead: number, left = 0): Spot => ({
  x: s.x + Math.cos(s.turn) * ahead - Math.sin(s.turn) * left,
  y: s.y + Math.sin(s.turn) * ahead + Math.cos(s.turn) * left,
  turn: s.turn,
});

function farFrom(x: number, y: number, a: Corner, b: Corner): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const long = dx * dx + dy * dy;
  const t = long ? clamp(((x - a[0]) * dx + (y - a[1]) * dy) / long, 0, 1) : 0;
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
}
function inside(x: number, y: number, ring: readonly Corner[]): boolean {
  let odd = false;
  ring.forEach((a, k) => {
    const b = ring[(k + 1) % ring.length]!;
    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      odd = !odd;
  });
  return odd;
}

/** A rectangle on the ground. */
interface Rect {
  at: Spot;
  ahead: number;
  behind: number;
  half: number;
  /** Something thin that reaches farther ahead. */
  bar?: number;
}
const rectOf = (s: Slot | (Spot & { unit: Unit; carts: number })): Rect => {
  const { ahead, behind, half } = SIZE[s.unit];
  const long = s.unit === 'train' && s.carts > 1 ? trainLong(s.carts) : behind;
  return { at: s, ahead, behind: long, half, ...barOf(s.unit) };
};
/** How far a place is from a rectangle, 0 inside. */
function away(r: Rect, x: number, y: number): number {
  const [c, s] = [Math.cos(r.at.turn), Math.sin(r.at.turn)];
  const [dx, dy] = [x - r.at.x, y - r.at.y];
  const [u, v] = [dx * c + dy * s, dy * c - dx * s];
  return Math.hypot(Math.max(0, u - r.ahead, -r.behind - u), Math.max(0, Math.abs(v) - r.half));
}
/** Places on the rim of a rectangle and on its middle line, not more than some steps apart. */
function rim(r: Rect, step = 1.6): Corner[] {
  const out: Corner[] = [];
  const n = Math.max(1, Math.ceil((r.ahead + r.behind) / step));
  for (let k = 0; k <= n; k++) {
    for (const side of [-r.half, 0, r.half]) {
      const p = moved(r.at, -r.behind + ((r.ahead + r.behind) * k) / n, side);
      out.push([p.x, p.y]);
    }
  }
  const { bar } = r;
  if (bar)
    for (let u = r.ahead + step; u < bar + step; u += step) {
      const p = moved(r.at, Math.min(u, bar));
      out.push([p.x, p.y]);
    }
  return out;
}
const reachOf = (r: Rect) => Math.max(r.bar ?? r.ahead, r.behind) + r.half;
const meet = (a: Rect, b: Rect, spare: number) =>
  Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) < reachOf(a) + reachOf(b) + spare &&
  (rim(a).some(([x, y]) => away(b, x, y) < spare) ||
    rim(b).some(([x, y]) => away(a, x, y) < spare));

/** From the middle of a taxiway to the tip of a wing that comes by, m. */
const BESIDE = 20;
const CELL = 0.5;
const CELLS = 300;
/** Everything near one gate that a vehicle must not touch. */
export class Surroundings {
  private readonly near: Gate[];
  private readonly rings: (readonly Corner[])[];
  private readonly lanes: (readonly [Corner, Corner])[];
  /** Bridges as lines with half their width: those of other gates everywhere they may be. */
  private readonly tunnels: { a: Corner; b: Corner; half: number }[] = [];
  readonly own: Bridge[];

  constructor(
    yard: Yard,
    readonly gate: Gate,
  ) {
    const close = (p: Corner, reach: number) => Math.hypot(p[0] - gate.x, p[1] - gate.y) < reach;
    this.near = yard.gates.filter((g) => g !== gate && close([g.x, g.y], 95));
    this.rings = yard.rings.filter((r) =>
      r.some((a, k) => farFrom(gate.x, gate.y, a, r[(k + 1) % r.length]!) < 70),
    );
    this.lanes = yard.lanes.filter(([a, b]) => farFrom(gate.x, gate.y, a, b) < 60);
    this.own = yard.bridges.filter((b) => b.stand === gate.stand);
    for (const b of yard.bridges) {
      if (!close([b.x, b.y], 80)) continue;
      const line = b.corridor;
      for (let k = 1; k < line.length; k++)
        this.tunnels.push({ a: line[k - 1]!, b: line[k]!, half: 2 });
      this.lay(this.tunnels, b, b.idle);
      if (b.stand === gate.stand) continue;
      const g = yard.gates.find((q) => q.stand === b.stand);
      const door = g && USUAL_DOOR[g.place]?.[b.door];
      const docked = g && door && dockedAt(b, g, door);
      if (docked) this.lay(this.tunnels, b, docked);
    }
  }

  private lay(to: { a: Corner; b: Corner; half: number }[], b: Bridge, p: Pose): void {
    const end: Corner = [b.x + Math.cos(p.turn) * p.long, b.y + Math.sin(p.turn) * p.long];
    const a = p.turn + p.cabin;
    to.push({ a: [b.x, b.y], b: end, half: 2.4 });
    to.push({ a: end, b: [end[0] + Math.cos(a) * 2.5, end[1] + Math.sin(a) * 2.5], half: 2.2 });
  }
  /** Bridges of this gate while they are at the doors of an aircraft. */
  docked(kind: ParkedKind): { a: Corner; b: Corner; half: number }[] {
    const out: { a: Corner; b: Corner; half: number }[] = [];
    for (const b of this.own) {
      const door = doorOf(kind, this.gate.place, b.door);
      const pose = door && dockedAt(b, this.gate, door);
      if (pose) this.lay(out, b, pose);
    }
    return out;
  }

  /** The gate that a place belongs to: nobody uses the yard of a neighbor. */
  private mine(x: number, y: number): boolean {
    const far = (g: Gate) => {
      const ahead = clamp(toStand(g, x, y)[0], -10, ROOM[g.place]!.nose + 6);
      const p = fromStand(g, ahead, 0);
      return Math.hypot(p.x - x, p.y - y) - ROOM[g.place]!.span;
    };
    const own = far(this.gate);
    return this.near.every((g) => far(g) > own - 0.6);
  }

  /** What is known about small squares around the gate: 0 nothing yet, 1 free, 2 taken. */
  private readonly known = new Uint8Array(CELLS * CELLS);
  /** The same as `free` with no spare room, to a third of a meter. */
  open(x: number, y: number): boolean {
    const i = Math.floor((x - this.gate.x) / CELL + CELLS / 2);
    const j = Math.floor((y - this.gate.y) / CELL + CELLS / 2);
    if (i < 0 || j < 0 || i >= CELLS || j >= CELLS) return false;
    const k = j * CELLS + i;
    this.known[k] ||= this.free(
      this.gate.x + (i + 0.5 - CELLS / 2) * CELL,
      this.gate.y + (j + 0.5 - CELLS / 2) * CELL,
      0,
    )
      ? 1
      : 2;
    return this.known[k] === 1;
  }

  /** Where somebody may drive through who comes from the taxiway: only things that stand there count. */
  passable(x: number, y: number): boolean {
    for (const t of this.tunnels) if (farFrom(x, y, t.a, t.b) < t.half) return false;
    for (const g of this.near) {
      const room = ROOM[g.place]!;
      const [ahead, left] = toStand(g, x, y);
      const beside = Math.abs(left);
      if (ahead < room.nose + 1 && ahead > -room.tail && beside < room.half + 1) return false;
      if (ahead < room.front + 1 && ahead > -room.rear - 1 && beside < room.span + 1) return false;
    }
    return this.rings.every(
      (r) => !inside(x, y, r) && r.every((a, k) => farFrom(x, y, a, r[(k + 1) % r.length]!) > 0.6),
    );
  }

  /** Free of buildings, bridges, taxiways and of the way that aircraft take to other gates. */
  free(x: number, y: number, spare: number): boolean {
    if (!this.mine(x, y)) return false;
    for (const t of this.tunnels) if (farFrom(x, y, t.a, t.b) < t.half + spare) return false;
    for (const g of this.near) if (inWay(g, x, y, spare + 0.7)) return false;
    for (const [a, b] of this.lanes) if (farFrom(x, y, a, b) < BESIDE + spare) return false;
    for (const r of this.rings) {
      if (inside(x, y, r)) return false;
      for (let k = 0; k < r.length; k++)
        if (farFrom(x, y, r[k]!, r[(k + 1) % r.length]!) < 1 + spare) return false;
    }
    return true;
  }
}

/** Where an aircraft is while it comes to a gate, stands there or leaves it. */
function inWay(g: Gate, x: number, y: number, spare: number): boolean {
  const room = ROOM[g.place]!;
  const [ahead, left] = toStand(g, x, y);
  if (ahead < -95 || ahead > room.nose + spare) return false;
  return Math.abs(left) < (ahead < room.front + spare ? room.span : room.half) + spare;
}

/** Whether a place is taken by an aircraft at a stand. */
export function atCraft(c: CraftShape, ahead: number, left: number, tall: boolean): boolean {
  const beside = Math.abs(left);
  if (ahead < c.nose + 0.4 && ahead > c.tail && beside < c.half + 0.35) return true;
  if (beside > c.span + 0.6) return false;
  const edge = (l: number, k: number) =>
    c.wing[k]! + ((c.wing[k + 2]! - c.wing[k]!) * Math.min(l, c.span)) / c.span;
  for (const [l, half] of c.engines) {
    const front = edge(l, 0);
    if (Math.abs(beside - l) < half + 0.5 && ahead < front + 3.6 && ahead > front - 3) return true;
  }
  // Main wheels.
  if (beside < c.half + 2.4 && ahead < c.wing[0] - 1 && ahead > c.wing[1] - 1) return true;
  return tall && ahead < edge(beside, 0) + 0.4 && ahead > edge(beside, 1) - 0.4;
}

/** The places where a unit may do its work at an aircraft, the best first. */
function workplaces(unit: Unit, carts: number, g: Gate, c: CraftShape, chance: number): Spot[] {
  const [front, rear] = c.wing;
  const first = c.doors[0]!;
  const second = c.doors.find((d, k) => k > 0 && d > front + 1);
  const last = c.doors.at(-1)!;
  const holds = [
    // Between the front door and the wing, and between the wing and the last door.
    ...(first - front > 5 ? [second ? (first + second) / 2 : (first + front) / 2] : []),
    last < rear ? (last + rear) / 2 : (rear + c.tail * 0.55) / 2,
  ];
  if (chance > 0.6) holds.reverse();
  const right = Math.PI / 2;
  switch (unit) {
    case 'belt':
      return holds.map((x) => fromStand(g, x, -(c.half + 4.22), right));
    case 'train':
      return holds.flatMap((x) =>
        [c.half + 9.4, c.half + 10.6].flatMap((l) => {
          const middle = trainLong(carts) / 2 - 1;
          return chance > 0.5
            ? [fromStand(g, x + middle, -l), fromStand(g, x - middle, -l, Math.PI)]
            : [fromStand(g, x - middle, -l, Math.PI), fromStand(g, x + middle, -l)];
        }),
      );
    case 'fuel':
      // Its rear end with the hoses is just before the wing.
      return [0.84, 0.72, 0.6, 0.95, 0.5].map((f) => {
        const l = c.span * f;
        const edge = front + (c.wing[2] - front) * f;
        return fromStand(g, edge + 6, -l);
      });
    case 'food': {
      const doors = last < rear ? (chance > 0.35 ? [last, first] : [first, last]) : [first];
      return doors.map((x) => fromStand(g, x, -(c.half + 5.05), right));
    }
    case 'stairs':
      return [fromStand(g, first, c.half + 4.15, -right)];
    case 'tug':
      return [fromStand(g, WHEEL[g.place]! + BAR, 0, Math.PI)];
    case 'tower':
    case 'power':
      return [];
  }
}

/** A unit at an aircraft: the ways to its work and back, and when it is there. */
export interface Job {
  slot: Slot;
  spot: Spot;
  there: Drive;
  home: Drive;
  /** Seconds after the arrival when it sets off, and when it leaves again. */
  begin: number;
  end: number;
  /** How high its load goes, m. */
  lift: number;
}

/** Where a unit stands at its work: carts stand as they were pulled in. */
function standing(slot: Slot, spot: Spot, there: Drive | null): Rect[] {
  if (slot.unit !== 'train' || !there) return [rectOf({ ...slot, ...spot })];
  const { ahead, behind, half } = SIZE.train;
  return Array.from({ length: slot.carts + 1 }, (_, k) => ({
    at: there.at(there.long - (k ? HITCH + CART * (k - 1) : 0)),
    ...{ ahead, behind, half },
  }));
}

/** Everything that happens at a gate while one type of aircraft is there. */
export interface Work {
  shape: CraftShape | null;
  jobs: (Job | null)[];
  people: Walker[];
  /** Cones and chocks. */
  marks: (Spot & { gear: 'cone' | 'chock' })[];
}

/** Everybody comes back after this time while an aircraft stays, s. */
export const ROUND = 1500;
/** When units of each kind set off and leave, s after the arrival. */
const TIMES: Readonly<Record<Unit, readonly [number, number]>> = {
  power: [0, 0],
  tower: [0, 0],
  stairs: [24, 1e9],
  belt: [48, 760],
  train: [88, 690],
  food: [150, 560],
  fuel: [215, 820],
  tug: [0, 0],
};

/** Room between vehicles that pass each other, and the steps in which that is checked, m. */
const DRIVEN = 0.45;
const STEP = 0.6;
/** Work in small steps, so that it can go on in the next picture. */
export type Steps<T> = Generator<undefined, T, undefined>;
function whole<T>(steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/** The first of some ways on which nothing is in the way. */
function* clear(
  options: Iterable<[Spot, Piece[]]>,
  radius: number,
  ok: (at: Spot) => boolean,
): Steps<Drive | null> {
  for (const [from, pieces] of options) {
    const d = new Drive(from, pieces, radius);
    if (d.long > 130) continue;
    let good = true;
    // The end first: that is where most ways fail.
    const n = Math.ceil(d.long / STEP);
    for (let k = 0; k <= n && good; k++) {
      const way = (d.long * ((k * 7) % (n + 1))) / n;
      good = ok(d.at(way));
    }
    if (n % 7 === 6) for (let k = 0; k <= n && good; k++) good = ok(d.at((d.long * k) / n));
    if (good) return d;
    yield;
  }
  return null;
}

const straight = (long: number, back = false): Piece => ({ bend: 0, long, back });
/** Ways to a place of work, by the way in which a unit gets there. */
function* waysIn(s: Slot, spot: Spot): Iterable<[Spot, Piece[]]> {
  const { radius } = SIZE[s.unit];
  const train = s.unit === 'train' ? trainLong(s.carts) : 0;
  // Those without carts may also back out of their place.
  const starts: Piece[][] = [[]];
  if (!train) {
    starts.push([straight(5, true)]);
    for (const bend of [1, -1] as const) starts.push([{ bend, long: radius * 1.3, back: true }]);
    if (s.unit === 'tug')
      for (const bend of [1, -1] as const)
        for (const angle of [0.7, 2, 2.8])
          starts.push([{ bend, long: radius * angle, back: true }]);
  }
  const rear = s.unit === 'fuel';
  const ends = rear
    ? [9, 6, 13]
    : train
      ? [train, train + 4]
      : s.unit === 'tug'
        ? [6, 3, 1.5, 0.5]
        : [6, 4, 9];
  for (const first of starts) {
    const from = new Drive(s, first, radius).end;
    for (const d of ends)
      for (const w of waysTo(from, moved(spot, rear ? d : -d), radius))
        yield [s, [...first, ...w, straight(d, rear)]];
  }
}
function* waysHome(s: Slot, spot: Spot): Iterable<[Spot, Piece[]]> {
  const { radius } = SIZE[s.unit];
  if (s.unit === 'fuel' || s.unit === 'train') {
    // Carts are straight behind the tractor at the end.
    const long = s.unit === 'train' ? trainLong(s.carts) : 0;
    for (const d of [2, 7])
      for (const w of waysTo(moved(spot, d), moved(s, -long), radius))
        yield [spot, [straight(d), ...w, straight(long)]];
    return;
  }
  for (const d of [6, 4, 9]) {
    for (const angle of [1.57, 1, 2.2, 0.5]) {
      for (const bend of [1, -1] as const) {
        const first = [straight(d, true), { bend, long: angle * radius, back: true }];
        const { end } = new Drive(spot, first, radius);
        for (const w of waysTo(end, s, radius).slice(0, 3)) yield [spot, [...first, ...w]];
        for (const w of waysTo(end, moved(s, 5), radius).slice(0, 2))
          yield [spot, [...first, ...w, straight(5, true)]];
      }
    }
  }
}

/** Whether a unit may wait at a place: out of the way of all aircraft, also of that of its own gate. */
export function mayWait(near: Surroundings, slot: Slot, others: readonly Slot[]): boolean {
  const own = rectOf(slot);
  if (others.some((o) => meet(own, rectOf(o), 0.7))) return false;
  return rim(own).every(
    ([x, y]) => !inWay(near.gate, x, y, STANDS.has(slot.unit) ? 0.9 : 1.6) && near.free(x, y, 0.3),
  );
}

/** Whether somebody would drive or work where a slot is. */
export function inTheWay(slot: Slot, jobs: readonly (Job | null)[], spare = DRIVEN): boolean {
  const own = rectOf(slot);
  return jobs.some((j) => {
    if (!j) return false;
    if (standing(j.slot, j.spot, j.there).some((r) => meet(own, r, spare))) return true;
    const { ahead, behind, half } = SIZE[j.slot.unit];
    return [j.there, j.home].some((d) =>
      Array.from({ length: Math.ceil(d.long / STEP) + 1 }, (_, k) => d.at(k * STEP)).some((at) =>
        meet({ at, ahead, behind, half, ...barOf(j.slot.unit) }, own, spare),
      ),
    );
  });
}

/** Finds out who can do its work at an aircraft, and how it gets there and back. */
function* jobSteps(
  near: Surroundings,
  slots: readonly Slot[],
  kind: ParkedKind,
  /** What is already planned for all but the last slot. */
  before?: readonly (Job | null)[],
): Steps<(Job | null)[]> {
  const g = near.gate;
  const c = craftShape(kind, g.place);
  if (!c) return slots.map(() => null);
  const docked = near.docked(kind);
  const waiting = slots.map(rectOf);
  const busy: Rect[] = [];
  const out: (Job | null)[] = [];
  for (const [k, slot] of slots.entries()) {
    out.push(null);
    if (before && k < before.length) {
      const j = before[k]!;
      if (j) busy.push(...standing(slot, j.spot, j.there));
      out[k] = j;
      continue;
    }
    if (STANDS.has(slot.unit)) continue;
    const chance = luck(g.stand, k);
    const { radius, tall, ...size } = SIZE[slot.unit];
    const others = waiting.filter((_, i) => i !== k);
    const free = (x: number, y: number, at: 'work' | 'way') => {
      const [ahead, left] = toStand(g, x, y);
      const reach = slot.unit === 'food' || slot.unit === 'stairs';
      // Its own end touches the hull.
      if (
        !(at === 'work' && Math.abs(left) < c.half + 0.5) &&
        slot.unit !== 'tug' &&
        atCraft(c, ahead, left, tall && !(reach && at === 'work'))
      )
        return false;
      if (slot.unit === 'tug' && ahead < WHEEL[g.place]! - 0.5) return false;
      // The tow bar ends below the nose, where no bridge gets.
      const below = slot.unit === 'tug' && ahead < WHEEL[g.place]! + 3;
      return (
        near.open(x, y) && (below || docked.every((t) => farFrom(x, y, t.a, t.b) > t.half + 0.2))
      );
    };
    for (const spot of workplaces(slot.unit, slot.carts, g, c, chance)) {
      const rect = rectOf({ ...slot, ...spot, carts: 1 });
      if (!rim(rect).every(([x, y]) => free(x, y, 'work'))) continue;
      const alone = (r: Rect) =>
        !others.some((o) => meet(r, o, DRIVEN)) && !busy.some((o) => meet(r, o, DRIVEN));
      if (!alone(rect)) continue;
      const ok = (at: Spot) => {
        const [u] = toStand(g, at.x, at.y);
        if (u < c.tail - 3) return false;
        // Close to its work it is as near to the hull as there.
        const last = Math.hypot(at.x - spot.x, at.y - spot.y) < 3;
        const r = { at, ...size, ...barOf(slot.unit) };
        return rim(r, 3).every(([x, y]) => free(x, y, last ? 'work' : 'way')) && alone(r);
      };
      const there = yield* clear(waysIn(slot, spot), radius, ok);
      // A tug goes home from where it lets the aircraft go, see pushback.ts.
      const home =
        slot.unit === 'tug' ? there : there && (yield* clear(waysHome(slot, spot), radius, ok));
      if (!there || !home) continue;
      busy.push(...standing(slot, spot, there));
      const [begin, end] = TIMES[slot.unit];
      const late = luck(g.stand, k + 40) * 38;
      const lift =
        slot.unit === 'belt'
          ? c.hold - 1.15
          : slot.unit === 'food'
            ? c.sill - 1.74
            : slot.unit === 'stairs'
              ? c.sill - 3.2
              : 0;
      out[k] = { slot, spot, there, home, begin: begin + late, end: end + late, lift };
      break;
    }
  }
  return out;
}
export const planJobs = (...args: Parameters<typeof jobSteps>): (Job | null)[] =>
  whole(jobSteps(...args));

// -----------------------------------------------------------------------------------------------
// People.

interface Stop {
  x: number;
  y: number;
  /** Where one looks from there. */
  turn: number;
  stay: number;
}
/** Somebody who goes from place to place, at work and while the gate is empty. */
export interface Walker {
  work: Round;
  rest: Round;
  /** Sets off so many seconds after the arrival. */
  begin: number;
  luck: number;
}
const WALK = 1.32;
const around = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** What somebody does at a moment. */
export interface Step extends Spot {
  /** 1 while walking, 0 while standing, between for a moment. */
  walks: number;
  /** Seconds since it began to walk or to stand. */
  since: number;
  /** Which of the stops, for what is done there. */
  stop: number;
  /** They wave to the pilot. */
  waves?: boolean;
}

/** A way around some places, for ever. */
export class Round {
  private readonly long: number;
  constructor(readonly stops: readonly Stop[]) {
    this.long = stops.reduce((n, s, k) => n + s.stay + this.walk(k), 0);
  }
  private walk(k: number): number {
    const [a, b] = [this.stops[k]!, this.stops[(k + 1) % this.stops.length]!];
    return Math.hypot(a.x - b.x, a.y - b.y) / WALK;
  }
  at(time: number): Step {
    let t = ((time % this.long) + this.long) % this.long;
    for (let k = 0; ; k = (k + 1) % this.stops.length) {
      const s = this.stops[k]!;
      const next = this.stops[(k + 1) % this.stops.length]!;
      const walk = this.walk(k);
      if (this.stops.length === 1 || t < s.stay) {
        const before = this.stops[(k + this.stops.length - 1) % this.stops.length]!;
        const came = Math.atan2(s.y - before.y, s.x - before.x);
        const f = this.stops.length === 1 ? 1 : smooth(t / 0.7);
        const turn = came + around(s.turn - came) * f;
        return { x: s.x, y: s.y, turn, walks: 1 - f, since: t, stop: k };
      }
      t -= s.stay;
      if (t < walk) return stepping(s, next, t, walk, s.turn, k);
      t -= walk;
    }
  }
}
const smooth = (v: number) => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};
function stepping(
  a: { x: number; y: number },
  b: { x: number; y: number },
  t: number,
  takes: number,
  looked: number,
  stop: number,
): Step {
  const f = takes > 0 ? t / takes : 1;
  const way = Math.atan2(b.y - a.y, b.x - a.x);
  const first = smooth(t / 0.6);
  return {
    ...{ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f },
    turn: looked + around(way - looked) * first,
    ...{ walks: first, since: t, stop },
  };
}

/** Where somebody is while an aircraft comes and goes. */
export function walkerAt(w: Walker, time: number, came: number, goes: number): Step {
  const change = (from: Round, to: Round, at: number): Step | null => {
    if (time > at + 120) return null;
    const a = from.at(at);
    // It joins the other round at the first moment at which it can be there.
    let takes = 0;
    let b: { x: number; y: number };
    do b = to.at(at + ++takes);
    while (takes < 120 && Math.hypot(a.x - b.x, a.y - b.y) > WALK * takes);
    return time < at + takes ? stepping(a, b, time - at, takes, a.turn, 0) : null;
  };
  const begin = came + w.begin;
  const end = goes - 46 + w.begin * 0.2;
  if (time < begin || end < begin + 40) return w.rest.at(time);
  if (time < end) return (begin > -1e9 && change(w.rest, w.work, begin)) || w.work.at(time);
  return change(w.work, w.rest, end) ?? w.rest.at(time);
}

/** Chooses who walks where. */
function* walkerSteps(
  near: Surroundings,
  slots: readonly Slot[],
  jobs: readonly (Job | null)[],
  c: CraftShape,
  docked: { a: Corner; b: Corner; half: number }[],
): Steps<Walker[]> {
  const g = near.gate;
  const seed = g.stand * 31 + 7;
  type Place = { x: number; y: number; turn: number };
  /** Beside something, looking at it. */
  const beside = (s: Spot, ahead: number, left: number, to: number): Place => {
    const p = moved(s, ahead, left);
    const q = moved(s, to, 0);
    return { ...p, turn: Math.atan2(q.y - p.y, q.x - p.x) };
  };
  const by = (unit: Unit, carts: number, s: Spot): Place[] => {
    const { half } = SIZE[unit];
    const spots: Record<Unit, [number, number, number][]> = {
      power: [[0.4, half + 0.8, 0.4]],
      tower: [],
      tug: [[-1.5, half + 0.9, 0]],
      belt: [
        [-2.9, half + 0.6, -2.2],
        [-3, -half - 0.6, -2.2],
        [2.4, half + 0.2, 3],
      ],
      train: [
        [-HITCH, half + 0.8, -HITCH],
        [-HITCH - CART * (carts - 1), -half - 0.8, -HITCH - CART * (carts - 1)],
        [0.4, half + 0.8, 0],
      ],
      fuel: [
        [-3.4, half + 0.7, -3.4],
        [1, half + 0.8, -3],
      ],
      food: [[-3, half + 0.9, 0]],
      stairs: [[-3.4, half + 0.6, 0]],
    };
    return spots[unit].map(([u, v, to]) => beside(s, u, v, to));
  };
  const rects = [...slots, ...jobs.flatMap((j) => (j ? [{ ...j.slot, ...j.spot }] : []))].map(
    rectOf,
  );
  const free = (x: number, y: number) => {
    const [ahead, left] = toStand(g, x, y);
    return (
      !atCraft(c, ahead, left, false) &&
      near.open(x, y) &&
      docked.every((t) => farFrom(x, y, t.a, t.b) > t.half) &&
      rects.every((r) => away(r, x, y) > 0.3)
    );
  };
  // Nobody stands where a vehicle comes by.
  const tracks = jobs.flatMap((j) =>
    j
      ? [j.there, j.home].flatMap((d) =>
          Array.from({ length: Math.ceil(d.long / 1.5) }, (_, k) => d.at(k * 1.5)),
        )
      : [],
  );
  const quiet = ({ x, y }: Place) =>
    free(x, y) && tracks.every((p) => Math.hypot(p.x - x, p.y - y) > 2.1);
  const walkable = (a: Place, b: Place) => {
    const n = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / 0.7);
    for (let k = 1; k < n; k++)
      if (!free(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n)) return false;
    return true;
  };
  const stopAt = (u: number, v: number, look: number): Place => fromStand(g, u, v, look);
  const wheel = WHEEL[g.place]!;
  const work = [
    ...jobs.flatMap((j) =>
      j && j.slot.unit !== 'tug' ? by(j.slot.unit, j.slot.carts, j.spot) : [],
    ),
    ...slots.flatMap((s) => (s.unit === 'power' ? by('power', 0, s) : [])),
    stopAt(wheel + 1.5, -c.half - 1.4, 2.2),
    stopAt(wheel + 4, -c.half - 3, 2.6),
    ...c.engines.slice(0, 1).map(([l]) => stopAt(c.wing[0] + 5.5, -l - 0.4, Math.PI)),
    stopAt(c.wing[2] + 2.4, -c.span + 1, 2.4),
  ];
  yield;
  const rest = [
    ...slots.flatMap((s) => by(s.unit, s.carts, s)),
    stopAt(ROOM[g.place]!.nose + 3, -5, 2.4),
  ].filter((p) => {
    const [ahead, left] = toStand(g, p.x, p.y);
    return !(Math.abs(left) < c.half + 2.5 && ahead < ROOM[g.place]!.nose);
  });
  // Where it is narrow they stand closer to the vehicles that come by.
  const those = (list: Place[]) => {
    const calm = list.filter(quiet);
    return calm.length > 1 ? calm : list.filter((p) => free(p.x, p.y));
  };
  const [works, rests] = [those(work), those(rest)];
  const many = Math.round((g.place === 4 ? 3.5 : 2) + luck(seed, 1) * 2.4);
  const out: Walker[] = [];
  const taken: Place[] = [];
  const pick = (from: readonly Place[], count: number, salt: number): Round | null => {
    const left = from
      .filter((p) => taken.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 1.1))
      .map((p, k) => ({ p, k: luck(seed + salt, k) }))
      .sort((a, b) => a.k - b.k)
      .map(({ p }) => p);
    const chosen = left.slice(0, 1);
    for (const p of left.slice(1)) {
      if (chosen.length >= count) break;
      if (walkable(chosen.at(-1)!, p) && walkable(p, chosen[0]!)) chosen.push(p);
    }
    if (!chosen.length) return null;
    taken.push(...chosen);
    return new Round(chosen.map((p, k) => ({ ...p, stay: 16 + luck(seed + salt, k + 60) * 44 })));
  };
  for (let k = 0; k < many; k++) {
    yield;
    const own = pick(works, 1 + Math.floor(luck(seed, k + 20) * 3), 100 + k);
    const idle = own && pick(rests, 1 + Math.floor(luck(seed, k + 30) * 2), 200 + k);
    if (own && idle)
      out.push({
        work: own,
        rest: idle,
        begin: 18 + luck(seed, k + 50) * 50,
        luck: luck(seed, k + 70),
      });
  }
  return out;
}

/** Finds out what happens at a gate while a type of aircraft is there. */
export function* workSteps(
  near: Surroundings,
  slots: readonly Slot[],
  kind: ParkedKind,
): Steps<Work | null> {
  const g = near.gate;
  const c = craftShape(kind, g.place);
  if (!c) return null;
  const jobs = yield* jobSteps(near, slots, kind);
  yield;
  const docked = near.docked(kind);
  const people = yield* walkerSteps(near, slots, jobs, c, docked);
  const wheel = WHEEL[g.place]!;
  const edge = (l: number) => c.wing[0] + ((c.wing[2] - c.wing[0]) * l) / c.span;
  const cones: [number, number][] = [1, -1].flatMap((s): [number, number][] => [
    [c.wing[2] + 1.1, s * (c.span + 0.5)],
    [c.wing[3] - 0.9, s * (c.span - 0.4)],
    ...c.engines
      .slice(0, 1)
      .map(([l, half]): [number, number] => [edge(l) + 4.6, s * (l + half * 0.4)]),
    [wheel + 2.6, s * 1.5],
  ]);
  cones.push([c.tail - 1.2, 1], [c.tail - 1.2, -1.2]);
  const busy = jobs.flatMap((j) => (j ? standing(j.slot, j.spot, j.there) : []));
  const marks: Work['marks'] = cones
    .map(([u, v], k) => ({
      ...fromStand(g, u, v, luck(g.stand, k + 9) * 6),
      gear: 'cone' as const,
    }))
    .filter(
      (p) =>
        busy.every((r) => away(r, p.x, p.y) > 0.4) &&
        docked.every((t) => farFrom(p.x, p.y, t.a, t.b) > t.half),
    );
  const [main, track] = c.mains;
  marks.push({ ...fromStand(g, wheel, 0), gear: 'chock' });
  for (const side of [1, -1]) marks.push({ ...fromStand(g, main, side * track), gear: 'chock' });
  return { shape: c, jobs, people, marks };
}
export const planWork = (...args: Parameters<typeof workSteps>): Work | null =>
  whole(workSteps(...args));

// -----------------------------------------------------------------------------------------------
// What is where at a moment.

/** One thing to draw. */
export interface Placed extends Spot {
  gear: Gear;
  /** How high its load is, m, or how large a cone is that somebody puts down. */
  lift: number;
  /** Meters that its wheels have rolled, and how they are turned. */
  rolled: number;
  bend: number;
  /** It drives, or its load goes up or down. */
  moves: boolean;
  luck: number;
}

/** Where a job is: at home, on its way (seconds), at work (seconds since and left), on its way back. */
type Moment =
  { is: 'home' } | { is: 'there' | 'back'; t: number } | { is: 'work'; t: number; left: number };

export function momentOf(j: Job, time: number, came: number, goes: number, chance: number): Moment {
  const back = j.home.seconds;
  if (j.slot.unit === 'tug') {
    // It comes shortly before the departure; some stand there all day.
    if (goes === Infinity) return chance < 0.3 ? { is: 'work', t: 1e6, left: 1e6 } : { is: 'home' };
    // From then on it is with the aircraft, see pushback.ts.
    if (time >= goes) return { is: 'home' };
    const start = goes - 110 - chance * 40;
    if (start < came + 60 || time < start) return { is: 'home' };
    if (time < start + j.there.seconds) return { is: 'there', t: time - start };
    return { is: 'work', t: time - start - j.there.seconds, left: 1e6 };
  }
  const always = came === -Infinity;
  const first = always ? -ROUND * (1 + chance) : came;
  const last = goes - 64 - back;
  if (j.end > 1e8) {
    // It stays until shortly before the departure.
    const start = always ? -Infinity : came + j.begin;
    if (time < start || last < start + j.there.seconds + 20) return { is: 'home' };
    if (time < start + j.there.seconds) return { is: 'there', t: time - start };
    if (time < last) return { is: 'work', t: time - start - j.there.seconds, left: last - time };
    return time < last + back ? { is: 'back', t: time - last } : { is: 'home' };
  }
  const base = first + Math.floor((time - first) / ROUND) * ROUND;
  const start = base + j.begin;
  const stop = Math.min(base + j.end, last);
  const arrives = start + j.there.seconds;
  if (time < start || stop < arrives + 30) return { is: 'home' };
  if (time < arrives) return { is: 'there', t: time - start };
  if (time < stop) return { is: 'work', t: time - arrives, left: stop - time };
  return time < stop + back ? { is: 'back', t: time - stop } : { is: 'home' };
}

/** How long a load takes to its height, s. */
const RISES = 11;
const PARTS: Readonly<Record<Exclude<Unit, 'train'>, Gear>> = {
  tower: 'tower',
  ...{ power: 'power', tug: 'tug', belt: 'belt', fuel: 'fuel', food: 'food', stairs: 'stairs' },
};
/** How a load is carried while nobody needs it, m. */
const LOW: Partial<Record<Unit, number>> = { belt: 0.25, stairs: -0.25 };

function put(
  out: Placed[],
  slot: Slot,
  way: (back: number) => Spot,
  rest: Omit<Placed, 'gear' | 'x' | 'y' | 'turn' | 'luck'>,
  chance: number,
): void {
  if (slot.unit !== 'train') {
    out.push({ gear: PARTS[slot.unit], ...way(0), ...rest, luck: chance });
    return;
  }
  out.push({ gear: 'tractor', ...way(0), ...rest, luck: chance });
  for (let k = 0; k < slot.carts; k++)
    out.push({ gear: 'cart', ...way(HITCH + CART * k), ...rest, bend: 0, luck: chance });
}

/** Everything at a gate. Without `work` nobody does anything. */
export function gearAt(
  gate: Gate,
  slots: readonly Slot[],
  work: Work | null,
  time: number,
  came: number,
  goes: number,
): Placed[] {
  const out: Placed[] = [];
  slots.forEach((slot, k) => {
    const chance = luck(gate.stand, k + 80);
    const low = LOW[slot.unit] ?? 0;
    const j = work?.jobs[k];
    const m: Moment = j ? momentOf(j, time, came, goes, chance) : { is: 'home' };
    if (!j || m.is === 'home') {
      const still = { lift: low, rolled: 0, bend: 0, moves: false };
      put(out, slot, (back) => moved(slot, -back), still, chance);
    } else if (m.is === 'work') {
      const up = smooth(Math.min(m.t, m.left) / RISES);
      const rolled = j.there.after(1e9).rolled;
      const state = { lift: low + (j.lift - low) * up, rolled, bend: 0, moves: up < 1 };
      put(out, slot, (back) => j.there.at(j.there.long - back), state, chance);
    } else {
      const d = m.is === 'there' ? j.there : j.home;
      const { way, rolled } = d.after(m.t);
      const state = { lift: low, rolled, bend: d.bend(way), moves: true };
      const pulled = (back: number) =>
        way < back && d === j.home && slot.unit === 'train'
          ? j.there.at(j.there.long + way - back)
          : d.at(way - back);
      put(out, slot, pulled, state, chance);
    }
  });
  work?.marks.forEach((p, k) => {
    // They are put down one after another and taken away before the departure.
    const from = came + 30 + k * 3.5;
    const to = goes - 40 - k * 1.5;
    const size = Math.min(1, (time - from) / 0.5, (to - time) / 0.5);
    if (size > 0) out.push({ ...p, lift: size, rolled: 0, bend: 0, moves: false, luck: 0 });
  });
  return out;
}
