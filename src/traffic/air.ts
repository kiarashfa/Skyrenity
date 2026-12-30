import type { Craft } from './craft.ts';
import { ROW } from './plan.ts';
import { Track } from './track.ts';
import type { End, Point } from './ways.ts';

const G = 9.81;
/** Aircraft come from this far away, and go there, m: large and small ones. */
export const FAR = 32_000;
export const NEAR = 14_000;

const large = (c: Craft) => c.place > 1;
/** Radius of turns in the air, for about 25 degrees of bank. */
const radius = (c: Craft) => (large(c) ? 2600 : 560);
/** A place seen from the begin of a runway: along it and to its left. */
const on = (e: End, s: number, left: number): Point => [
  e.from[0] + e.way[0] * s - e.way[1] * left,
  e.from[1] + e.way[1] * s + e.way[0] * left,
];
/** Direction to a course over the ground, seen from the runway: 0 ahead, left positive, rad. */
const aside = (e: End, course: number): number => {
  const d = (((e.course - course) % 360) + 540) % 360;
  return ((d - 180) * Math.PI) / 180;
};

/** Nose up and bank for rows that only have places, and even turns. */
export function pose(rows: number[], from: number): void {
  const n = rows.length / ROW;
  const v = (k: number, c: number) => rows[Math.min(n - 1, Math.max(0, k)) * ROW + c]!;
  const banks: number[] = [];
  for (let k = from; k < n; k++) {
    const speed = Math.hypot(v(k + 1, 0) - v(k - 1, 0), v(k + 1, 1) - v(k - 1, 1)) / 2;
    let turn = (v(k + 1, 3) - v(k - 1, 3)) % (2 * Math.PI);
    if (turn > Math.PI) turn -= 2 * Math.PI;
    if (turn < -Math.PI) turn += 2 * Math.PI;
    banks.push(v(k, 2) > 20 ? Math.atan((-turn / 2) * (speed / G)) : 0);
  }
  for (let k = from; k < n; k++) {
    let sum = 0;
    for (let i = -3; i <= 3; i++)
      sum += banks[Math.min(banks.length - 1, Math.max(0, k - from + i))]!;
    rows[k * ROW + 5] = Math.max(-0.5, Math.min(0.5, sum / 7));
  }
}

/** From the takeoff run to far away. The first row is one second after the brakes are let go. */
export function leaveBy(e: End, begin: number, course: number, c: Craft): number[] {
  const far = large(c) ? FAR : NEAR;
  const straight = e.length + (large(c) ? 2600 : 900);
  const turn = aside(e, course);
  const r = radius(c);
  // First the way straight on, then a turn toward the course.
  const points: Point[] = [on(e, begin, 0), on(e, straight, 0)];
  const reach = far - straight;
  if (Math.abs(turn) > 1.9) {
    // Back the other way: over the crosswind leg.
    const side = Math.sign(turn) * 2.6 * r;
    points.push(on(e, straight, side));
    points.push(on(e, straight + reach * Math.cos(turn), side + reach * Math.sin(turn)));
  } else points.push(on(e, straight + reach * Math.cos(turn), reach * Math.sin(turn)));
  const track = new Track(points, r);
  const rows: number[] = [];
  let [s, v, up, lifted] = [0, 0, 0, -1];
  const top = large(c) ? 3300 : 750;
  const fast = large(c) ? 128 : c.climb;
  let pitch = 0;
  while (s < track.length) {
    const air = lifted >= 0;
    v = Math.min(
      air ? (up < 450 ? c.climb : fast) : 1e9,
      v + (air ? (v < c.climb ? 1 : 0.45) : c.thrust),
    );
    s += v;
    if (!air && v >= c.lift) lifted = s;
    if (lifted >= 0) {
      const d = s - lifted;
      const steep = c.steep * (up > 1500 ? 0.6 : 1) * Math.min(1, Math.max(0, (top - up) / 300));
      up += v * steep * Math.min(1, d / 260);
      pitch += ((large(c) ? 0.2 : 0.11) * Math.max(0.3, steep / c.steep) - pitch) * 0.35;
    } else if (v > c.lift - 2 * c.thrust) pitch += (0.1 - pitch) * 0.5;
    const [x, y] = track.at(s);
    rows.push(x, y, up, track.turn(s, 6), pitch, 0);
  }
  pose(rows, 0);
  return rows;
}

/** Height over the runway at a way before the touchdown. */
const slope = (d: number, steep: number) => (steep * d * d) / (d + 160);

/**
 * From far away to the touchdown, which is the last row. Ends beside each other have their own final,
 * so aircraft may come in side by side.
 */
export function comeBy(e: End, touch: number, course: number, c: Craft): number[] {
  const far = large(c) ? FAR : NEAR;
  const final = large(c) ? 13_000 : 2300;
  const r = radius(c);
  // Where it comes from, seen along the final: 0 is straight behind the runway.
  const from = aside(e, course) - Math.PI;
  const off = Math.atan2(Math.sin(from), Math.cos(from));
  const points: Point[] = [];
  if (Math.abs(off) > 1.25) {
    // From the other side: past the runway, then back.
    const side = -Math.sign(off) * (large(c) ? 7200 : 1500);
    points.push(on(e, -far * Math.cos(off), -far * Math.sin(off)));
    points.push(on(e, e.length * 0.6, side));
    points.push(on(e, -final, side));
  } else points.push(on(e, -far * Math.cos(off), -far * Math.sin(off)));
  points.push(on(e, -final, 0), on(e, touch, 0));
  const track = new Track(points, r);
  const back: number[] = [];
  const steep = large(c) ? 0.0524 : 0.075;
  const top = large(c) ? 1500 : 480;
  const fast = large(c) ? 118 : c.climb;
  for (let [d, v] = [0, c.land]; d < track.length; d += v) {
    if (d > (large(c) ? 5500 : 1200)) v = Math.min(fast, v + 0.5);
    const s = track.length - d;
    const [x, y] = track.at(s);
    const flare = Math.max(0, 1 - d / 260);
    back.push(x, y, Math.min(top, slope(d, steep)), track.turn(s, 6), 0.035 + 0.06 * flare, 0);
  }
  const rows: number[] = [];
  for (let k = back.length / ROW - 1; k >= 0; k--) rows.push(...back.slice(k * ROW, (k + 1) * ROW));
  pose(rows, 0);
  return rows;
}

/** Once around the field, from the takeoff run to the touchdown. `wide` makes the downwind leg longer. */
export function circle(
  e: End,
  begin: number,
  touch: number,
  left: boolean,
  wide: number,
  c: Craft,
): number[] {
  const side = (left ? 1 : -1) * 1250;
  const over = e.length + 650;
  const track = new Track(
    [
      on(e, begin, 0),
      on(e, over, 0),
      on(e, over, side),
      on(e, -1500 - wide, side),
      on(e, -1500 - wide, 0),
      on(e, touch, 0),
    ],
    420,
  );
  const rows: number[] = [];
  let [s, v, up, pitch, lifted] = [0, 0, 0, 0, -1];
  while (s < track.length) {
    const d = track.length - s;
    const down = slope(d, 0.075);
    const air = lifted >= 0;
    const aim = d < 1900 ? c.land : up < 200 ? c.climb : c.climb * 1.15;
    v = air ? v + Math.max(-0.6, Math.min(0.6, aim - v)) : Math.min(c.lift, v + c.thrust);
    s = Math.min(track.length, s + v);
    if (!air && v >= c.lift - 0.01) lifted = s;
    if (lifted >= 0) {
      const steep = c.steep * Math.min(1, Math.max(0, (300 - up) / 60));
      const before = up;
      up = Math.min(
        up + v * steep * Math.min(1, (s - lifted) / 200),
        slope(track.length - s, 0.075),
      );
      pitch +=
        (Math.max(-0.02, ((up - before) / v) * 0.9 + 0.03 + 0.05 * Math.max(0, 1 - d / 200)) -
          pitch) *
        0.4;
      if (down < up) up = down;
    }
    const [x, y] = track.at(s);
    rows.push(x, y, up, track.turn(s, 4), pitch, 0);
  }
  pose(rows, 0);
  return rows;
}
