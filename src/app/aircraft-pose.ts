import type { AircraftPose } from '../render/aircraft/exterior.ts';
import type { FlightModel } from '../sim/flight/model.ts';

/** Tire radius, and how far the drawn wheel stands below the one of the flight model, m. */
const WHEELS = [
  { radius: 0.176, lower: 0.036 },
  { radius: 0.2065, lower: 0.016 },
  { radius: 0.2065, lower: 0.016 },
];
const FULL = Math.PI * 2;

/** Copies the controls, the propeller and the wheels of the flight model to the drawn aircraft. */
export class PoseKeeper {
  private time = 0;
  private readonly turning = [0, 0, 0];

  /** `lit` is how strongly each group of lamps shines, 0 to 1. */
  update(
    model: FlightModel,
    pose: AircraftPose,
    dt: number,
    lit: { position: number; beacon: number; strobe: number; panel?: number },
  ): void {
    const { controls: c, data } = model;
    this.time = (this.time + dt) % 60;
    pose.aileronLeft = model.aileronLeft;
    pose.aileronRight = model.aileronRight;
    pose.flaps = model.flaps;
    pose.rudder = model.rudder;
    pose.tailplane = model.elevator + data.tailplane.rootIncidence;
    pose.steer = Math.max(-1, Math.min(1, c.yaw)) * (data.wheels[0]?.steer ?? 0);
    pose.cowlFlaps = c.cowlFlaps;
    // The pilot looks into a turn and around; the other one looks out of the window at times.
    const turn = Math.max(-0.7, Math.min(0.7, model.euler.bank * 1.1));
    const wander = (s: number) =>
      Math.sin(this.time * FULL * s) + Math.sin(this.time * FULL * 2 * s + 1);
    const looks = [turn + 0.16 * wander(5 / 60), 0.5 * turn + 0.12 + 0.22 * wander(3 / 60)];
    const near = dt === 0 ? 1 : 1 - Math.exp(-dt / 0.35);
    for (const k of [0, 1] as const) pose.heads[k] += (looks[k]! - pose.heads[k]) * near;
    pose.lamps.panel = lit.panel ?? 0;
    const speed = model.propeller?.speed ?? 0;
    pose.propeller.speed = speed;
    pose.propeller.angle = (pose.propeller.angle + speed * dt) % FULL;
    const { velocity: v } = model;
    const ground = Math.hypot(v.x, v.z);
    model.wheels.forEach((w, k) => {
      const [shape, seen] = [WHEELS[k], pose.wheels[k]];
      if (!shape || !seen) return;
      // In the air a wheel goes on turning for a while.
      if (w.onGround) this.turning[k] = ground / shape.radius;
      else this.turning[k]! *= Math.exp(-dt / 4);
      seen.rolled = (seen.rolled + this.turning[k]! * dt) % FULL;
      seen.up += (w.compression + shape.lower - seen.up) * Math.min(1, dt * 30);
      if (dt === 0) seen.up = w.compression + shape.lower;
    });
    // One flash a second, fading like a lamp.
    const t = this.time % 1;
    pose.lamps.position = 0.6 * lit.position;
    pose.lamps.beacon = t < 0.28 ? Math.sin((t / 0.28) * Math.PI) * 5 * lit.beacon : 0;
    // White flashes at the tips: two short ones, then a pause.
    const s = (this.time * 0.87 + 0.4) % 1;
    pose.lamps.strobe = s < 0.05 || (s > 0.14 && s < 0.19) ? lit.strobe : 0;
  }
}
