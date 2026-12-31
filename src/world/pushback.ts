import type { ParkedKind } from './airfields.ts';
import { WHEEL } from './bridges.ts';
import { Drive, type Piece, type Spot, waysTo } from './drives.ts';
import {
  atCraft,
  BAR,
  craftShape,
  type CraftShape,
  luck,
  type Slot,
  type Step,
  type Surroundings,
  type Walker,
} from './service.ts';

/**
 * An aircraft that is pushed out of its gate. All times are those of its plan: that clock stands still while the
 * aircraft waits for somebody.
 */
export interface Push {
  id: number;
  stand: number;
  /** It begins to roll back, it stands, and it taxis by itself, s. */
  begins: number;
  stops: number;
  leaves: number;
  /** Middle of its wing and the direction of its nose. */
  pose: (clock: number) => Spot;
}

/** The tug lets go so many seconds after the aircraft has stopped. */
const FREE = 17;
/** Steps in which ways are kept, s. */
const STEP = 0.5;
const WALK = 1.32;
const JOG = 1.95;
/** People leave their work so long before, s, and go home so long after the aircraft has begun to taxi. */
const CALL = 84;
const AFTER = 12;
const TUG = { radius: 4.6, ahead: 3.6, behind: 3.4, half: 1.5 } as const;

type P2 = readonly [number, number];
const around = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (v: number) => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};
/** A place ahead and to the left of something. */
const from = (s: Spot, [ahead, left]: P2): P2 => [
  s.x + Math.cos(s.turn) * ahead - Math.sin(s.turn) * left,
  s.y + Math.sin(s.turn) * ahead + Math.cos(s.turn) * left,
];

/** Where a tug is, and how far its wheels have rolled. */
export interface Towing extends Spot {
  rolled: number;
  bend: number;
}

/** Somebody's way over some places, at an even speed, from one moment on. */
class Walk {
  readonly long: number;
  readonly end: number;
  constructor(
    private readonly points: readonly P2[],
    readonly begin: number,
    readonly speed: number,
  ) {
    this.long = points.reduce(
      (n, p, k) => (k ? n + Math.hypot(p[0] - points[k - 1]![0], p[1] - points[k - 1]![1]) : 0),
      0,
    );
    this.end = begin + this.long / speed;
  }
  at(time: number): { x: number; y: number; turn: number; way: number } {
    const way = clamp((time - this.begin) * this.speed, 0, this.long);
    let left = way;
    for (let k = 1; k < this.points.length; k++) {
      const [a, b] = [this.points[k - 1]!, this.points[k]!];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (left > long && k < this.points.length - 1) {
        left -= long;
        continue;
      }
      const f = long ? Math.min(1, left / long) : 1;
      const turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
      return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, turn, way };
    }
    const p = this.points.at(-1)!;
    return { x: p[0], y: p[1], turn: 0, way };
  }
}

/** One of the crew: where they walk beside the aircraft, and what they do then. */
interface Member {
  walker: Walker;
  /** To the aircraft, and beside it. */
  come: Walk;
  beside: P2;
  /** Places beside the rolling aircraft every half second: x, y, meters walked. */
  rows: Float64Array;
  /** The one with the headset pulls the pin first. */
  pin: Walk | null;
  away: Walk;
  waves: boolean;
}

/** Tug and crew of one pushback. Everything follows from the time alone. */
export class Pushback {
  private readonly shape: CraftShape;
  /** From the middle of the wing to that of the stand, m: shapes are told from there. */
  private readonly shift: number;
  private readonly wheel: number;
  /** Places of the tug every half second: x, y, turn, meters rolled. */
  private readonly rows: Float64Array;
  private readonly crew: Member[];
  /** The aircraft at its end. */
  private readonly last: Spot;

  constructor(
    readonly push: Push,
    kind: ParkedKind,
    place: number,
    private readonly near: Surroundings,
    slot: Slot | null,
    people: readonly Walker[],
  ) {
    this.shape = craftShape(kind, place)!;
    this.shift = WHEEL[place]! - kind.wheel;
    this.wheel = kind.wheel;
    this.last = push.pose(push.stops);
    this.rows = this.follow();
    if (slot) this.search = this.wayHome(slot);
    this.crew = people.slice(0, 3).map((w, k) => this.member(w, k));
  }

  /** The bar points where the nose wheel comes from; the tug is at its end. */
  private follow(): Float64Array {
    const { begins, stops, pose } = this.push;
    const n = Math.ceil((stops - begins) / STEP) + 1;
    const noses = Array.from({ length: n }, (_, k) =>
      from(pose(begins + k * STEP), [this.wheel, 0]),
    );
    const out = new Float64Array(4 * n);
    let way = pose(begins).turn + Math.PI;
    let rolled = 0;
    for (let k = 0; k < n; k++) {
      const [a, b] = [noses[Math.max(0, k - 5)]!, noses[Math.min(n - 1, k + 5)]!];
      const back = pose(begins + k * STEP).turn + Math.PI;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1.2) {
        // The nose wheel turns only so far.
        const wish = back + clamp(around(Math.atan2(b[1] - a[1], b[0] - a[0]) - back), -1.1, 1.1);
        way += clamp(around(wish - way), -0.09, 0.09);
      }
      const [x, y] = from({ x: noses[k]![0], y: noses[k]![1], turn: way }, [-BAR, 0]);
      if (k) rolled += Math.hypot(x - out[4 * k - 4]!, y - out[4 * k - 3]!);
      out.set([x, y, way, rolled], 4 * k);
    }
    return out;
  }

  /** Clear of the aircraft at its end. */
  private clearOf(x: number, y: number): boolean {
    const [c, s] = [Math.cos(this.last.turn), Math.sin(this.last.turn)];
    const [dx, dy] = [x - this.last.x, y - this.last.y];
    return !atCraft(this.shape, dx * c + dy * s + this.shift, dy * c - dx * s, true);
  }

  /** What is known about squares of two thirds of a meter. */
  private readonly squares = new Map<number, boolean>();
  private passable(x: number, y: number): boolean {
    const [i, j] = [Math.round(x * 1.5), Math.round(y * 1.5)];
    const key = (i + 32768) * 65536 + j + 32768;
    let known = this.squares.get(key);
    if (known === undefined) this.squares.set(key, (known = this.near.passable(i / 1.5, j / 1.5)));
    return known;
  }

  /** Back from the nose, around, and to its place at the gate: tries one way after the other. */
  private *wayHome(slot: Slot): Generator<undefined, Drive | null, undefined> {
    const { rows } = this;
    const [x, y, turn] = rows.subarray(rows.length - 4) as unknown as [number, number, number];
    const start: Spot = { x, y, turn };
    const { radius, ahead, behind, half } = TUG;
    const ok = (d: Drive, strict: boolean) => {
      const n = Math.ceil(d.long / 0.9);
      for (let k = 2; k <= n; k++) {
        const at = d.at((d.long * k) / n);
        for (const u of [ahead, 0, -behind])
          for (const v of [-half, half]) {
            const [px, py] = from(at, [u, v]);
            // The first meters are straight back from the nose.
            if (k * 0.9 > 5 && !this.clearOf(px, py)) return false;
            if (strict && !this.passable(px, py)) return false;
          }
      }
      return true;
    };
    const all: Drive[] = [];
    for (const d of [6, 9, 13])
      for (const angle of [1.57, 1.05, 2.2])
        for (const bend of [1, -1] as const) {
          const first: Piece[] = [
            { bend: 0, long: d, back: true },
            { bend, long: angle * radius, back: true },
          ];
          const { end } = new Drive(start, first, radius);
          for (const w of waysTo(end, slot, radius).slice(0, 3))
            all.push(new Drive(start, [...first, ...w], radius));
        }
    all.sort((p, q) => p.long - q.long);
    const near = all.filter((d) => d.long < 420);
    // The shortest one on which nothing is in the way; else one that only keeps clear of its own aircraft.
    for (const strict of [true, false])
      for (const d of near) {
        yield;
        if (ok(d, strict)) return d;
      }
    return null;
  }

  private search: Generator<undefined, Drive | null, undefined> | null = null;
  private way: Drive | null = null;
  /** Goes on with looking for the way home for some milliseconds; it has to be known before the push begins. */
  think(ms: number): void {
    const until = performance.now() + ms;
    while (this.search) {
      const { done, value } = this.search.next();
      if (done) [this.way, this.search] = [value, null];
      else if (performance.now() >= until) return;
    }
  }
  private get home(): Drive | null {
    if (this.search) this.think(Infinity);
    return this.way;
  }

  /** The tug from the first meter until it is back in its place; null before and after. */
  tug(clock: number): Towing | null {
    const { begins, stops } = this.push;
    if (clock < begins || !this.home) return null;
    const { rows } = this;
    const last = rows.length / 4 - 1;
    const f = clamp((Math.min(clock, stops) - begins) / STEP, 0, last);
    const k = Math.min(last - 1, Math.floor(f));
    const g = f - k;
    const v = (c: number) => rows[4 * k + c]! + (rows[4 * k + 4 + c]! - rows[4 * k + c]!) * g;
    if (clock < stops + FREE) return { x: v(0), y: v(1), turn: v(2), rolled: v(3), bend: 0 };
    const t = clock - stops - FREE;
    if (t >= this.home.seconds) return null;
    const { way, rolled } = this.home.after(t);
    return { ...this.home.at(way), rolled: v(3) + rolled, bend: this.home.bend(way) };
  }

  /** Until when tug and crew are on their way. */
  get over(): number {
    return Math.max(this.push.leaves + 160, this.push.stops + FREE + (this.home?.seconds ?? 0));
  }

  // ---------------------------------------------------------------------------------------------
  // The crew.

  private member(walker: Walker, k: number): Member {
    const { begins, stops, leaves, pose } = this.push;
    const { shape: c, shift } = this;
    const nose = c.nose - shift;
    const tail = c.tail - shift;
    const start = pose(begins);
    const side = this.side();
    // One beside the nose wheel, one behind each wing.
    const lateral = Math.min(c.span * 0.72, 11);
    const wing = c.wing[3] - shift - 2.2;
    const beside: P2 =
      k === 0 ? [this.wheel + 1.3, -(c.half + 2.3)] : [wing, k === 1 ? -lateral : lateral];
    const call = begins - CALL - (k === 2 ? 14 : 0);
    const at = walker.work.at(call);
    const goal = from(start, beside);
    // To the other side one walks around the tail.
    const [cs, sn] = [Math.cos(start.turn), Math.sin(start.turn)];
    const left = (at.y - start.y) * cs - (at.x - start.x) * sn;
    const past: P2[] =
      left * beside[1] < 0
        ? [
            from(start, [tail - 3, Math.sign(left) * 2]),
            from(start, [tail - 3, -Math.sign(left) * 2]),
          ]
        : [];
    const points: P2[] = [[at.x, at.y], ...past, goal];
    const long = new Walk(points, 0, 1).long;
    const come = new Walk(points, call, Math.max(WALK, long / (begins - call - 6)));

    const n = Math.ceil((stops - begins) / STEP) + 1;
    const rows = new Float64Array(3 * n);
    for (let i = 0; i < n; i++) {
      const p = from(pose(begins + i * STEP), beside);
      const way = i ? Math.hypot(p[0] - rows[3 * i - 3]!, p[1] - rows[3 * i - 2]!) : 0;
      rows.set([p[0], p[1], i ? rows[3 * i - 1]! + way : 0], 3 * i);
    }

    // Afterwards they stand together where the pilot sees them and no wing comes by.
    const { last } = this;
    const own = from(last, beside);
    const pin =
      k === 0 ? new Walk([own, from(last, [this.wheel + 0.25, -1.25])], stops + 4, WALK) : null;
    const wave = from(last, [nose + 2 - k * 2, side * (c.span + 5)]);
    const crosses = beside[1] * side < 0;
    const front: P2[] = crosses ? [from(last, [nose + 7, 0])] : [];
    const begin = k === 0 ? stops + FREE + 3 : crosses ? stops + FREE + 13 : stops + 9;
    const away: P2[] = [pin ? from(last, [this.wheel + 0.25, -1.25]) : own, ...front, wave];
    const far = new Walk(away, 0, 1).long;
    const speed = clamp(far / (leaves - 9 - begin), WALK, 2.6);
    return {
      ...{ walker, come, beside, rows, pin },
      away: new Walk(away, begin, speed),
      waves: k === 0 || luck(this.push.id, k) < 0.5,
    };
  }

  /** The side on which nobody is in the way when the aircraft taxis off: 1 left, -1 right. */
  private side(): 1 | -1 {
    const { leaves, pose } = this.push;
    const { last, shape: c, shift } = this;
    const [cs, sn] = [Math.cos(last.turn), Math.sin(last.turn)];
    const room = (side: number) => {
      const [x, y] = from(last, [c.nose - shift + 1, side * (c.span + 5)]);
      let least = Infinity;
      for (let t = 0; t <= 34; t += 2) {
        const p = pose(leaves + t);
        const [dx, dy] = [x - p.x, y - p.y];
        const ahead = dx * Math.cos(p.turn) + dy * Math.sin(p.turn);
        const beside = Math.abs(dy * Math.cos(p.turn) - dx * Math.sin(p.turn));
        if (ahead < c.nose - shift + 2 && ahead > c.tail - shift)
          least = Math.min(least, beside - c.span);
      }
      return least;
    };
    const [left, right] = [room(1), room(-1)];
    if (Math.abs(left - right) > 1.5 && Math.min(left, right) < 6) return left > right ? 1 : -1;
    // Else toward their gate, so that the way home is short.
    const { x, y } = this.near.gate;
    return (y - last.y) * cs - (x - last.x) * sn > 0 ? 1 : -1;
  }

  /** What one of the crew does; null while they live their usual life. `time` is the clock of the flight. */
  walker(k: number, clock: number, time: number): Step | null {
    const m = this.crew[k];
    const { begins, stops, leaves, pose } = this.push;
    if (!m || clock < m.come.begin) return null;
    const step = (
      p: { x: number; y: number },
      turn: number,
      walks: number,
      since: number,
      waves = false,
    ): Step => ({ x: p.x, y: p.y, turn, walks, since, stop: k, ...(waves && { waves }) });
    /** On a way, then standing at its end with the eyes on something. */
    const on = (w: Walk, look: P2, waves = false): Step => {
      const p = w.at(clock);
      const to = Math.atan2(look[1] - p.y, look[0] - p.x);
      const rest = clock - w.end;
      if (rest < 0) return step(p, p.turn, 1, p.way / WALK);
      const f = w.long > 0.1 ? smooth(rest / 0.8) : 1;
      return step(p, p.turn + around(to - p.turn) * f, 1 - f, f < 1 ? p.way / WALK : rest, waves);
    };
    const nose = (t: number) => from(pose(t), [this.wheel, 0]);
    if (clock < begins) return on(m.come, nose(begins));
    if (clock < stops) {
      const f = (clock - begins) / STEP;
      const i = Math.min(m.rows.length / 3 - 2, Math.floor(f));
      const v = (c: number) =>
        m.rows[3 * i + c]! + (m.rows[3 * i + 3 + c]! - m.rows[3 * i + c]!) * (f - i);
      const [dx, dy] = [
        m.rows[3 * i + 3]! - m.rows[3 * i]!,
        m.rows[3 * i + 4]! - m.rows[3 * i + 1]!,
      ];
      const speed = Math.hypot(dx, dy) / STEP;
      const p = { x: v(0), y: v(1) };
      const look = nose(clock);
      const still = Math.atan2(look[1] - p.y, look[0] - p.x);
      const walks = smooth(speed / 0.5);
      const way = speed > 0.02 ? Math.atan2(dy, dx) : still;
      return step(p, still + around(way - still) * walks, walks, v(2) / WALK);
    }
    if (clock < m.away.begin) {
      if (m.pin) return on(m.pin, nose(stops));
      const p = from(this.last, m.beside);
      const look = nose(stops);
      return step(
        { x: p[0], y: p[1] },
        Math.atan2(look[1] - p[1], look[0] - p[0]),
        0,
        clock - stops,
      );
    }
    const leave = leaves + AFTER + k * 1.7;
    if (clock < leave) {
      const waves = m.waves && clock > leaves - 8 && clock < leaves + 9;
      return on(m.away, from(pose(clock), [this.wheel, 0]), waves);
    }
    // Home: they join their usual round at the first moment at which they can be there.
    const at = m.away.at(leave);
    const began = time - (clock - leave);
    let takes = 0;
    let b: { x: number; y: number };
    do b = m.walker.rest.at(began + ++takes);
    while (takes < 200 && Math.hypot(at.x - b.x, at.y - b.y) > JOG * takes);
    if (time >= began + takes) return null;
    const w = new Walk(
      [
        [at.x, at.y],
        [b.x, b.y],
      ],
      leave,
      Math.hypot(at.x - b.x, at.y - b.y) / takes,
    );
    const p = w.at(clock);
    return step(p, p.turn, 1, p.way / WALK);
  }
}
