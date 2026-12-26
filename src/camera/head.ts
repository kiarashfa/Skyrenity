import type { Vec3 } from '../sim/math/geo.ts';

const G = 9.80665;
/** How stiffly the neck holds the head, 1/s, and how soon a swing dies out. */
const NECK = { swing: 2 * Math.PI * 1.9, calm: 0.55 };
/** Share of the real movement: eyes make up for most of it. */
const SHARE = 0.4;
/** The head never moves farther than this, m. */
const FARTHEST = 0.05;
/** Shaking of the airframe in a full stall, in units of weight. */
const SHAKE = 0.55;

/**
 * The pilot's head on its neck. The seat pushes, the head follows a little late: it sinks in a pull,
 * nods at touchdown and shakes with the airframe near the stall.
 */
export class Head {
  /** How far the head is from its place, body axes, m. */
  readonly offset: Vec3 = { x: 0, y: 0, z: 0 };
  /** Nod and tilt of the view, rad. */
  nod = 0;
  tilt = 0;
  private readonly speed: Vec3 = { x: 0, y: 0, z: 0 };
  private time = 0;

  reset(): void {
    for (const v of [this.offset, this.speed]) v.x = v.y = v.z = 0;
    this.nod = this.tilt = 0;
  }

  /**
   * One step of the flight. `push` is what the seat feels in body axes, m/s2: 1 g upward (z = -9.81)
   * in steady flight. `buffet` goes from 0 to 1, `amount` is the player's choice and 0 is still.
   */
  step(push: Vec3, buffet: number, amount: number, dt: number): void {
    if (amount <= 0) {
      this.reset();
      return;
    }
    this.time += dt;
    const { offset: o, speed: v, time: t } = this;
    // Torn air shakes the airframe about ten times a second, never evenly.
    const blow = buffet * SHAKE * G * (0.6 + 0.4 * Math.sin(8.3 * t));
    const up = blow * (Math.sin(67 * t) + 0.6 * Math.sin(93 * t + 2 * Math.sin(5.1 * t)));
    const side = 0.5 * blow * Math.sin(79 * t + 1.7 * Math.sin(6.7 * t));
    const { swing, calm } = NECK;
    const move = (axis: 'x' | 'y' | 'z', felt: number) => {
      v[axis] += (-felt - swing * swing * o[axis] - 2 * calm * swing * v[axis]) * dt;
      o[axis] += v[axis] * dt;
      const most = FARTHEST * amount;
      if (Math.abs(o[axis]) > most) {
        o[axis] = Math.sign(o[axis]) * most;
        v[axis] = 0;
      }
    };
    const k = SHARE * amount;
    // The seat back holds the head much better than the neck does up and down.
    move('x', 0.5 * k * push.x);
    move('y', k * (push.y + side));
    move('z', k * (push.z + G + up));
    this.nod = -0.22 * o.z + 0.2 * o.x;
    this.tilt = 0.25 * o.y;
  }
}
