import type { Attitude } from '../math/frames.ts';
import type { Vec3 } from '../math/geo.ts';
import type { MagneticField } from '../nav/magnetic.ts';
import type { SystemsData } from './data.ts';
import type { Failures } from './failures.ts';

const TURN = 2 * Math.PI;
/** Turn of the earth, rad/s. */
const EARTH = 7.292e-5;
const wrap = (a: number) => a - TURN * Math.round(a / TURN);
const near = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);

/**
 * Horizon and direction, held by gyros that suction keeps turning, and the magnetic compass. The
 * gyros stand up slowly toward what feels like down, so a long turn leans them a little; the
 * direction drifts and has to be set by the compass now and then.
 */
export class Gyros {
  suction = 0;
  /** Speed of the wheels, 1 is full. */
  spin = 1;
  /** What they show beyond the truth, rad. */
  readonly error = { heading: 0, bank: 0, pitch: 0 };
  compass = 0;
  /** The magnetic field here: the panel counts all directions from magnetic north. */
  field: MagneticField = { declination: 0, dip: 1.07 };
  /** Down as the compass bowl feels it, in body axes. */
  private readonly down: Vec3 = { x: 0, y: 0, z: 1 };

  constructor(
    readonly data: SystemsData['gyros'],
    private readonly failures: Failures,
  ) {}

  reset(now: Attitude): void {
    this.suction = this.data.suctionInHg;
    this.spin = 1;
    this.error.bank = this.error.pitch = 0;
    this.error.heading = -this.field.declination;
    Object.assign(this.down, { x: 0, y: 0, z: 1 });
    this.compass = now.heading - this.field.declination;
  }

  /** As they lie after a night: wheels at rest, fallen to one side. */
  sleep(now: Attitude): void {
    this.reset(now);
    this.suction = this.spin = 0;
    this.error.bank = 0.42;
    this.error.pitch = -0.2;
    this.error.heading += 0.7;
  }

  /** `force` is everything but weight that pushes on the aircraft, in body axes. */
  step(rpm: number, now: Attitude, force: Vec3, lat: number, dt: number): void {
    const { suctionInHg, fromRpm } = this.data;
    const pump = this.failures.has('vacuum') ? 0 : Math.min(1, rpm / fromRpm);
    const goal = suctionInHg * pump;
    this.suction += (goal - this.suction) * near(dt, 0.8);
    const speed = Math.min(1, this.suction / (suctionInHg * 0.8)) ** 0.5;
    this.spin += (speed - this.spin) * near(dt, speed > this.spin ? 45 : 160);

    const { error } = this;
    const push = Math.hypot(force.x, force.y, force.z);
    if (push > 1) {
      const bank = Math.atan2(-force.y, -force.z) - now.bank;
      const pitch = Math.atan2(force.x, Math.hypot(force.y, force.z)) - now.pitch;
      // Far from upright it is pulled up quickly, once the wheel turns well.
      const far = Math.abs(error.bank) + Math.abs(error.pitch) > 0.12;
      const upright = far
        ? near(dt, 25) * Math.max(0, this.spin - 0.5) * 2
        : near(dt, 700) * this.spin;
      error.bank += (wrap(bank) - error.bank) * upright;
      error.pitch += (wrap(pitch) - error.pitch) * upright;
    }
    // A slow wheel no longer resists: it falls over, and its direction wanders off.
    const weak = Math.max(0, 0.72 - this.spin);
    // Only a wheel that runs down falls on; one at rest stays where it lies.
    const falls = speed < this.spin ? weak * Math.min(1, this.spin * 5) : 0;
    error.bank += (0.9 - error.bank) * near(dt, 90) * falls;
    error.pitch += (-0.35 - error.pitch) * near(dt, 120) * falls;
    error.heading = wrap(error.heading - (EARTH * Math.sin(lat) + 0.8e-5) * dt + 0.06 * falls * dt);
    this.swing(now, force, push, dt);
  }

  /** Sets the direction by the compass, as the knob does. `share` is how much of the way. */
  align(share = 1): void {
    this.error.heading += wrap(-this.field.declination - this.error.heading) * share;
  }

  /**
   * The card floats level to what feels like down. In a turn the steep field then pulls it aside: it
   * lags behind near north and runs ahead near south.
   */
  private swing(now: Attitude, force: Vec3, push: number, dt: number): void {
    const d = this.down;
    if (push > 1) {
      const k = near(dt, 0.9);
      d.x += (-force.x / push - d.x) * k;
      d.y += (-force.y / push - d.y) * k;
      d.z += (-force.z / push - d.z) * k;
    }
    const size = Math.hypot(d.x, d.y, d.z) || 1;
    const [x, y, z] = [d.x / size, d.y / size, d.z / size];
    const { declination, dip } = this.field;
    const [n, v] = [Math.cos(dip), Math.sin(dip)];
    const heading = now.heading - declination;
    const [ch, sh] = [Math.cos(heading), Math.sin(heading)];
    const [cp, sp] = [Math.cos(now.pitch), Math.sin(now.pitch)];
    const [cb, sb] = [Math.cos(now.bank), Math.sin(now.bank)];
    const field = {
      x: n * cp * ch - v * sp,
      y: n * (sb * sp * ch - cb * sh) + v * sb * cp,
      z: n * (cb * sp * ch + sb * sh) + v * cb * cp,
    };
    const lost = field.x * x + field.y * y + field.z * z;
    const flat = { x: field.x - x * lost, y: field.y - y * lost, z: field.z - z * lost };
    // Ahead and to the right on the level of the card.
    const ahead = { x: 1 - x * x, y: -x * y, z: -x * z };
    const right = { x: 0, y: z, z: -y };
    const along = flat.x * ahead.x + flat.y * ahead.y + flat.z * ahead.z;
    const across = flat.y * right.y + flat.z * right.z;
    const shown = Math.atan2(-across, along / Math.max(0.2, Math.hypot(ahead.x, ahead.y, ahead.z)));
    this.compass = wrap(this.compass + wrap(shown - this.compass) * near(dt, 0.7));
  }
}
