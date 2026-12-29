import { DEG } from '../math/geo.ts';
import type { NavSignal } from './receiver.ts';

/** A full needle for the direction of a VOR, rad. */
const FULL = 10 * DEG;
const near = (dt: number, seconds: number) => (dt <= 0 ? 1 : 1 - Math.exp(-dt / seconds));
const limit = (v: number, most: number) => Math.max(-most, Math.min(most, v));

/** Course indicator: a needle for left and right, one for up and down, and flags that warn. */
export class CourseIndicator {
  /** The course set with its knob, rad, as the station counts directions. */
  course = 0;
  /** Needles, right and up positive; 1 is the last dot. */
  needle = 0;
  glide = 0;
  /** 1 leads to the station, -1 away from it, 0 nobody knows. */
  to: -1 | 0 | 1 = 0;
  /** The needles can be trusted. */
  good = false;
  glideGood = false;

  /** Needle and flags as something else than a radio wants them. */
  show(needle: number, to: -1 | 0 | 1, good: boolean, dt: number): void {
    this.good = good;
    this.glideGood = false;
    this.to = to;
    this.needle += (limit(needle, 1.15) - this.needle) * near(dt, 0.35);
    this.glide += (0 - this.glide) * near(dt, 0.35);
  }

  update(s: NavSignal, dt: number): void {
    // A flag falls a little later than it comes up, or it would flutter.
    this.good = s.strength > (this.good ? 0.15 : 0.3);
    this.glideGood = this.good && s.glideStrength > (this.glideGood ? 0.15 : 0.3);
    let [goal, to] = [0, 0 as -1 | 0 | 1];
    if (this.good && s.station?.kind === 'ils') {
      goal = s.beam;
      to = 1;
    } else if (this.good) {
      const off = s.radial - this.course;
      goal = -Math.asin(Math.sin(off)) / FULL;
      const along = Math.cos(off);
      to = Math.abs(along) < 0.09 ? 0 : along < 0 ? 1 : -1;
    }
    this.to = to;
    this.needle += (limit(goal, 1.15) - this.needle) * near(dt, 0.35);
    const up = this.glideGood ? limit(s.glide, 1.15) : 0;
    this.glide += (up - this.glide) * near(dt, 0.35);
  }
}
