import {
  type AircraftData,
  type Controls,
  type LoadItem,
  neutralControls,
} from '../../../src/sim/flight/aircraft.ts';
import { type FlightWorld, flatWorld } from '../../../src/sim/flight/air.ts';
import { AIRCRAFT, LOAD } from '../../../src/app/starts.ts';
import { FlightModel, indicated } from '../../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../../src/sim/math/geo.ts';

export const KT = 0.514444;
export const FT = 0.3048;
export const LB = 0.45359237;
export const STEP = 1 / 240;

/** Fuel plus one ballast that together give a weight and a balance (handbook station, inches). */
export function ballast(data: AircraftData, kg: number, station: number): LoadItem[] {
  const { mass } = data;
  const fuel = ['fuelLeft', 'fuelRight'].map((k) => ({ kg: 58, at: mass.places[k]!.at }));
  const rest = kg - mass.emptyKg - 116;
  const have = mass.emptyKg * mass.emptyAt.x + fuel.reduce((s, f) => s + f.kg * f.at.x, 0);
  const x = (-station * 0.0254 * kg - have) / rest;
  return [...fuel, { kg: rest, at: { x, y: 0, z: 0.1 } }];
}

export interface Aim {
  /** Airspeed to hold with the elevator, m/s calibrated. */
  speed?: number;
  /** Height to hold with the elevator, m. */
  height?: number;
  /** Pitch to hold, rad. */
  pitch?: number;
  bank?: number;
  heading?: number;
}

/** A calm pilot for tests. It only moves the controls, like anyone else. */
export class Pilot {
  readonly controls: Controls = neutralControls();
  private sum = 0;
  private target: number | null = null;
  private yawSum = 0;

  constructor(readonly model: FlightModel) {}

  fly(aim: Aim, dt = STEP): void {
    const { model: m, controls: c } = this;
    const a = m.euler;
    const quick = Math.min(1.5, (45 / Math.max(15, m.calibrated)) ** 2);
    this.target ??= a.pitch;
    let want = aim.pitch ?? this.target;
    if (aim.speed !== undefined) {
      const error = m.calibrated - aim.speed;
      const rate =
        (m.velocity.x * this.ax(dt) + m.velocity.z * this.az(dt)) / Math.max(1, m.airspeed);
      this.target += clamp(0.006 * error + 0.02 * rate, 0.05) * dt * 3;
      want = this.target + clamp(0.012 * error, 0.08);
    } else if (aim.height !== undefined) {
      const climb = clamp((aim.height - m.position.height) * 0.15, 3);
      const error = climb - m.velocity.y;
      this.target += clamp(0.012 * error, 0.03) * dt;
      want = this.target + clamp(0.02 * error, 0.08);
    }
    this.target = Math.max(-0.5, Math.min(0.5, this.target));
    const off = want - a.pitch;
    this.sum = Math.max(-1, Math.min(1, this.sum + off * dt * 2 * quick));
    c.pitch = limit(3 * quick * off + this.sum - 0.9 * quick * m.rates.y);
    let bank = aim.bank ?? 0;
    if (aim.heading !== undefined) {
      const turn = Math.atan2(Math.sin(aim.heading - a.heading), Math.cos(aim.heading - a.heading));
      bank = clamp(turn * 1.2, 0.35);
    }
    c.roll = limit(quick * (2.2 * (bank - a.bank) - 0.7 * m.rates.x));
    this.yawSum = Math.max(-1, Math.min(1, this.yawSum + m.beta * dt * 1.5));
    c.yaw = limit(1.2 * m.beta + this.yawSum - 0.4 * (m.rates.z - this.turnRate(a.bank)));
  }

  private turnRate(bank: number): number {
    return (9.81 * Math.sin(bank)) / Math.max(15, this.model.airspeed);
  }

  private lastX = NaN;
  private lastZ = NaN;
  private ax(dt: number): number {
    const v = this.model.velocity.x;
    const a = Number.isNaN(this.lastX) ? 0 : (v - this.lastX) / dt;
    this.lastX = v;
    return a;
  }
  private az(dt: number): number {
    const v = this.model.velocity.z;
    const a = Number.isNaN(this.lastZ) ? 0 : (v - this.lastZ) / dt;
    this.lastZ = v;
    return a;
  }
}

const clamp = (v: number, most: number) => Math.max(-most, Math.min(most, v));
const limit = (v: number) => clamp(v, 1);

export interface Start {
  data: AircraftData;
  load?: LoadItem[];
  world?: FlightWorld;
  heightFt?: number;
  /** Calibrated. */
  speedKt?: number;
  rpm?: number;
  heading?: number;
  set?: Partial<Controls>;
}

/** An aircraft in the air with a pilot at the controls. */
export function airborne(s: Start): { model: FlightModel; pilot: Pilot } {
  const model = new FlightModel(s.data, s.world ?? flatWorld({ height: -3000 }), s.load ?? []);
  const height = (s.heightFt ?? 3000) * FT;
  const pilot = new Pilot(model);
  Object.assign(pilot.controls, s.set);
  model.flaps = pilot.controls.flaps * s.data.controls.flapsMax;
  const air = { temperatureK: 0, pressurePa: 0 };
  model.world.air({ lat: 0, lon: 0, height }, air);
  const ratio = Math.sqrt(1.225 / (air.pressurePa / (287.053 * air.temperatureK)));
  const speed = (s.speedKt ?? 80) * KT * ratio;
  model.place(
    geoDeg(37.5, -122.2, height),
    { heading: s.heading ?? 0, pitch: 4 * DEG, bank: 0 },
    speed,
    0,
    s.rpm ?? 2400,
  );
  model.settle(pilot.controls, 0.5);
  return { model, pilot };
}

/** Low over a runway, slow and with the power off. */
export function landingStart(heightM: number): { model: FlightModel; pilot: Pilot } {
  const p = airborne({
    data: AIRCRAFT,
    load: LOAD,
    world: flatWorld(),
    heightFt: (heightM + 1.2) / FT,
    speedKt: 66,
    rpm: 1300,
    set: { flaps: 0.5 },
  });
  return p;
}

/** An aircraft on its wheels, settled, brakes on. */
export function parked(s: Start): { model: FlightModel; pilot: Pilot } {
  const world = s.world ?? flatWorld();
  const model = new FlightModel(s.data, world, s.load ?? []);
  const pilot = new Pilot(model);
  Object.assign(pilot.controls, s.set, { brakeLeft: 1, brakeRight: 1, throttle: 0 });
  model.flaps = pilot.controls.flaps * s.data.controls.flapsMax;
  const at = geoDeg(37.5, -122.2);
  const lowest = Math.max(...s.data.wheels.map((w) => w.at.z)) - model.mass.cg.z;
  at.height = world.groundHeight(at) + lowest - 0.08;
  model.place(at, { heading: s.heading ?? 0, pitch: 0, bank: 0 }, 0, 0, s.data.engine ? 700 : 0);
  for (let t = 0; t < 6; t += STEP) model.step(pilot.controls, STEP);
  return { model, pilot };
}

/** Flies for a time; `each` may change the aim or stop by returning false. */
export function run(
  p: { model: FlightModel; pilot: Pilot },
  seconds: number,
  aim: Aim | null,
  each?: (t: number) => boolean | void,
): number {
  const steps = Math.round(seconds / STEP);
  for (let k = 0; k < steps; k++) {
    if (aim) p.pilot.fly(aim);
    p.model.step(p.pilot.controls, STEP);
    if (each?.(k * STEP) === false) return k * STEP;
  }
  return seconds;
}

export const kias = (m: FlightModel): number => indicated(m.data, m.calibrated) / KT;
/** Calibrated speed for an indicated one, knots. */
export function kcas(data: AircraftData, shown: number): number {
  let lo = 0;
  let hi = 300;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (indicated(data, mid * KT) / KT < shown) lo = mid;
    else hi = mid;
  }
  return lo;
}
