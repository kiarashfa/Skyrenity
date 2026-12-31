import type { Craft } from './craft.ts';
import { circle, comeBy, leaveBy } from './air.ts';
import {
  clear,
  type Drive,
  drive,
  type Leg,
  limitsOf,
  poseOn,
  restOf,
  type Standing,
  type Traffic,
} from './drive.ts';
import { away, type Doing, half, Plan, room, ROW, type Shape } from './plan.ts';
import { type Span, Tower, type Use } from './tower.ts';
import { Track } from './track.ts';
import { type End, LANE, LEAD, type Point, RUNWAY, type Stand, type Step, Ways } from './ways.ts';

/** Nose wheel ahead of the middle of each class of place, m (airfield.py). */
/** Fastest turn of an aircraft that is pushed, rad/s: the noses of large ones swing far. */
const turnsOf = (c: Craft): number => (c.place === 4 ? 0.05 : 0.075);
const WHEEL = [1.75, 3.7, 5.0, 12.8, 22.3];
/** Longest wait at a runway, s. */
const PATIENCE = 300;

/** One aircraft with its plan. */
export interface Flight {
  id: number;
  craft: Craft;
  /** Number of its kind in the model file and of its airline. */
  kind: number;
  carrier: number;
  plan: Plan;
  what: 'leave' | 'come' | 'circle';
  end: End;
  /** Numbers of the stands, -1 for the sky. */
  from: number;
  to: number;
  /** Seconds of the plan in which it needs runways, one bit each. */
  gates: Gate[];
  /** Second of the touchdown, or null. */
  touch: number | null;
}
export interface Gate {
  kind: Use;
  at: number;
  until: number;
  mask: number;
  /** When it is where other runways cross. */
  over: Span;
}

/** An aircraft at a stand. */
export interface Guest extends Standing {
  /** Ways beside it, and how much room is left between it and their middle, m. */
  beside: { edge: number; room: number }[];
  stand: number;
  kind: number;
  carrier: number;
}

const angle = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** What a landing takes of its runway. */
const landGate = (mask: number, touch: number, left: number): Gate => ({
  ...{ kind: 'land', at: touch - 45, until: touch + left, mask, over: [touch - 18, touch + 30] },
});

/** Where the wheels touch, along the pavement. */
const touchOf = (e: End, c: Craft) => e.displaced + (c.place > 1 ? 330 : 110);

/** One airport with its network, its tower and all plans of its aircraft. */
export class Field implements Traffic {
  readonly tower: Tower;
  readonly flights: Flight[] = [];
  readonly standing: Guest[] = [];
  /** How often no plan was found, by reason. */
  readonly misses: Record<string, number> = {};
  private last = 0;

  constructor(readonly ways: Ways) {
    this.tower = new Tower(ways.ends);
  }

  private miss(why: string): null {
    this.misses[why] = (this.misses[why] ?? 0) + 1;
    return null;
  }

  get plans(): readonly Flight[] {
    return this.flights;
  }

  /** Where the middle of an aircraft is on a stand. */
  spot(stand: Stand, craft: Craft): { x: number; y: number; turn: number } {
    const on = WHEEL[stand.place]! - craft.wheel;
    const { x, y, turn } = stand;
    return { x: x + Math.cos(turn) * on, y: y + Math.sin(turn) * on, turn };
  }

  /** Where an aircraft stands that has just come: its nose away from the lane. */
  private berth(stand: Stand, craft: Craft): { x: number; y: number; turn: number } {
    const lead = this.ways.links[stand.node]!.find((s) => this.ways.edges[s.edge]!.kind === LEAD);
    const turn = lead ? this.ways.turnAt(lead, false) + Math.PI : stand.turn;
    if (angle(turn, stand.turn) < 0.8) return this.spot(stand, craft);
    return { x: stand.x, y: stand.y, turn };
  }

  /** Puts an aircraft on a stand. */
  park(
    stand: number,
    craft: Craft,
    kind: number,
    carrier: number,
    from = -Infinity,
    at = this.spot(this.ways.stands[stand]!, craft),
  ): Guest {
    const beside = this.beside({ ...at, craft });
    const g = { ...at, beside, craft, stand, kind, carrier, from, to: Infinity };
    this.standing.push(g);
    return g;
  }

  /** Ways that lead close past an aircraft. */
  private beside(g: Shape): Guest['beside'] {
    const out: Guest['beside'] = [];
    const reach = half(g.craft) + 40;
    this.ways.edges.forEach((e, edge) => {
      if (e.kind === LEAD || e.kind === RUNWAY) return;
      let least = Infinity;
      for (let k = 1; k < e.points.length; k++) {
        const [a, b] = [e.points[k - 1]!, e.points[k]!];
        const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
        const f = ((g.x - a[0]) * ux + (g.y - a[1]) * uy) / Math.max(1e-6, ux * ux + uy * uy);
        const at = Math.min(1, Math.max(0, f));
        const [x, y] = [a[0] + ux * at, a[1] + uy * at];
        if (Math.hypot(x - g.x, y - g.y) > reach) continue;
        for (let s = 0; s <= 1; s += 1 / Math.max(1, Math.ceil(Math.hypot(ux, uy) / 6))) {
          least = Math.min(least, away(g, a[0] + ux * s, a[1] + uy * s));
        }
        least = Math.min(least, away(g, x, y));
      }
      if (least < 40) out.push({ edge, room: least });
    });
    return out;
  }

  /** The aircraft at a stand at a time, or on its way there. */
  guest(stand: number, time: number): Guest | undefined {
    return this.standing.find((g) => g.stand === stand && g.to >= time);
  }

  /** Lets go of everything that ended before a time. */
  forget(before: number): void {
    for (let k = this.flights.length - 1; k >= 0; k--) {
      if (this.flights[k]!.plan.end < before) this.flights.splice(k, 1);
    }
    for (let k = this.standing.length - 1; k >= 0; k--) {
      if (this.standing[k]!.to < before) this.standing.splice(k, 1);
    }
    this.tower.forget(before);
  }

  // ---- Ways on the ground ----

  /** Points of a chain of steps, and for each step its end along them. */
  private chain(steps: readonly Step[]): { points: Point[]; ends: number[] } {
    const points: Point[] = [];
    const ends: number[] = [];
    let far = 0;
    for (const s of steps) {
      points.push(...this.ways.points(s).slice(points.length ? 1 : 0));
      ends.push((far += this.ways.edges[s.edge]!.length));
    }
    return { points, ends };
  }

  /**
   * One drive forward. `before` and `after` are points added at the ends, `skip` the way along the
   * points before the first step begins.
   */
  private leg(steps: readonly Step[], points: Point[], skip: number, c: Craft, rolls = 0): Leg {
    const track = new Track(points, c.place > 1 ? 26 : 11);
    // Rounded corners make the way a little shorter.
    let raw = 0;
    for (let k = 1; k < points.length; k++) {
      raw += Math.hypot(points[k]![0] - points[k - 1]![0], points[k]![1] - points[k - 1]![1]);
    }
    const scale = track.length / raw;
    const parts: { from: number; to: number; speed: number; strip: number }[] = [];
    let far = skip;
    for (const s of steps) {
      const e = this.ways.edges[s.edge]!;
      const large = c.place > 1;
      const speed = e.kind === LEAD ? (large ? 2.6 : 2) : e.kind === LANE ? 5.5 : large ? 10 : 8;
      parts.push({ from: far * scale, to: (far + e.length) * scale, speed, strip: e.strip });
      far += e.length;
    }
    const zones: Leg['zones'] = [];
    for (const p of parts) {
      if (!p.strip) continue;
      const z = zones.at(-1);
      if (z && p.from - z.to < 0.5) {
        z.to = p.to;
        z.mask |= p.strip;
      } else zones.push({ from: p.from, to: p.to, mask: p.strip });
    }
    const runway = rolls * scale;
    const speedAt = (s: number) =>
      s < runway ? c.land : (parts.find((p) => s >= p.from && s < p.to)?.speed ?? 3);
    const slowAt = (s: number) => (s < runway ? c.brake : 0.6);
    return { track, back: false, limits: limitsOf(track, speedAt, slowAt, 0.8), zones, runway };
  }

  /** Makes ways dearer on which others come the other way, and shuts those that are too narrow. */
  private dear(time: number, c: Craft, own?: Guest): (s: Step) => number {
    const shut = new Set<number>();
    for (const g of this.standing) {
      if (g === own || g.to < time) continue;
      for (const b of g.beside) if (b.room < c.span / 2 + 0.6) shut.add(b.edge);
    }
    const busy = new Set<number>();
    for (const f of this.flights) {
      if (f.plan.end < time) continue;
      for (const id of this.used.get(f.id) ?? []) busy.add(id);
    }
    return (s) => (shut.has(s.edge) ? Infinity : busy.has(2 * s.edge + (s.back ? 0 : 1)) ? 2.2 : 1);
  }
  /** Steps of each flight. */
  private readonly used = new Map<number, number[]>();
  private note(id: number, steps: readonly Step[]): void {
    this.used.set(
      id,
      steps.map((s) => 2 * s.edge + (s.back ? 1 : 0)),
    );
    if (this.used.size > 400) this.used.delete(this.used.keys().next().value!);
  }

  // ---- Out ----

  /** From a stand to the hold line and on to the runway, without times. */
  private wayOut(stand: Stand, g: Guest, end: End, time: number) {
    const c = g.craft;
    const { ways } = this;
    const lead = ways.links[stand.node]!.find((s) => ways.edges[s.edge]!.kind === LEAD);
    if (!lead) return null;
    const goals = new Map<number, number>();
    ways.edges.forEach((e) => {
      if (e.kind !== RUNWAY) return;
      for (const n of [e.a, e.b]) {
        const s = ways.along(end, n);
        if (s !== null && s >= -6 && end.length - s >= c.runway && s < 900) goals.set(n, 1.6 * s);
      }
    });
    const m = ways.to(lead);
    // With the nose toward the lane it just rolls out.
    const ahead = angle(g.turn, ways.turnAt(lead, false)) < 0.8;
    const steps = ways.route(m, goals, {
      dear: this.dear(time, c, g),
      ...(ahead && { turn: ways.turnAt(lead, false) }),
      ends: (s) => angle(ways.turnAt(s, true), end.turn) < 2,
    });
    if (!steps?.length) return null;
    const { points } = this.chain(steps);
    // It is pushed back past the way it will take, until it stands straight on it.
    const first = ways.turnAt(steps[0]!, false);
    const at: Shape = g;
    const need = c.wheel + (c.place > 1 ? 12 : 5);
    const behind = this.behind(m, first, steps[0]!, need);
    const node = ways.nodes[m]!;
    const far = Math.hypot(node[0] - at.x, node[1] - at.y);
    const straight = Math.min(far * 0.45, c.place > 1 ? 24 : 8);
    const [cos, sin] = [Math.cos(at.turn), Math.sin(at.turn)];
    const push = new Track(
      [[at.x, at.y], [at.x - cos * straight, at.y - sin * straight], node, ...behind],
      c.place > 1 ? 24 : 9,
    );
    const slow = c.place > 1 ? 1.7 : 1.4;
    const back: Leg = {
      track: push,
      back: true,
      limits: limitsOf(
        push,
        // A tug turns an aircraft gently, wherever the lines of the map have a corner.
        (s) => {
          const [p, q] = [s - 1, s + 1].map((v) => poseOn({ track: push, back: true }, v, c).turn);
          const turns = Math.abs(Math.atan2(Math.sin(q! - p!), Math.cos(q! - p!))) / 2;
          return Math.min(slow, turnsOf(c) / Math.max(turns, 1e-4));
        },
        () => 0.4,
        0.5,
        0.4,
      ),
      zones: [],
      runway: 0,
    };
    // Forward from there, past the runway node and some way along the runway.
    const s0 = ways.along(end, ways.to(steps.at(-1)!))!;
    const line = s0 + (c.place > 1 ? 70 : 25);
    const lined: Point = [end.from[0] + end.way[0] * line, end.from[1] + end.way[1] * line];
    const start: Point[] = ahead ? [[at.x, at.y]] : [...behind].reverse();
    const forward = this.leg(steps, [...start, ...points, lined], ahead ? far : need, c);
    const own = forward.zones.at(-1);
    if (!own || !((own.mask >> end.runway) & 1)) return null;
    forward.zones.pop();
    const hold = Math.max(1, own.from - c.nose - 2);
    return { steps, back: ahead ? null : back, forward, hold, line, mask: own.mask };
  }

  /** Points of a way that goes on behind a node, away from a direction. */
  private behind(node: number, turn: number, but: Step, need: number): Point[] {
    const { ways } = this;
    let best: Step | null = null;
    let least = 0.6;
    for (const s of ways.links[node]!) {
      if (s.edge === but.edge || ways.edges[s.edge]!.kind === LEAD) continue;
      const off = angle(ways.turnAt(s, false), turn + Math.PI);
      if (off < least) [best, least] = [s, off];
    }
    const from = ways.nodes[node]!;
    const straight = (p: Point, a: number, d: number): Point => [
      p[0] + Math.cos(a) * d,
      p[1] + Math.sin(a) * d,
    ];
    if (!best) return [straight(from, turn + Math.PI, need)];
    const out: Point[] = [];
    let left = need;
    let p = from;
    for (const q of ways.points(best).slice(1)) {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const a = Math.atan2(q[1] - p[1], q[0] - p[0]);
      if (d >= left) return [...out, straight(p, a, left)];
      out.push(q);
      left -= d;
      p = q;
    }
    return [...out, straight(p, ways.turnAt(best, true), left)];
  }

  /** Whether the air is free for rows that begin at a time. */
  private airFree(
    rows: readonly number[],
    start: number,
    c: Craft,
    end: End,
    what: Flight['what'],
  ): boolean {
    const n = rows.length / ROW;
    for (const f of this.flights) {
      const p = f.plan;
      if (p.end < start || p.start > start + n) continue;
      const beside =
        f.what === what &&
        f.end !== end &&
        f.end.runway !== end.runway &&
        angle(f.end.turn, end.turn) < 0.1;
      for (let k = Math.max(0, p.start - start); k < n; k += 2) {
        const time = start + k;
        if (time > p.end) break;
        const [x, y, up] = [rows[k * ROW]!, rows[k * ROW + 1]!, rows[k * ROW + 2]!];
        if (up < 12) continue;
        const i = (time - p.start) * ROW;
        const high = p.rows[i + 2]!;
        if (high < 12 || Math.abs(high - up) > 140) continue;
        const low = Math.min(high, up);
        const keep =
          beside && low < 760
            ? 170
            : c.place < 2 && f.craft.place < 2
              ? 420
              : low < 200
                ? 600
                : 1000;
        if (Math.hypot(p.rows[i]! - x, p.rows[i + 1]! - y) < keep) return false;
      }
    }
    return true;
  }

  /**
   * Plans a departure from a stand, or for a small aircraft a circle around the field. Returns null when
   * there is no way now; later there may be one.
   */
  depart(
    stand: number,
    end: End,
    course: number,
    time: number,
    round?: { left: boolean; end: End },
  ): Flight | null {
    const g = this.guest(stand, time);
    if (!g || g.from > time) return null;
    const { craft: c } = g;
    const way = this.wayOut(this.ways.stands[stand]!, g, end, time);
    if (!way) return this.miss('no way out');
    const back = round && this.wayIn(stand, c, round.end, touchOf(round.end, c), time);
    if (round && !back) return null;
    const id = ++this.last;
    const free: Traffic = {
      plans: this.flights,
      tower: this.tower,
      // Those that it nearly touches while it stands may stay as close as they are.
      standing: this.standing.flatMap((o) => {
        if (o === g) return [];
        const now = Math.hypot(o.x - g.x, o.y - g.y) < 90 ? room(g, o) : Infinity;
        return [now > 0.05 && now < 1.5 ? { ...o, keep: now - 0.04 } : o];
      }),
    };
    const taxi = { ...way.forward, end: way.hold };
    const out = drive(way.back ? [way.back, taxi] : [taxi], c, time, 0, free, id, 200);
    if (typeof out === 'string') return this.miss(`taxi out: ${out}`);
    const { rows } = out;
    // The way onto the runway takes the same time whenever it begins.
    const calm: Traffic = { plans: [], standing: [], tower: new Tower([]) };
    const up = drive([{ ...way.forward, begin: way.hold, zones: [] }], c, 0, 0, calm, id, 30);
    if (typeof up === 'string') return this.miss(`line up: ${up}`);
    const lined = up.rows.length / ROW - 1;
    const air = round ? null : leaveBy(end, way.line, course, c);
    const lifted = this.liftoff(air ?? circle(end, way.line, 0, true, 0, c));
    const busy = lined + lifted + 22;
    // Other runways are only crossed while it rolls.
    const rolling = (from: number): Span => [from + lined - 3, from + lined + lifted + 8];
    const at = poseOn(way.forward, way.hold, c);
    let slot = time + rows.length / ROW - 1;
    const first = slot;
    let tries = 0;
    const latest = slot + PATIENCE;
    let landing: ReturnType<Field['landing']> = null;
    let lap: number[] | null = null;
    for (; ; slot++) {
      if (slot > latest) return this.miss('waited');
      if (!clear({ craft: c, ...at }, slot, free, id)) return this.miss('hold line');
      const ready = this.tower.allFree(way.mask, slot, slot + busy, 'leave', id, rolling(slot));
      if (ready) {
        if (air && this.airFree(air, slot + lined + 1, c, end, 'leave')) break;
        // A circle takes long to work out, so not every second is tried.
        if (round && (slot - first) % 12 === 0) {
          if (++tries > 6) return this.miss('no circle');
          const found = this.around(back!, c, way.line, round, slot + lined + 1, free, id);
          if (found) {
            ({ lap, landing } = found);
            break;
          }
        }
      }
      rows.push(at.x, at.y, 0, at.turn, 0, 0);
    }
    const onto = drive([{ ...way.forward, begin: way.hold, zones: [] }], c, slot, 0, free, id, 30);
    if (typeof onto === 'string') return this.miss('onto the runway');
    const doing: { from: number; what: Doing }[] = [
      ...(way.back ? [{ from: 0, what: 'push' as const }] : []),
      { from: way.back ? out.ends[0]! + restOf(c) : 0, what: 'taxi out' },
      { from: out.ends.at(-1)!, what: 'hold' },
      { from: slot - time, what: 'takeoff' },
    ];
    rows.push(...onto.rows.slice(ROW), ...(air ?? lap!));
    doing.push({ from: slot - time + lined + lifted, what: round ? 'pattern' : 'climb' });
    this.tower.take(way.mask, slot, slot + busy, 'leave', c.place === 4, id, rolling(slot));
    this.book(out, id);
    g.to = time;
    let to = -1;
    if (landing) {
      const touch = slot + lined + lap!.length / ROW;
      this.land(landing, touch, c, id);
      doing.push(
        { from: touch - time, what: 'landing' },
        { from: touch - time + landing.drive.left, what: 'taxi in' },
      );
      rows.push(...landing.drive.rows.slice(ROW));
      to = stand;
    }
    const plan = new Plan(c, time, rows, doing);
    const lapEnd = landing ? slot + lined + lap!.length / ROW : 0;
    const gates: Gate[] = [
      ...this.gatesOf(out, time),
      {
        ...{ kind: 'leave' as const, at: slot - time, until: slot - time + busy, mask: way.mask },
        over: rolling(slot - time),
      },
      ...(landing ? [landGate(landing.mask, lapEnd - time, landing.drive.left)] : []),
      ...(landing ? this.gatesOf(landing.drive, time) : []),
    ];
    const touch = landing ? slot + lined + lap!.length / ROW - time : null;
    const flight: Flight = {
      id,
      craft: c,
      kind: g.kind,
      carrier: g.carrier,
      plan,
      what: round ? 'circle' : 'leave',
      end,
      from: stand,
      to,
      gates,
      touch,
    };
    this.note(id, [...way.steps, ...(landing?.steps ?? [])]);
    this.flights.push(flight);
    if (to >= 0) {
      this.park(to, c, g.kind, g.carrier, plan.end, this.berth(this.ways.stands[to]!, c));
    }
    return flight;
  }

  private gatesOf(d: Drive, start: number): Gate[] {
    return d.crossed.map((z) => {
      const [at, until] = [z.from - start, z.to - start];
      return { kind: 'cross', at, until, mask: z.mask, over: [at, until] };
    });
  }

  /** Seconds until the wheels leave the ground. */
  private liftoff(rows: readonly number[]): number {
    let k = 0;
    while (k < rows.length / ROW && rows[k * ROW + 2]! <= 0) k++;
    return k;
  }

  private book(d: Drive, id: number): void {
    for (const z of d.crossed) this.tower.take(z.mask, z.from, z.to, 'cross', false, id);
  }

  /** A circle that ends on a free runway: the downwind leg grows until it does. */
  private around(
    way: NonNullable<ReturnType<Field['wayIn']>>,
    c: Craft,
    begin: number,
    round: { left: boolean; end: End },
    start: number,
    free: Traffic,
    id: number,
  ) {
    for (let wide = 0; wide <= 3600; wide += 600) {
      const lap = circle(round.end, begin, touchOf(round.end, c), round.left, wide, c);
      if (!this.airFree(lap, start, c, round.end, 'circle')) continue;
      const landing = this.landing(way, c, start + lap.length / ROW - 1, free, id);
      if (landing) return { lap, landing };
    }
    return null;
  }

  /** Whether an aircraft may stand somewhere from a time on: earlier plans still count on the room. */
  private mayStay(
    c: Craft,
    at: { x: number; y: number; turn: number },
    from: number,
    id: number,
  ): boolean {
    const only: Traffic = { plans: this.flights, tower: this.tower, standing: [] };
    let last = from;
    for (const f of this.flights) last = Math.max(last, f.plan.end);
    for (let t = from; t <= last; t += 0.5) {
      if (!clear({ craft: c, ...at }, t, only, id)) return false;
    }
    return true;
  }

  /** Takes back a flight that will not come: it went around, and its stand is free again. */
  cancel(id: number): void {
    const k = this.flights.findIndex((f) => f.id === id);
    const f = this.flights[k];
    if (!f) return;
    this.flights.splice(k, 1);
    this.tower.drop(id);
    const g = this.standing.findIndex((q) => q.stand === f.to && q.from === f.plan.end);
    if (g >= 0) this.standing.splice(g, 1);
  }

  // ---- In ----

  /** From the touchdown to a stand, without times. */
  private wayIn(stand: number, c: Craft, end: End, touch: number, time: number) {
    const { ways } = this;
    const s = ways.stands[stand]!;
    const at = this.berth(s, c);
    const stop = touch + (c.land ** 2 - 14 ** 2) / (2 * c.brake) + 40;
    const nodes = new Map<number, number>();
    for (const e of ways.edges) {
      if (e.kind !== RUNWAY) continue;
      for (const n of [e.a, e.b]) {
        const far = ways.along(end, n);
        if (far !== null && far >= stop) nodes.set(n, far);
      }
    }
    const dear = this.dear(time, c, this.guest(stand, time));
    let best: { steps: Step[]; far: number } | null = null;
    let least = Infinity;
    for (const [n, far] of [...nodes].sort((a, b) => a[1] - b[1]).slice(0, 7)) {
      const steps = ways.route(n, new Map([[s.node, 0]]), { turn: end.turn, dear });
      if (!steps?.length) continue;
      const cost = this.chain(steps).ends.at(-1)! + 1.2 * (far - stop);
      if (cost < least) [best, least] = [{ steps, far }, cost];
    }
    if (!best) return this.miss('no way in');
    const { steps, far } = best;
    const { points } = this.chain(steps);
    const from: Point = [end.from[0] + end.way[0] * touch, end.from[1] + end.way[1] * touch];
    // The last meters are straight into the stand.
    points.pop();
    const near = points.at(-1)!;
    const room = Math.hypot(near[0] - at.x, near[1] - at.y);
    const straight = Math.min(room * 0.45, c.place > 1 ? 24 : 8);
    points.push(
      [at.x - Math.cos(at.turn) * straight, at.y - Math.sin(at.turn) * straight],
      [at.x, at.y],
    );
    const leg = this.leg(steps, [from, ...points], far - touch, c, far - touch);
    // Its own strip is part of the landing.
    const own = leg.zones[0];
    let mask = 1 << end.runway;
    if (own && own.from < leg.runway + 1) {
      leg.zones.shift();
      leg.strip = own.to;
      mask |= own.mask;
    } else leg.strip = leg.runway + 40;
    return { leg, steps, mask, at };
  }

  /** The same at a time, when nobody is in the way. */
  private landing(
    way: NonNullable<ReturnType<Field['wayIn']>>,
    c: Craft,
    time: number,
    t: Traffic,
    id: number,
  ) {
    const { leg, steps, mask, at } = way;
    const d = drive([leg], c, time, c.land, t, id, 260);
    if (typeof d === 'string') return this.miss(`taxi in: ${d}`);
    if (!d.left) return this.miss('taxi in');
    if (!this.tower.allFree(mask, time - 45, time + d.left, 'land', id, [time - 18, time + 30])) {
      return this.miss('runway taken');
    }
    if (!this.mayStay(c, at, time + d.rows.length / ROW - 1, id))
      return this.miss('no room to stay');
    return { drive: d, steps, mask };
  }

  private land(
    l: NonNullable<ReturnType<Field['landing']>>,
    touch: number,
    c: Craft,
    id: number,
  ): void {
    this.tower.take(l.mask, touch - 45, touch + l.drive.left, 'land', c.place === 4, id, [
      touch - 18,
      touch + 30,
    ]);
    this.book(l.drive, id);
  }

  /** Plans an arrival that touches down at a time. */
  arrive(
    stand: number,
    c: Craft,
    kind: number,
    carrier: number,
    end: End,
    course: number,
    time: number,
  ): Flight | null {
    if (this.guest(stand, time - 400)) return this.miss('stand taken');
    const touch = touchOf(end, c);
    if (end.length - touch < c.runway * 0.72) return this.miss('runway short');
    if (!this.tower.free(end.runway, time - 45, time + 40, 'land', -1, [time - 18, time + 30])) {
      return this.miss('slot taken');
    }
    const rows = comeBy(end, touch, course, c);
    const start = time - rows.length / ROW + 1;
    if (!this.airFree(rows, start, c, end, 'come')) return this.miss('air');
    const id = ++this.last;
    const way = this.wayIn(stand, c, end, touch, time);
    const l = way && this.landing(way, c, time, this, id);
    if (!l) return null;
    // Its place has to be free of the neighbors that stand there when it comes.
    this.land(l, time, c, id);
    const plan = new Plan(
      c,
      start,
      [...rows, ...l.drive.rows.slice(ROW)],
      [
        { from: 0, what: 'approach' },
        { from: time - start, what: 'landing' },
        { from: time - start + l.drive.left, what: 'taxi in' },
      ],
    );
    const flight: Flight = {
      id,
      craft: c,
      kind,
      carrier,
      plan,
      what: 'come',
      end,
      from: -1,
      to: stand,
      gates: [landGate(l.mask, time - start, l.drive.left), ...this.gatesOf(l.drive, start)],
      touch: time - start,
    };
    this.note(id, l.steps);
    this.flights.push(flight);
    this.park(stand, c, kind, carrier, plan.end, this.berth(this.ways.stands[stand]!, c));
    return flight;
  }
}
