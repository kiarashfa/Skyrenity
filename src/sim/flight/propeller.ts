import type { PropellerData } from './aircraft.ts';
import type { Sums } from './sums.ts';

const AROUND = 8;
const STATIONS = 10;
const HUB = 0.2;
/** The last bit of a blade carries no lift, because air slips around the tip. */
const TIP = 0.97;
/** Uneven flow through the disk costs more than the even flow of simple momentum theory. */
const UNEVEN = 1.25;

/**
 * A propeller from blade elements, averaged over one turn. Uneven thrust in a climb, torque,
 * windmilling and the slipstream follow from the airflow at each element.
 *
 * Simplifications: one inflow speed for the whole disk; the wake does not bend; blades are rigid.
 */
export class Propeller {
  /** Turning speed in rad/s. */
  speed = 0;
  /** Blade angle at the stated radius. */
  angle: number;
  thrust = 0;
  /** Torque that the air takes from the shaft. */
  torque = 0;
  /** Speed added to the air at the disk. */
  inflow = 0;
  /** Radius and swirl of the slipstream some way behind the disk. */
  streamRadius: number;
  streamSpeed = 0;
  swirl = 0;

  private readonly radius: number;
  private readonly r = new Float64Array(STATIONS);
  private readonly chord = new Float64Array(STATIONS);
  private readonly twist = new Float64Array(STATIONS);
  private readonly cos = new Float64Array(AROUND);
  private readonly sin = new Float64Array(AROUND);
  private readonly dr: number;

  constructor(readonly data: PropellerData) {
    this.radius = data.diameter / 2;
    this.streamRadius = this.radius;
    this.angle = data.pitch.kind === 'fixed' ? data.pitch.angle : data.pitch.low;
    this.dr = ((TIP - HUB) * this.radius) / STATIONS;
    const screw = Math.tan(data.designAngle) * data.angleRadius;
    for (let k = 0; k < STATIONS; k++) {
      const t = HUB + ((TIP - HUB) * (k + 0.5)) / STATIONS;
      this.r[k] = t * this.radius;
      const p = ((t - HUB) / (1 - HUB)) * (data.chords.length - 1);
      const i = Math.min(data.chords.length - 2, Math.floor(p));
      this.chord[k] = data.chords[i]! + (data.chords[i + 1]! - data.chords[i]!) * (p - i);
      this.twist[k] = Math.atan(screw / this.r[k]!) - data.designAngle;
    }
    for (let k = 0; k < AROUND; k++) {
      this.cos[k] = Math.cos((k * 2 * Math.PI) / AROUND);
      this.sin[k] = Math.sin((k * 2 * Math.PI) / AROUND);
    }
  }

  /**
   * One step. `u, v, w` is the velocity of the hub through the air in body axes, `shaft` the torque
   * from the engine. The lever sets the speed that a constant-speed propeller holds.
   */
  step(
    sums: Sums,
    cg: { x: number; y: number; z: number },
    air: { rho: number; sound: number },
    u: number,
    v: number,
    w: number,
    shaft: number,
    lever: number,
    dt: number,
  ): void {
    const { data, radius } = this;
    const { section: s, blades } = data;
    const { rho, sound } = air;
    const omega = this.speed;
    const through = u + this.inflow * UNEVEN;
    let thrust = 0;
    let torque = 0;
    let fy = 0;
    let fz = 0;
    let my = 0;
    let mz = 0;
    for (let a = 0; a < AROUND; a++) {
      const [c, n] = [this.cos[a]!, this.sin[a]!];
      // The blade points to (y, z) = (c, n) and moves toward (-n, c).
      const cross = -v * n + w * c;
      for (let k = 0; k < STATIONS; k++) {
        const r = this.r[k]!;
        const vt = omega * r + cross;
        const speed2 = through * through + vt * vt;
        const speed = Math.sqrt(speed2);
        if (speed < 0.1) continue;
        const alpha = this.angle + this.twist[k]! - Math.atan2(through, vt);
        const mach = Math.min(0.95, speed / sound);
        const stretch = 1 / Math.sqrt(1 - Math.min(0.7, mach) ** 2);
        const x = alpha - s.zeroLift;
        const linear = s.liftSlope * stretch * Math.sin(x);
        const top = s.clMax;
        const f = 1 / (1 + Math.exp((Math.abs(linear - 0.2) - top) / 0.12));
        const cl = f * linear + (1 - f) * 1.1 * Math.sin(2 * alpha);
        const over = Math.max(0, mach - data.dragRiseMach + 0.1 * Math.max(0, cl - 0.4));
        const sa = Math.sin(alpha);
        const cd =
          s.cd0 + s.cdLift * (cl - 0.35) ** 2 * f + (1 - f) * 1.8 * sa * sa + 6 * over * over;
        const q = 0.5 * rho * speed * this.chord[k]! * this.dr;
        const pull = q * (cl * vt - cd * through);
        const hold = q * (cl * through + cd * vt);
        thrust += pull;
        torque += hold * r;
        fy += hold * n;
        fz -= hold * c;
        my += pull * r * n;
        mz -= pull * r * c;
      }
    }
    const mean = blades / AROUND;
    thrust *= mean;
    torque *= mean;
    this.thrust = thrust;
    this.torque = torque;
    const { hub } = data;
    sums.force(hub.x - cg.x, hub.y - cg.y, hub.z - cg.z, thrust, fy * mean, fz * mean);
    sums.moment(0, my * mean, mz * mean);

    // Momentum: the disk pushes air back until its thrust is matched. Solved with the damping of
    // the blades included, which stays stable at any speed.
    const area = Math.PI * radius * radius;
    const mass = (8 / 3) * rho * radius ** 3;
    const flow = Math.hypot(u + this.inflow, Math.hypot(v, w));
    const balance = thrust - 2 * rho * area * this.inflow * flow;
    const blade =
      0.5 * rho * blades * this.chord[STATIONS >> 1]! * s.liftSlope * omega * radius ** 2 * 0.5;
    this.inflow +=
      (balance * dt) / (mass + dt * (2 * rho * area * (flow + Math.abs(this.inflow)) + blade));

    const behind = Math.max(0, u + 2 * this.inflow);
    this.streamSpeed = 2 * this.inflow;
    const ratio = behind > 1 ? Math.max(0.5, (u + this.inflow) / behind) : 0.5;
    this.streamRadius = radius * Math.sqrt(Math.min(1.5, ratio));
    // The slipstream carries the angular momentum that the blades put in, as a solid turn.
    const carry = Math.PI * rho * Math.max(8, behind) * this.streamRadius ** 3;
    this.swirl = (2 * torque) / carry;

    this.speed = Math.max(0, omega + ((shaft - torque) * dt) / data.inertia);
    const { pitch } = data;
    if (pitch.kind === 'constantSpeed') {
      const rpm = pitch.minRpm + (pitch.maxRpm - pitch.minRpm) * lever;
      const error = (this.speed * 30) / Math.PI - rpm;
      // Oil moves the blades no faster than about 8 degrees a second.
      const rate = Math.max(-0.14, Math.min(0.14, error * 0.0024));
      this.angle = Math.max(pitch.low, Math.min(pitch.high, this.angle + rate * dt));
    }
  }

  /** Sudden change of turning speed, for starts in the air. */
  spin(rpm: number): void {
    this.speed = (rpm * Math.PI) / 30;
  }
}
