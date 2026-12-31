import { type Craft } from './craft.ts';
import { half, type Plan, room, ROW, type Shape } from './plan.ts';
import type { Tower } from './tower.ts';
import type { Track } from './track.ts';

/** A part of the way on the ground. Backward the aircraft is pushed, tail first. */
export interface Leg {
  track: Track;
  back: boolean;
  /** Highest speed at every STEP meters, m/s. */
  limits: Float64Array;
  /** Protected strips on it that need the word of the tower. */
  zones: { from: number; to: number; mask: number }[];
  /** Up to here the aircraft rolls out on the runway it has landed on. */
  runway: number;
  /** Where its tail has to be to have left that runway. */
  strip?: number;
  /** Only a part of the track is driven. */
  begin?: number;
  end?: number;
}
export const STEP = 2;

/** An aircraft that stands somewhere for a while. */
export interface Standing extends Shape {
  from: number;
  to: number;
  /** Room to keep from it where it is less than usual, m. */
  keep?: number;
}

export interface Traffic {
  plans: readonly { plan: Plan; id: number }[];
  standing: readonly Standing[];
  tower: Tower;
}

/** Room that moving aircraft keep from each other and from parked ones, m. */
const KEEP = 4.5;
const PARKED = 1.2;
const SPEED_UP = 0.6;
const SLOW_DOWN = 0.8;
/** Time between a pushback and the first roll, s: the tug lets go. Airliners start their engines meanwhile. */
export const LETS_GO = 8;
export const STARTS = 72;
export const restOf = (craft: Craft): number => (craft.place > 2 ? STARTS : LETS_GO);

/** Speed limits from bends and kinds of ways, so that the aircraft can always slow down in time. */
export function limitsOf(
  track: Track,
  speedAt: (s: number) => number,
  slowAt: (s: number) => number,
  last: number,
  /** So slow it may get in a bend, m/s. */
  least = 0.9,
): Float64Array {
  const n = Math.ceil(track.length / STEP) + 1;
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const bend = track.bend(k * STEP - 6, k * STEP + 6);
    out[k] = Math.max(least, Math.min(speedAt(k * STEP), bend ? Math.sqrt(0.75 / bend) : Infinity));
  }
  out[n - 1] = Math.min(out[n - 1]!, last);
  for (let k = n - 2; k >= 0; k--) {
    out[k] = Math.min(out[k]!, Math.sqrt(out[k + 1]! ** 2 + 2 * slowAt(k * STEP) * STEP));
  }
  return out;
}

/** Pose of an aircraft on a leg. */
export function poseOn(
  leg: Pick<Leg, 'track' | 'back'>,
  s: number,
  craft: Craft,
): { x: number; y: number; turn: number } {
  const [x, y] = leg.track.at(s);
  // Small ones do not jerk around at every corner of the map.
  const long = Math.max(craft.wheel, 5);
  if (!leg.back) return { x, y, turn: leg.track.turn(s, long) };
  const [nx, ny] = leg.track.at(s - long);
  return { x, y, turn: Math.atan2(ny - y, nx - x) };
}

/** Whether no moving aircraft is too close to a place at a second or half a second. */
export function apart(at: Shape, time: number, t: Traffic, by: number): boolean {
  const own = half(at.craft);
  for (const { plan, id } of t.plans) {
    if (id === by || !plan.near(time, at.x, at.y, own + half(plan.craft) + KEEP + 8)) continue;
    const a = Math.floor(time - plan.start) * ROW;
    const b = Math.min(plan.seconds * ROW, Math.ceil(time - plan.start) * ROW);
    const r = plan.rows;
    if (r[a + 2]! > 25) continue;
    const other = {
      craft: plan.craft,
      x: (r[a]! + r[b]!) / 2,
      y: (r[a + 1]! + r[b + 1]!) / 2,
      turn: r[b + 3]!,
    };
    const keep = at.craft.place < 2 && plan.craft.place < 2 ? 2.5 : KEEP;
    if (room(at, other) < keep) return false;
  }
  return true;
}

/** Whether it does not touch one that stands there at that time. */
export function fits(at: Shape, time: number, standing: readonly Standing[]): boolean {
  const own = half(at.craft);
  for (const o of standing) {
    if (time < o.from || time > o.to) continue;
    const keep = o.keep ?? (at.craft.place < 2 ? 0.15 : PARKED);
    if (Math.hypot(o.x - at.x, o.y - at.y) > own + half(o.craft) + keep) continue;
    if (room(at, o) < keep) return false;
  }
  return true;
}

/** Both of them. */
export const clear = (at: Shape, time: number, t: Traffic, by: number): boolean =>
  fits(at, time, t.standing) && apart(at, time, t, by);

export interface Drive {
  rows: number[];
  /** Second in which each leg ends, and in which the runway was left. */
  ends: number[];
  left: number;
  /** Runways that were crossed. */
  crossed: { mask: number; from: number; to: number }[];
}

/**
 * Drives an aircraft along its legs, second by second. It gives way to all that was planned before
 * and never to later plans, so nobody waits for each other in a circle. When it would be in the way of an
 * earlier plan or would have to wait too long, the answer is the reason.
 */
export function drive(
  legs: readonly Leg[],
  craft: Craft,
  start: number,
  speed: number,
  t: Traffic,
  by: number,
  patience: number,
): Drive | string {
  const rows: number[] = [];
  const out: Drive = { rows, ends: [], left: 0, crossed: [] };
  let time = start;
  let v = speed;
  let waited = 0;
  const put = (p: { x: number; y: number; turn: number }) => rows.push(p.x, p.y, 0, p.turn, 0, 0);
  for (const leg of legs) {
    const length = leg.end ?? leg.track.length;
    let s = leg.begin ?? 0;
    let zone = 0;
    const inside: { past: number; entry: Drive['crossed'][number] }[] = [];
    if (!rows.length) put(poseOn(leg, s, craft));
    else {
      // The tug lets go; a small rest of a turn is made up meanwhile.
      const [a, b] = [rows[rows.length - 3]!, poseOn(leg, s, craft).turn];
      const rest = Math.atan2(Math.sin(b - a), Math.cos(b - a));
      if (Math.abs(rest) > 0.3) return 'turn';
      const at = poseOn(leg, s, craft);
      for (let k = 1; k <= restOf(craft); k++) {
        time++;
        const shape = { x: at.x, y: at.y, turn: a + rest * Math.min(1, k / LETS_GO) };
        if (!clear({ craft, ...shape }, time, t, by)) return 'others';
        put(shape);
      }
    }
    while (s < length - 0.15) {
      const z = leg.zones[zone];
      let stop = length;
      if (z) {
        const line = Math.max(s, z.from - craft.nose - 2);
        stop = line;
        if (s + (v * v) / (2 * SLOW_DOWN) + 12 > line) {
          // The time on the strip, from a stand if need be.
          const past = z.to + craft.long - craft.nose;
          const pace = Math.max(3.5, Math.min(7, leg.limits[Math.floor(z.to / STEP)] ?? 5));
          const until = time + Math.ceil((past - s) / pace) + 9;
          if (t.tower.allFree(z.mask, time, until, 'cross', by)) {
            out.crossed.push({ mask: z.mask, from: time, to: until });
            inside.push({ past, entry: out.crossed.at(-1)! });
            zone++;
            stop = length;
          } else if (s > z.from - craft.nose) return 'on a strip';
        }
      }
      const limit = (at: number) =>
        leg.limits[Math.min(leg.limits.length - 1, Math.floor(at / STEP))]!;
      const aim = Math.min(
        v + SPEED_UP,
        Math.max(limit(s), limit(s + v)),
        Math.sqrt(2 * SLOW_DOWN * Math.max(0, stop - s)) + 0.02,
      );
      let next = rolling(leg, s)
        ? Math.min(Math.max(limit(s + v), v - craft.brake * 1.2), v)
        : Math.max(aim, v - 2);
      if (!rolling(leg, s)) {
        // Looks as far ahead as it needs to stop.
        const far = Math.ceil(next / SLOW_DOWN) + 3;
        for (let k = 1; k <= far; k++) {
          const there = Math.min(stop, s + next * k);
          if (clear({ craft, ...poseOn(leg, there, craft) }, time + k, t, by)) continue;
          next = Math.max(0, v - 1.4);
          break;
        }
      }
      const old = s;
      s = Math.min(length, s + (stop - s < 0.3 ? 0 : (v + next) / 2));
      if (stop === length && length - s < 0.3) s = length;
      v = next;
      time++;
      // Slower than thought: the strip has to stay free for longer.
      for (const i of inside) {
        if (s >= i.past || time <= i.entry.to) continue;
        i.entry.to = time + 5;
        if (!t.tower.allFree(i.entry.mask, time, time + 5, 'cross', by)) return 'crossing';
      }
      if (v < 0.1) waited++;
      const at = poseOn(leg, s, craft);
      const bend = at.turn - rows[rows.length - 3]!;
      if (Math.abs(Math.atan2(Math.sin(bend), Math.cos(bend))) > 0.5) return 'bend';
      if (waited > patience) return 'waited';
      if (!apart({ craft, ...at }, time, t, by)) return 'others';
      if (!apart({ craft, ...poseOn(leg, (s + old) / 2, craft) }, time - 0.5, t, by))
        return 'others';
      // A wing is thin: past parked aircraft every meter counts.
      for (let q = s; q > old || q === s; q -= 1.2) {
        if (!fits({ craft, ...poseOn(leg, q, craft) }, time, t.standing)) return 'parked';
      }
      put(at);
      if (!out.left && s > (leg.strip ?? Infinity) + craft.long - craft.nose)
        out.left = time - start;
    }
    out.ends.push(time - start);
    v = 0;
  }
  return out;
}

const rolling = (leg: Leg, s: number) => s < leg.runway;
