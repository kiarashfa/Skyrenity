import { DEG, type Geo, LocalFrame } from '../sim/math/geo.ts';
import type { Push } from '../world/pushback.ts';
import { pose as bend } from './air.ts';
import { restOf } from './drive.ts';
import { type Craft, CRAFT } from './craft.ts';
import { type Doing, Plan, type Pose, room, type Shape } from './plan.ts';
import type { FlightNews } from './planner.ts';
import { type End, type FieldFile, Ways } from './ways.ts';

/** One moving aircraft as the rest of the simulator sees it. */
export interface Mover {
  ident: string;
  id: number;
  kind: number;
  carrier: number;
  name: string;
  at: Geo;
  /** Direction of the nose from true north, nose up, right wing down, rad. */
  heading: number;
  pitch: number;
  bank: number;
  /** Over the airport, m. */
  up: number;
  /** 1 with the wheels out. */
  gear: number;
  doing: Doing;
  /** Engines run. */
  running: boolean;
}

/** The aircraft of the player. */
export interface Player {
  at: Geo;
  heading: number;
  /** Over the ground, m, and speeds, m/s. */
  up: number;
  speed: number;
}
/** The moments of a flight that are heard on the radio. Times of the flight's clock, s. */
export interface FlightTimes {
  id: number;
  carrier: number;
  craft: string;
  heavy: boolean;
  what: FlightNews['what'];
  end: string;
  taxi: number | null;
  takeoff: number | null;
  touch: number | null;
  /** When it has left the runway after its landing. */
  left: number | null;
  doing: Doing;
  /** Where it is now, in the space of the airport. */
  pose: Pose | null;
}

/** An aircraft at a stand. */
export interface Guest {
  craft: number;
  kind: number;
  came: number;
  goes: number;
}

/** A runway taken by somebody, with the time when it is where other runways cross. */
export interface RunwayUse {
  id: number;
  runway: number;
  end: string;
  kind: 'land' | 'leave' | 'cross';
  from: number;
  to: number;
  over: readonly [number, number];
  touch: number | null;
  craft: string;
}
/** About as large as the player's aircraft. */
const OWN: Craft = CRAFT['high']!;

interface Known {
  news: FlightNews;
  plan: Plan;
  end: End;
  /** How late it is, and how far it moved out of the way (m up), whenever that changed. */
  marks: { time: number; lag: number; aside: number }[];
  /** 1 at its planned speed, 0 while it waits. */
  pace: number;
  /** It broke off its approach and flies another plan since then. */
  around: { time: number; plan: Plan } | null;
}
interface Now {
  k: Known;
  /** Second of its plan. */
  t: number;
  pose: Pose;
  speed: number;
}
/** Time between two looks around, s. */
const LOOK = 0.25;

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** An airport's flat space on the earth. */
class Ground {
  private readonly frame: LocalFrame;
  private readonly sin: number;
  private readonly cos: number;
  readonly heading: number;
  readonly ends: End[];
  readonly ways: Ways;
  constructor(readonly file: FieldFile) {
    const [lat, lon, heading] = file.at as [number, number, number];
    this.frame = new LocalFrame({ lat: lat * DEG, lon: lon * DEG, height: 0 });
    this.heading = heading * DEG;
    this.sin = Math.sin(this.heading);
    this.cos = Math.cos(this.heading);
    this.ways = new Ways(file);
    this.ends = this.ways.ends;
  }
  locate(g: Geo): { x: number; y: number } {
    const v = this.frame.toLocal({ lat: g.lat, lon: g.lon, height: 0 });
    return { x: v.x * this.sin - v.z * this.cos, y: -v.x * this.cos - v.z * this.sin };
  }
  place(x: number, y: number): Geo {
    const east = x * this.sin - y * this.cos;
    const north = x * this.cos + y * this.sin;
    return this.frame.toGeo({ x: east, y: 0, z: -north });
  }
}

/** Knows all plans that the planner has told, and says where everybody is at any time. */
export class LiveTraffic {
  private readonly grounds = new Map<string, Ground>();
  private readonly known = new Map<string, Known[]>();

  constructor(
    files: readonly FieldFile[],
    /** Height of the ground at a place, m above the sea. */
    private readonly height: (g: Geo) => number,
  ) {
    for (const f of files) this.grounds.set(f.ident, new Ground(f));
  }

  hear(news: FlightNews, craft: string): void {
    const c = CRAFT[craft];
    const ground = this.grounds.get(news.ident);
    if (!c || !ground) return;
    const plan = new Plan(c, news.start, news.rows, news.doing);
    const list = this.known.get(news.ident) ?? [];
    const end = ground.ends[news.end]!;
    list.push({ news, plan, end, marks: [], pace: 1, around: null });
    this.known.set(news.ident, list);
  }

  /** Airports whose traffic is no longer planned, and flights that nobody will look back at. */
  forget(near: readonly string[], before: number): void {
    for (const [ident, list] of this.known) {
      if (!near.includes(ident)) this.known.delete(ident);
      else if (list.some((k) => k.plan.end < before && !k.news.rest)) {
        this.known.set(
          ident,
          list.filter((k) => k.plan.end >= before || k.news.rest || k.news.craft >= 0),
        );
      }
    }
  }

  /** An airport's network, and the player in its flat space. */
  field(ident: string): { ways: Ways; locate: (g: Geo) => { x: number; y: number }; axis: number } {
    const g = this.grounds.get(ident)!;
    return { ways: g.ways, locate: (p) => g.locate(p), axis: g.heading };
  }

  /** Aircraft of the airport's file that have left their stand. */
  gone(ident: string, time: number): Set<number> {
    const out = new Set<number>();
    for (const { news, plan } of this.known.get(ident) ?? []) {
      if (news.craft >= 0 && plan.start <= time) out.add(news.craft);
    }
    return out;
  }

  /**
   * Who is at the stands of an airport, or was there last: when it came and when it goes. The first
   * aircraft is told by its number in the airport's file, others by their kind.
   */
  guests(ident: string, time: number): Map<number, Guest> {
    const out = new Map<number, Guest>();
    const ground = this.grounds.get(ident);
    if (!ground) return out;
    ground.ways.stands.forEach((s, k) => {
      if (s.place > 2 && s.craft >= 0)
        out.set(k, { craft: s.craft, kind: -1, came: -Infinity, goes: Infinity });
    });
    const known = this.known.get(ident) ?? [];
    const moves = known.flatMap((k) => {
      const { news, plan } = k;
      const lag = this.markAt(k, time).lag;
      return [
        ...(news.from >= 0
          ? [{ at: plan.start, stand: news.from, comes: null as Known | null }]
          : []),
        ...(news.rest ? [{ at: plan.end + lag, stand: news.to, comes: k }] : []),
      ];
    });
    for (const { at, stand, comes } of moves.sort((a, b) => a.at - b.at)) {
      const now = out.get(stand);
      if (comes) {
        // The next guest counts only once the last one is well away.
        if (at <= time || !now) {
          const { news } = comes;
          out.set(stand, { craft: -1, kind: news.kind, came: at, goes: Infinity });
        }
      } else if (now && now.came <= at && now.goes === Infinity) now.goes = at;
    }
    return out;
  }

  /** Airliners that are pushed out of their stands, will be soon or were a moment ago, by stand. */
  pushes(ident: string, time: number): Map<number, { push: Push; clock: number }> {
    const out = new Map<number, { push: Push; clock: number }>();
    for (const k of this.known.get(ident) ?? []) {
      const { news, plan } = k;
      if (news.from < 0 || plan.craft.place < 3 || news.doing[0]?.what !== 'push') continue;
      const clock = time - this.markAt(k, time).lag;
      const leaves = plan.start + (news.doing[1]?.from ?? plan.seconds);
      if (clock < plan.start - 130 || clock > leaves + 200) continue;
      let push = this.pushed.get(k);
      if (!push) {
        const [begins, stops] = [plan.start, leaves - restOf(plan.craft)];
        push = { id: news.id, stand: news.from, begins, stops, leaves, pose: (t) => plan.at(t) };
        this.pushed.set(k, push);
      }
      // Who leaves last counts.
      const known = out.get(news.from);
      if (!known || known.push.begins < push.begins) out.set(news.from, { push, clock });
    }
    return out;
  }
  private readonly pushed = new WeakMap<Known, Push>();

  private markAt(k: Known, time: number): { lag: number; aside: number } {
    for (let i = k.marks.length - 1; i >= 0; i--) if (k.marks[i]!.time <= time) return k.marks[i]!;
    return { lag: 0, aside: 0 };
  }
  /** The plan that it follows at a time, and the time on it. */
  private onPlan(k: Known, time: number): { plan: Plan; t: number } {
    if (k.around && time >= k.around.time) return { plan: k.around.plan, t: time };
    return { plan: k.plan, t: time - this.markAt(k, time).lag };
  }

  private seen = -Infinity;
  /** Flights that went around since the last look; the planner has to know. */
  readonly broken: { ident: string; id: number }[] = [];

  /** Time that a controller keeps free on a runway for the player. */
  mine: { field: string; runway: number; from: number; to: number } | null = null;

  /** Who needs the runways of an airport from now on, late ones at their true time. */
  uses(ident: string, time: number): RunwayUse[] {
    return (this.known.get(ident) ?? []).flatMap((k) => {
      if (k.around && time >= k.around.time) return [];
      const start = k.plan.start + this.markAt(k, time).lag;
      const { news, plan, end } = k;
      return news.gates.flatMap((g) => {
        if (start + g.until < time) return [];
        // Somebody who is held up does not come soon, however short its way is.
        if (g.kind !== 'land' && k.pace < 0.5 && start + g.at > time + 3) return [];
        const runway = g.kind === 'cross' ? Math.log2(g.mask & -g.mask) : end.runway;
        const over = [start + g.over[0], start + g.over[1]] as const;
        const times = { from: start + g.at, to: start + g.until, over };
        const touch = g.kind === 'land' ? start + news.touch! : null;
        const { id } = news;
        return [
          { id, runway, end: end.name, kind: g.kind, ...times, touch, craft: plan.craft.name },
        ];
      });
    });
  }

  /** Everybody at an airport who has begun or will soon begin to move. */
  flights(ident: string, time: number): FlightTimes[] {
    return (this.known.get(ident) ?? []).flatMap((k) => {
      const { news, plan, end } = k;
      const { lag } = this.markAt(k, time);
      const start = plan.start + lag;
      if (time > plan.end + lag + 5 || time < start - 5) return [];
      const gate = (kind: string) => news.gates.find((g) => g.kind === kind);
      const [go, land] = [gate('leave'), gate('land')];
      const out = news.doing.find((d) => d.what === 'taxi out');
      const gone = !!k.around && time >= k.around.time;
      const p = this.onPlan(k, time);
      return [
        {
          ...{ id: news.id, carrier: news.carrier, craft: plan.craft.name, what: news.what },
          ...{ heavy: plan.craft.place === 4, end: end.name, doing: p.plan.whatAt(p.t) },
          taxi: out ? start + out.from : null,
          takeoff: go ? start + go.at : null,
          touch: news.touch === null || gone ? null : start + news.touch,
          left: land && !gone ? start + land.until : null,
          pose: time >= k.plan.start ? p.plan.at(p.t) : null,
        },
      ];
    });
  }

  /** Stands of an airport that are not free. */
  taken(ident: string, time: number): Set<number> {
    const { ways } = this.grounds.get(ident)!;
    const out = new Set(ways.stands.flatMap((s, k) => (s.craft >= 0 ? [k] : [])));
    for (const { news, plan } of this.known.get(ident) ?? []) {
      if (news.from >= 0 && plan.start <= time) out.delete(news.from);
    }
    for (const { news } of this.known.get(ident) ?? []) if (news.rest) out.add(news.to);
    return out;
  }

  /** Lets everybody give way to the player and to those who are late. Call it as time goes on. */
  step(time: number, player: Player): void {
    if (time < this.seen - 1e-6) this.back(time);
    // After a long pause or a jump nobody has to be asked for every moment in between.
    if (time - this.seen > 2) this.seen = time - LOOK;
    while (this.seen + LOOK <= time) {
      this.seen += LOOK;
      for (const [ident, list] of this.known) this.yield(ident, list, this.seen, player);
    }
  }

  /**
   * Takes away whoever is close to the player when a flight begins, and who is about to land on the
   * player's runway.
   */
  sweep(time: number, player: Player): void {
    for (const [ident, list] of this.known) {
      const ground = this.grounds.get(ident)!;
      const own = ground.locate(player.at);
      const stay = list.filter((k) => {
        const { plan, t } = this.onPlan(k, time);
        if (time < k.plan.start || t > plan.end) return true;
        const p = plan.at(t);
        const close =
          Math.hypot(p.x - own.x, p.y - own.y) < 350 && Math.abs(p.up - player.up) < 120;
        const left = k.news.touch === null ? Infinity : k.plan.start + k.news.touch - t;
        const lands = player.up < 12 && left > -30 && left < 30 && onRunway(k.end, own);
        if (!close && !lands) return true;
        this.broken.push({ ident, id: k.news.id });
        return false;
      });
      this.known.set(ident, stay);
    }
  }

  /** The player went back in time: what came later has not happened. */
  private back(time: number): void {
    this.seen = time;
    for (const list of this.known.values()) {
      for (const k of list) {
        while (k.marks.length && k.marks.at(-1)!.time > time) k.marks.pop();
        if (k.around && k.around.time > time) k.around = null;
        k.pace = 1;
      }
    }
  }

  private yield(ident: string, list: Known[], time: number, player: Player): void {
    const ground = this.grounds.get(ident)!;
    const own = { craft: OWN, ...ground.locate(player.at), turn: ground.heading - player.heading };
    const active: Now[] = [];
    for (const k of list) {
      const { plan, t } = this.onPlan(k, time);
      if (time < k.plan.start || t > plan.end) continue;
      const [p, q] = [plan.at(t), plan.at(t + 0.5)];
      active.push({ k, t, pose: p, speed: 2 * Math.hypot(q.x - p.x, q.y - p.y) });
    }
    const near = Math.hypot(own.x, own.y) < 9000;
    for (const a of active) {
      const { k, pose } = a;
      if (k.around) continue;
      const { lag, aside } = this.markAt(k, time);
      let stop = false;
      let rise = 0;
      if (pose.up < 1) {
        stop =
          this.blocked(a, active, own, player) || this.shut(a, active, ground, own, player, time);
      } else if (near) {
        if (this.mustGoAround(a, active, ground, own, player)) {
          k.around = { time, plan: goAround(k.plan, a.t, time, k.end) };
          k.news.rest = null;
          this.broken.push({ ident, id: k.news.id });
          continue;
        }
        rise = this.dodge(a, own, player);
      }
      const rate = stop ? -0.6 : 0.4;
      k.pace = clamp(k.pace + rate * LOOK);
      if (stop && a.speed < 1) k.pace = 0;
      const late = lag + (1 - k.pace) * LOOK;
      const next = aside + Math.max(-1.5, Math.min(1.5, rise - aside));
      if (late !== lag || next !== aside) k.marks.push({ time, lag: late, aside: next });
    }
  }

  /** Somebody is in the way within the next seconds. */
  private blocked(a: Now, active: readonly Now[], own: Shape, player: Player): boolean {
    const { plan, news } = a.k;
    // Nobody stops in the middle of a fast roll.
    if (a.speed > 32) return false;
    const far = Math.ceil(a.speed * 0.75) + 4;
    const close = (s: { x: number; y: number }, reach: number) =>
      Math.hypot(s.x - a.pose.x, s.y - a.pose.y) < reach;
    const reach = plan.craft.long + a.speed * far + 30;
    const others = active.filter(
      (b) =>
        b !== a &&
        b.pose.up < 1 &&
        close(b.pose, reach + b.k.plan.craft.long) &&
        // As long as all are on time, the plans have taken care of that.
        (b.k.marks.length || a.k.marks.length),
    );
    const byPlayer = player.up < 8 && close(own, reach);
    if (!byPlayer && !others.length) return false;
    const now = { craft: plan.craft, ...a.pose };
    for (let s = 1; s <= far; s++) {
      const there = { craft: plan.craft, ...plan.at(a.t + s) };
      if (byPlayer) {
        const left = room(there, own);
        // Moving away from the player is always fine.
        if (left < 5 && left < room(now, own) + 0.01) return true;
      }
      for (const b of others) {
        const shape = { craft: b.k.plan.craft, ...b.pose };
        const left = room(there, shape);
        if (left >= 2 || left >= room(now, shape)) continue;
        // When both are in each other's way, the one that was planned first goes on.
        const back = Array.from({ length: far }, (_, i) => b.k.plan.at(b.t + i + 1)).some(
          (q) => room({ craft: b.k.plan.craft, ...q }, now) < 2,
        );
        if (!back || news.id > b.k.news.id) return true;
      }
    }
    return false;
  }

  /** It is about to enter a runway that is not free in truth. */
  private shut(
    a: Now,
    active: readonly Now[],
    ground: Ground,
    own: Shape,
    player: Player,
    time: number,
  ): boolean {
    const second = a.t - a.k.plan.start;
    const gate = a.k.news.gates.find(
      (g) => g.kind !== 'land' && second >= g.at - 4 && second < g.at + 1.5,
    );
    if (!gate) return false;
    const last = gate.until - gate.at;
    const { mine } = this;
    if (mine?.field === a.k.news.ident && (gate.mask >> mine.runway) & 1) {
      if (time < mine.to && time + last > mine.from) return true;
    }
    return ground.ends.some((e) => {
      if (!((gate.mask >> e.runway) & 1)) return false;
      if (uses(e, own, player.up, player.speed, player.heading, ground.heading, last)) return true;
      return active.some((b) => {
        if (b === a || !b.k.marks.length || b.k.end.runway !== e.runway) return false;
        return onRunway(e, b.pose) && b.pose.up < 15 && b.speed > 3;
      });
    });
  }

  /** The runway ahead is taken shortly before the touchdown. */
  private mustGoAround(
    a: Now,
    active: readonly Now[],
    ground: Ground,
    own: Shape,
    player: Player,
  ): boolean {
    const { news, plan, end } = a.k;
    if (news.touch === null) return false;
    const left = plan.start + news.touch - a.t;
    if (left < 3 || left > 24) return false;
    if (player.up < 12 && onRunway(end, own)) return true;
    // The player is on the same final, closer to the runway.
    if (player.up < 250 && player.speed > 15) {
      const s = along(end, own);
      const mine = along(end, a.pose);
      const straight = Math.abs(beside(end, own)) < 150;
      const same = Math.cos(ground.heading - player.heading - end.turn) > 0.9;
      if (straight && same && s < end.displaced && s > mine && s - mine < 1600) return true;
    }
    return active.some(
      (b) => b !== a && b.k.marks.length > 0 && b.pose.up < 5 && onRunway(end, b.pose),
    );
  }

  /** How far up it should move out of the way of the player, m. */
  private dodge(a: Now, own: Shape, player: Player): number {
    if (a.pose.up < 150 || player.up < 60) return 0;
    const [vx, vy] = [Math.cos(own.turn) * player.speed, Math.sin(own.turn) * player.speed];
    for (let s = 0; s <= 24; s += 3) {
      const p = a.k.plan.at(a.t + s);
      if (Math.abs(p.up - player.up) > 110) continue;
      if (Math.hypot(p.x - own.x - vx * s, p.y - own.y - vy * s) < 380)
        return p.up >= player.up ? 120 : -90;
    }
    return 0;
  }

  /** Everybody who moves or has come to a stand. */
  at(time: number): Mover[] {
    const out: Mover[] = [];
    for (const [ident, list] of this.known) {
      const ground = this.grounds.get(ident)!;
      for (const k of list) {
        const { news, end } = k;
        const { plan, t } = this.onPlan(k, time);
        if (time < k.plan.start) continue;
        const over = t > plan.end;
        if (over && !news.rest) continue;
        // Somebody else has left from there since.
        if (
          over &&
          list.some(
            (q) => q.news.from === news.to && q.plan.start > plan.start && q.plan.start <= time,
          )
        )
          continue;
        const p = plan.at(t);
        p.up += p.up > 1 ? this.markAt(k, time).aside : 0;
        const at = ground.place(p.x, p.y);
        const s = (p.x - end.from[0]) * end.way[0] + (p.y - end.from[1]) * end.way[1];
        const runway = end.heights[0] + (end.heights[1] - end.heights[0]) * clamp(s / end.length);
        const air = clamp(p.up / 25);
        const low = air < 1 ? this.height(at) : 0;
        const doing = over ? 'gate' : plan.whatAt(t);
        const large = plan.craft.place > 1;
        const { id, kind, carrier } = news;
        out.push({
          ...{ ident, id, kind, carrier, name: plan.craft.name, doing, up: p.up },
          at: { ...at, height: low * (1 - air) + runway * air + p.up },
          heading: ground.heading - p.turn,
          ...{ pitch: p.pitch, bank: p.bank },
          gear: !large
            ? 1
            : doing === 'climb'
              ? clamp((110 - p.up) / 60)
              : clamp((620 - p.up) / 90),
          running: doing !== 'gate' && doing !== 'push',
        });
      }
    }
    return out;
  }
}

const along = (e: End, p: { x: number; y: number }) =>
  (p.x - e.from[0]) * e.way[0] + (p.y - e.from[1]) * e.way[1];
const beside = (e: End, p: { x: number; y: number }) =>
  (p.y - e.from[1]) * e.way[0] - (p.x - e.from[0]) * e.way[1];
const onRunway = (e: End, p: { x: number; y: number }) => {
  const s = along(e, p);
  return s > -20 && s < e.length + 20 && Math.abs(beside(e, p)) < e.width / 2 + 8;
};

/** The player is on a runway, or will be there within some seconds. */
function uses(
  e: End,
  own: Shape,
  up: number,
  speed: number,
  heading: number,
  axis: number,
  seconds: number,
): boolean {
  if (up < 15 && onRunway(e, own)) return true;
  const s = along(e, own);
  const straight = Math.abs(beside(e, own)) < 220 && Math.cos(axis - heading - e.turn) > 0.85;
  return up < 320 && speed > 15 && straight && s < 0 && -s < speed * (seconds + 15);
}

/** Up and away straight ahead, from where it is on its approach. */
function goAround(plan: Plan, t: number, time: number, end: End): Plan {
  const { craft: c } = plan;
  const [p, q] = [plan.at(t), plan.at(t + 1)];
  const rows: number[] = [];
  let { x, y, up, pitch } = p;
  let v = Math.hypot(q.x - p.x, q.y - p.y);
  let climb = q.up - p.up;
  let turn = p.turn;
  const start = Math.ceil(time);
  // The first row lies between two seconds of the old plan.
  const first = plan.at(t + start - time);
  ({ x, y, up, turn } = first);
  rows.push(x, y, up, turn, pitch, 0);
  for (let s = 0; s < (c.place > 1 ? 200 : 260); s++) {
    v = Math.min(up < 400 ? c.climb : c.climb * 1.3, v + 0.9);
    climb += (v * c.steep * (up > 900 ? 0.2 : 0.8) - climb) * 0.3;
    turn += Math.atan2(Math.sin(end.turn - turn), Math.cos(end.turn - turn)) * 0.2;
    x += Math.cos(turn) * v;
    y += Math.sin(turn) * v;
    up = Math.max(4, up + climb);
    pitch += (climb / v + 0.06 - pitch) * 0.3;
    rows.push(x, y, up, turn, pitch, 0);
  }
  bend(rows, 0);
  return new Plan(c, start, rows, [{ from: 0, what: 'climb' }]);
}
