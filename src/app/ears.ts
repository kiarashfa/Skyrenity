import { type Cues, restingCues } from '../audio/cues.ts';
import { density, G, RHO0, soundSpeed } from '../sim/flight/air.ts';
import type { FlightModel } from '../sim/flight/model.ts';
import { bodyToLocal } from '../sim/math/frames.ts';
import { DEG, EARTH_A, type Geo, type Vec3 } from '../sim/math/geo.ts';

/** Pressure in the intake that counts as full, inches of mercury. */
const FULL = 29.92;
/** The warning starts at this angle before the stall: 5 to 10 knots early in level flight. */
export const WARN = 8 * DEG;
/** Seconds a standing wheel needs to reach the speed of the ground. */
const SPIN_UP = 0.11;

/** Somebody outside: the place, its height above the ground, and the way to the right. */
export interface Listener {
  eye: Geo;
  over: number;
  right: Vec3;
}

/** Turns the state of the flight into what the sound needs to know, once for every picture. */
export class Ears {
  readonly cues: Cues = restingCues();
  /** Speed of each tire's tread: it stands in the air and must catch up with the ground. */
  private readonly tread: number[] = [];
  private readonly touching: boolean[] = [];
  private sink = 0;
  private ended = false;

  /** Forgets the wheels, for a flight that starts anew. */
  reset(model: FlightModel): void {
    const speed = Math.hypot(model.velocity.x, model.velocity.z);
    model.wheels.forEach((w, k) => {
      this.touching[k] = w.onGround;
      this.tread[k] = w.onGround ? speed : 0;
    });
    this.sink = 0;
    this.ended = false;
  }

  /** `listener` is null for the seat. `ended` tells that the aircraft has just come to grief. */
  update(
    model: FlightModel,
    dt: number,
    listener: Listener | null,
    awake: boolean,
    ended = false,
  ): Cues {
    const { cues: c } = this;
    const s = model.snapshot();
    const engine = s.engines[0];
    const rho = density(model.air);
    c.awake = awake ? 1 : 0;
    c.inside = listener ? 0 : 1;

    c.rpm = engine?.rpm ?? 0;
    c.intake = (engine?.intakeInHg ?? 0) / FULL;
    c.burning = engine && engine.fuelKgS > 0 && engine.rpm > 300 ? 1 : 0;
    const prop = model.propeller;
    if (prop) {
      const tip = (prop.speed * prop.data.diameter) / 2;
      c.tipMach = Math.hypot(tip, s.trueAirspeed) / soundSpeed(model.air);
      // Weight stands for size here: at takeoff an aircraft of this kind pulls a third of it.
      c.thrust = prop.thrust / (0.35 * model.mass.kg * G);
      c.wash = Math.max(0, prop.streamSpeed) * Math.sqrt(rho / RHO0);
    }
    c.speed = s.calibratedAirspeed;
    const flapsMax = model.data.controls.flapsMax;
    c.flaps = flapsMax > 0 ? model.flaps / flapsMax : 0;
    const flying = Math.min(1, s.trueAirspeed / 20);
    c.slip = flying * (Math.abs(s.sideslip) + 0.4 * Math.abs(s.angleOfAttack));
    c.buffet = s.feel.buffet;
    c.jolt = s.feel.bump;
    c.brake = Math.max(model.controls.brakeLeft, model.controls.brakeRight);
    const close = (WARN - s.stallMargin) / WARN;
    c.warning = s.trueAirspeed > 12 ? Math.max(0, Math.min(1, close)) : 0;

    this.wheels(model, s.feel.roughness, dt);
    if (ended && !this.ended) c.impact = 3;
    this.ended = ended;
    if (listener) this.place(model, listener);
    return c;
  }

  private wheels(model: FlightModel, roughness: number, dt: number): void {
    const { cues: c, tread, touching } = this;
    const ground = Math.hypot(model.velocity.x, model.velocity.z);
    let load = 0;
    let slide = 0;
    let met = false;
    model.wheels.forEach((w, k) => {
      if (w.onGround) {
        load += w.load;
        if (!touching[k]) met = true;
        tread[k] = tread[k] ?? 0;
        const behind = ground - tread[k]!;
        slide = Math.max(slide, Math.abs(behind) > 4 ? Math.abs(behind) : 0, w.slide);
        tread[k]! += behind * (1 - Math.exp(-dt / SPIN_UP));
      } else tread[k] = (tread[k] ?? 0) * Math.exp(-dt / 4);
      touching[k] = w.onGround;
    });
    c.weight = load / (model.mass.kg * G);
    c.roll = c.weight > 0 ? ground : 0;
    c.slide = slide;
    // The blow comes from the sink speed just before the wheel met the ground.
    c.impact = met ? Math.max(0.05, this.sink, -model.velocity.y) : 0;
    this.sink = Math.max(0, -model.velocity.y);
    if (c.weight > 0) {
      // The flight model counts pavement as 0.15 and grass as 1 for every m/s.
      c.rough = Math.max(0, Math.min(1, (roughness / Math.max(1, ground) - 0.15) / 0.85));
    }
  }

  private place(model: FlightModel, { eye, right, over }: Listener): void {
    const { cues: c } = this;
    const p = model.position;
    const x = (p.lon - eye.lon) * EARTH_A * Math.cos(p.lat);
    const z = -(p.lat - eye.lat) * EARTH_A;
    const y = p.height - eye.height;
    const flat = Math.hypot(x, z);
    c.distance = Math.max(1, Math.hypot(flat, y));
    const high = Math.max(0.5, over);
    const above = Math.max(0.5, over + y);
    c.echo = Math.max(c.distance, Math.hypot(flat, high + above));
    c.pan = (x * right.x + y * right.y + z * right.z) / c.distance;
    const nose = bodyToLocal(model.attitude, { x: 1, y: 0, z: 0 });
    const along = (x * nose.x + y * nose.y + z * nose.z) / c.distance;
    c.beside = Math.sqrt(Math.max(0, 1 - along * along));
  }
}
