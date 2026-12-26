import type { AircraftData, LoadItem } from '../../../src/sim/flight/aircraft.ts';
import { type FlightWorld, flatWorld, standardAir } from '../../../src/sim/flight/air.ts';
import { cessna177b } from '../../../src/data/aircraft/cessna-177b.ts';
import { DEG } from '../../../src/sim/math/geo.ts';
import { type Aim, airborne, ballast, FT, KT, kcas, kias, LB, parked, run, STEP } from './pilot.ts';

export const FULL = 2500 * LB;
export const MIDDLE = ballast(cessna177b, FULL, 111);
export const REAR = ballast(cessna177b, FULL, 114.5);
export const FORWARD = ballast(cessna177b, FULL, 105.7);
/** The balance of the flight test, 19% of the mean chord. */
export const TESTED = ballast(cessna177b, 2460 * LB, 99.9 + 0.19 * 59.8);

/** Rate of climb in ft/min while passing a height at full power. */
export function climbRate(heightFt: number, shownKt: number): number {
  const speedKt = kcas(cessna177b, shownKt);
  const p = airborne({
    data: cessna177b,
    load: MIDDLE,
    heightFt: heightFt - 300,
    speedKt,
    rpm: 2700,
    set: { throttle: 1, cowlFlaps: 1 },
  });
  let from = 0;
  let to = 0;
  run(p, 60, { speed: speedKt * KT }, (t) => {
    if (t < 25) {
      // Held near the height until speed and power have settled.
      if (p.model.position.height > (heightFt - 100) * FT) {
        p.model.position.height = (heightFt - 100) * FT;
      }
      from = p.model.position.height;
    }
    to = p.model.position.height;
    return t < 45;
  });
  return ((to - from) / FT / 20) * 60;
}

/** True airspeed in knots at which a power setting holds a height. */
export function levelSpeed(
  heightFt: number,
  rpm: number,
  intakeInHg: number,
): { ktas: number; power: number } {
  const p = airborne({
    data: cessna177b,
    load: MIDDLE,
    heightFt,
    speedKt: 115,
    rpm,
    set: { throttle: 1, propeller: (rpm - 1800) / 900 },
  });
  run(p, 100, { height: heightFt * FT }, () => {
    const c = p.pilot.controls;
    const error = intakeInHg - p.model.engine!.intake;
    c.throttle = Math.max(0, Math.min(1, c.throttle + error * 0.1 * STEP));
  });
  return {
    ktas: p.model.airspeed / KT,
    power: p.model.engine!.powerW / p.model.engine!.data.ratedPowerW,
  };
}

/**
 * Stall speed in knots, calibrated, with the engine idling: speed falls by one knot a second, and
 * the speed that counts is the lowest one that still carries the full weight.
 */
export function stallSpeed(
  data: AircraftData,
  load: LoadItem[],
  flaps: number,
  fromKt: number,
): { speed: number; model: ReturnType<typeof airborne>['model']; lowestPitch: number } {
  const p = airborne({ data, load, heightFt: 4000, speedKt: fromKt, rpm: 1300, set: { flaps } });
  const aim = { speed: fromKt * KT };
  run(p, 12, aim);
  let best = Infinity;
  let lowestPitch = 1;
  run(p, 45, aim, () => {
    aim.speed -= KT * STEP;
    const v = p.model.calibrated / KT / Math.sqrt(Math.max(0.3, p.model.loadFactor));
    best = Math.min(best, v);
    if (p.model.alpha > 0.2) lowestPitch = Math.min(lowestPitch, p.model.euler.pitch);
    return p.model.velocity.y > -11;
  });
  return { speed: best, model: p.model, lowestPitch };
}

/** A field at a pressure height, warmer than standard by `warmer`. */
export function field(heightFt: number, warmer: number, more: Partial<FlightWorld> = {}) {
  return flatWorld({
    height: heightFt * FT,
    air: (p, out) => standardAir(p.height, out, warmer),
    ...more,
  });
}

/** Short-field takeoff with flaps 15: ground roll and distance over 50 ft, in feet. */
export function takeoff(world: FlightWorld): { roll: number; over50: number; liftOff: number } {
  const p = parked({ data: cessna177b, load: MIDDLE, world, set: { flaps: 0.5, cowlFlaps: 1 } });
  const { model, pilot } = p;
  const c = pilot.controls;
  c.throttle = 1;
  run(p, 5, null);
  const start = model.position.lat;
  const far = () => ((model.position.lat - start) * 6.36e6) / FT;
  const ground = model.position.height;
  c.brakeLeft = c.brakeRight = 0;
  let roll = 0;
  let over50 = 0;
  let liftOff = 0;
  const aim: Aim = { pitch: 0, heading: 0 };
  run(p, 60, null, () => {
    pilot.fly(aim);
    const flying = roll > 0;
    if (!flying) {
      // The nose stays level until just before the stated speed.
      const ready = kias(model) > 50;
      c.pitch = ready ? c.pitch : -0.1;
      aim.pitch = ready ? Math.min(9 * DEG, aim.pitch! + 9 * DEG * STEP) : model.euler.pitch;
      c.roll = -2 * model.euler.bank;
      const drift = Math.sin(model.euler.heading);
      c.yaw = Math.max(-1, Math.min(1, -6 * drift - 3 * model.rates.z));
      if (model.wheels.every((w) => !w.onGround)) {
        roll = far();
        liftOff = kias(model);
      }
    } else {
      delete aim.pitch;
      aim.speed = kcas(cessna177b, 57) * KT;
    }
    over50 = far();
    return model.position.height - ground < 50 * FT;
  });
  return { roll, over50, liftOff };
}

/** Short-field landing with flaps 30, from 50 ft with the engine idling. */
export function landing(world: FlightWorld): {
  roll: number;
  over50: number;
  sink: number;
  struck: string | null;
} {
  const field = world.groundHeight({ lat: 0.65, lon: -2, height: 0 });
  const speedKt = kcas(cessna177b, 61);
  const p = airborne({
    data: cessna177b,
    load: MIDDLE,
    world,
    heightFt: field / FT + 450,
    speedKt,
    rpm: 1200,
    set: { flaps: 1 },
  });
  const { model, pilot } = p;
  const c = pilot.controls;
  const aim: Aim = { speed: speedKt * KT, heading: 0 };
  const wheels = () => model.heightOverGround - 1.27 - (0 - model.mass.cg.z);
  let start: number | null = null;
  let down: number | null = null;
  let sink = 0;
  run(p, 90, null, () => {
    const h = wheels();
    if (start === null && h < 50 * FT) start = model.position.lat;
    if (down === null) {
      // The flare: the closer the ground, the less the aircraft may sink.
      if (h < 7) {
        delete aim.speed;
        const wish = -0.45 - 0.55 * Math.max(0, h);
        const more = Math.max(-0.05, Math.min(0.12, 0.05 * (wish - model.velocity.y)));
        aim.pitch = Math.min(11 * DEG, model.euler.pitch + more);
      }
      pilot.fly(aim);
      if (model.wheels.some((w) => w.onGround)) {
        down = model.position.lat;
        sink = -model.velocity.y;
      }
    } else {
      c.flaps = 0;
      c.pitch = model.euler.pitch > 1 * DEG ? 0.1 : 0.5;
      c.roll = -2 * model.euler.bank;
      const drift = Math.sin(model.euler.heading);
      c.yaw = Math.max(-1, Math.min(1, -4 * drift - 2 * model.rates.z));
      c.brakeLeft = c.brakeRight = model.wheels[0]!.onGround ? 0.33 : 0;
    }
    return down === null || Math.hypot(model.velocity.x, model.velocity.z) > 0.4;
  });
  const feet = (a: number) => ((model.position.lat - a) * 6.36e6) / FT;
  return { roll: feet(down!), over50: feet(start!), sink, struck: model.struck };
}

/** Full aileron from level flight with the rudder held, as in the flight test. */
export function rollTest(mph: number): { to30: number; rate: number; slip: number } {
  const p = airborne({
    data: cessna177b,
    load: TESTED,
    heightFt: 4000,
    speedKt: mph * 0.869,
    rpm: 2300,
    set: { throttle: mph > 100 ? 0.75 : 0.5, propeller: 0.6 },
  });
  run(p, 15, { speed: mph * 0.44704 });
  const { model, pilot } = p;
  let to30 = 0;
  let rate = 0;
  let slip = 0;
  run(p, 4, null, (t) => {
    pilot.controls.roll = -Math.min(1, t / 0.2);
    const bank = -model.euler.bank / DEG;
    rate = Math.max(rate, -model.rates.x / DEG);
    if (!to30 && bank >= 30) {
      to30 = t;
      slip = Math.abs(model.beta) / DEG;
    }
    return bank < 60;
  });
  return { to30, rate, slip };
}

/** Period and damping of a swing, from the times and heights of its peaks around a middle. */
export function swing(samples: number[], every: number): { period: number; damping: number } {
  const peaks: { t: number; v: number }[] = [];
  for (let k = 1; k < samples.length - 1; k++) {
    const [a, b, c] = [samples[k - 1]!, samples[k]!, samples[k + 1]!];
    if ((b > a && b >= c) || (b < a && b <= c)) peaks.push({ t: k * every, v: b });
  }
  if (peaks.length < 3) return { period: NaN, damping: 1 };
  // Steps between neighbors shrink by the same factor, whatever the middle is.
  const n = peaks.length - 1;
  const steps = peaks.slice(1).map((p, k) => Math.abs(p.v - peaks[k]!.v));
  const shrink = Math.log(steps[0]! / steps[steps.length - 1]!) / Math.max(1, steps.length - 1);
  const damping = shrink / Math.hypot(Math.PI, shrink);
  return { period: (2 * (peaks[n]!.t - peaks[0]!.t)) / n, damping };
}

/** The slow exchange of height and speed after a push, controls held. */
export function phugoid(flaps: number): { period: number; damping: number } {
  const p = airborne({
    data: cessna177b,
    load: TESTED,
    heightFt: 4000,
    speedKt: 69.5,
    rpm: 2300,
    set: { throttle: flaps ? 0.55 : 0.4, propeller: 0.6, flaps },
  });
  run(p, 50, { height: 4000 * FT }, () => {
    // Power for 80 mph in level flight.
    const c = p.pilot.controls;
    c.throttle += (80 * 0.44704 - p.model.calibrated) * 0.02 * STEP;
    c.throttle = Math.max(0, Math.min(1, c.throttle));
  });
  const { model, pilot } = p;
  const held = pilot.controls.pitch;
  const speeds: number[] = [];
  run(p, 75, null, (t) => {
    pilot.controls.pitch = held + (t < 1.5 ? 0.12 : 0);
    pilot.controls.roll = -2 * model.euler.bank - 0.7 * model.rates.x;
    if (t > 6 && Math.round(t / STEP) % 24 === 0) speeds.push(model.calibrated);
  });
  return swing(speeds, 24 * STEP);
}

/** Sideslip after the rudder is let go. */
export function dutchRoll(mph: number): { period: number; damping: number; left: number } {
  const p = airborne({
    data: cessna177b,
    load: TESTED,
    heightFt: 4000,
    speedKt: mph * 0.869,
    rpm: 2300,
    set: { throttle: mph > 100 ? 0.75 : 0.5, propeller: 0.6 },
  });
  run(p, 15, { speed: mph * 0.44704 });
  const { model, pilot } = p;
  const { yaw, roll, pitch } = pilot.controls;
  const slip: number[] = [];
  run(p, 14, null, (t) => {
    Object.assign(pilot.controls, { roll, pitch, yaw: yaw + (t < 1.2 ? 0.6 : 0) });
    if (t > 1.3 && Math.round(t / STEP) % 12 === 0) slip.push(model.beta);
  });
  return { ...swing(slip.slice(0, 160), 12 * STEP), left: Math.abs(slip.at(-1)!) / DEG };
}
