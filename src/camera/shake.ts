import { attitudeToQuat, type Quat } from '../sim/math/frames.ts';

const DEG = Math.PI / 180;
/** How far a calm hand wanders, and how far rough air and torn airflow can throw the camera, rad. */
const HAND = 0.35 * DEG;
const AIR = 0.3 * DEG;
const TORN = 0.7 * DEG;

/** Three beats that never meet again, between -1 and 1. */
const wander = (t: number, a: number) =>
  0.5 * Math.sin(t * 0.71 + a) +
  0.3 * Math.sin(t * 1.63 + 2.1 * a) +
  0.2 * Math.sin(t * 2.9 + a * a);
const rattle = (t: number, a: number) =>
  0.6 * Math.sin(t * 11.3 + a + 2 * Math.sin(t * 1.9 + a)) + 0.4 * Math.sin(t * 19.7 + 3 * a);

/** A camera in a hand instead of on rails: it wanders a little, and shakes with the aircraft. */
export class Shake {
  private time = 0;
  private rough = 0;
  private jolt = 0;

  /**
   * `rough` is the strength of the gusts in m/s, `buffet` shaking by torn airflow from 0 to 1, `bump` jolts of the
   * wheels in units of weight, `amount` the player's choice. Gives a small turn to be done after the view.
   */
  step(rough: number, buffet: number, bump: number, amount: number, dt: number): Quat {
    this.time += dt;
    const { time: t } = this;
    this.rough += (Math.min(4, rough) - this.rough) * Math.min(1, dt * 1.5);
    // A touchdown is felt at once and dies out within half a second.
    this.jolt = Math.max(Math.min(1, bump * 1.5), this.jolt * Math.exp(-dt / 0.18));
    const quick = AIR * this.rough + TORN * Math.max(buffet, this.jolt);
    const one = (a: number) => amount * (HAND * wander(t, a) + quick * rattle(t, a));
    return attitudeToQuat({ heading: one(1.3), pitch: one(4.1), bank: 0.6 * one(7.7) });
  }
}
