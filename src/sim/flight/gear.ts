import type { Vec3 } from '../math/geo.ts';
import type { Surface } from './air.ts';
import type { WheelData } from './aircraft.ts';

/** Rolling resistance and grip of a tire. */
const GROUND: Record<Surface, { roll: number; grip: number }> = {
  asphalt: { roll: 0.03, grip: 0.8 },
  concrete: { roll: 0.03, grip: 0.8 },
  grass: { roll: 0.055, grip: 0.5 },
  gravel: { roll: 0.04, grip: 0.55 },
  sand: { roll: 0.2, grip: 0.45 },
  snow: { roll: 0.08, grip: 0.25 },
  ice: { roll: 0.015, grip: 0.08 },
  water: { roll: 0.6, grip: 0.1 },
};

/** Distance a tire rolls until its side force has built up, m. */
const RELAX = 0.25;

/**
 * One wheel on a leg with spring and damper. The tire is a small elastic patch: it bends until the
 * grip is used up, then slides. That gives side force in a turn, and lets a parked aircraft stand
 * still on a slope with the same few lines.
 */
export class Wheel {
  compression = 0;
  load = 0;
  onGround = false;
  /** Sliding speed of the patch, for sound and marks. */
  slide = 0;
  /** The tire has lost its air. */
  flat = false;
  /** Force on the aircraft in local axes. */
  readonly force: Vec3 = { x: 0, y: 0, z: 0 };
  private bendAlong = 0;
  private bendAcross = 0;

  constructor(readonly data: WheelData) {}

  /** Clear of the ground. */
  lift(): void {
    this.onGround = false;
    this.compression = this.load = this.slide = this.bendAlong = this.bendAcross = 0;
    this.force.x = this.force.y = this.force.z = 0;
  }

  /**
   * `deep` is how far the free wheel would be under the ground, `n` the normal of the ground, `v`
   * the velocity of the contact point and `ahead` the forward direction of the aircraft, all local.
   */
  step(
    deep: number,
    n: Vec3,
    v: Vec3,
    ahead: Vec3,
    steer: number,
    brake: number,
    surface: Surface,
    dt: number,
  ): void {
    const { data: d, force: f } = this;
    if (deep <= 0) {
      this.lift();
      return;
    }
    this.onGround = true;
    this.compression = deep;
    const closing = -(v.x * n.x + v.y * n.y + v.z * n.z);
    // Past its travel the leg is stiff.
    const over = Math.max(0, deep - d.travel);
    const push = d.stiffness * (deep + 6 * over) + d.damping * closing;
    const load = (this.load = Math.max(0, push));

    // Directions along and across the wheel, in the plane of the ground.
    const lean = ahead.x * n.x + ahead.y * n.y + ahead.z * n.z;
    let ax = ahead.x - lean * n.x;
    let ay = ahead.y - lean * n.y;
    let az = ahead.z - lean * n.z;
    const size = Math.hypot(ax, ay, az) || 1;
    ax /= size;
    ay /= size;
    az /= size;
    // Right-hand direction: forward x up.
    let sx = ay * n.z - az * n.y;
    let sy = az * n.x - ax * n.z;
    let sz = ax * n.y - ay * n.x;
    if (steer !== 0) {
      const [c, s] = [Math.cos(steer), Math.sin(steer)];
      const [bx, by, bz] = [ax, ay, az];
      ax = bx * c + sx * s;
      ay = by * c + sy * s;
      az = bz * c + sz * s;
      sx = sx * c - bx * s;
      sy = sy * c - by * s;
      sz = sz * c - bz * s;
    }
    const along = v.x * ax + v.y * ay + v.z * az;
    const across = v.x * sx + v.y * sy + v.z * sz;
    const ground = GROUND[surface];
    const grip = ground.grip * (this.flat ? 0.7 : 1);
    const roll = ground.roll + (this.flat ? 0.22 : 0);
    const stiff = 25 * load;
    const damp = 0.6 * Math.sqrt(stiff * (load / 9.81));

    const most = Math.min(grip, roll + brake * grip) * load;
    this.bendAlong += along * dt;
    let fa = -stiff * this.bendAlong - damp * along;
    if (Math.abs(fa) > most) {
      fa = Math.sign(fa) * most;
      this.bendAlong = stiff > 0 ? -fa / stiff : 0;
    }
    let fs = 0;
    if (d.castering) this.bendAcross = 0;
    else {
      const fade = 1 + (Math.abs(along) * dt) / RELAX;
      this.bendAcross = (this.bendAcross + across * dt) / fade;
      fs = -stiff * this.bendAcross - damp * across * Math.exp(-Math.abs(along));
      // Braking and cornering share the same grip.
      const left = Math.sqrt(Math.max(0, (grip * load) ** 2 - fa * fa));
      if (Math.abs(fs) > left) {
        fs = Math.sign(fs) * left;
        this.bendAcross = stiff > 0 ? -fs / stiff : 0;
      }
    }
    const sliding = Math.hypot(fa, fs) > 0.98 * grip * load;
    this.slide = sliding ? Math.hypot(brake > 0.5 ? along : 0, across) : 0;
    f.x = load * n.x + fa * ax + fs * sx;
    f.y = load * n.y + fa * ay + fs * sy;
    f.z = load * n.z + fa * az + fs * sz;
  }
}
