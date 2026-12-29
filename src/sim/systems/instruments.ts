import { type FlightModel, indicated } from '../flight/model.ts';
import type { Systems } from './systems.ts';

/** What the instruments show: what their sensors read, with the delay of the real ones. */
export interface Readings {
  airspeedKt: number;
  altitudeFt: number;
  climbFpm: number;
  /** Direction, bank and nose as the gyros hold them, rad, and the magnetic compass. */
  heading: number;
  bank: number;
  pitch: number;
  compass: number;
  /** Turn to the right, rad/s, and how far the ball hangs to the right, rad. */
  turn: number;
  slip: number;
  manifoldInHg: number;
  rpm: number;
  /** Warmth of the exhaust, 0 to 1 of the scale. */
  exhaust: number;
  suctionInHg: number;
  fuelPsi: number;
  oilPsi: number;
  /** Warmth of the oil and of the hottest cylinder, degrees Fahrenheit. */
  oilF: number;
  headF: number;
  /** Current into the battery, A. */
  amps: number;
  /** Fuel in each wing, 0 to 1. */
  fuelLeft: number;
  fuelRight: number;
}

/** Seconds until a pointer has covered most of the way. */
const DELAY = {
  airspeedKt: 0.25,
  altitudeFt: 0.35,
  climbFpm: 2.2,
  turn: 0.35,
  slip: 0.18,
  manifoldInHg: 0.25,
  rpm: 0.2,
  exhaust: 1,
  suctionInHg: 0.3,
  fuelPsi: 0.3,
  oilPsi: 0.4,
  oilF: 1.5,
  headF: 1.5,
  amps: 0.3,
  fuelLeft: 3,
  fuelRight: 3,
};
const HG = 3386.389;

/** Height in the standard atmosphere for a pressure: what an altimeter set to 29.92 shows. */
export const pressureAltitudeFt = (pa: number): number =>
  (1 - (pa / 101_325) ** 0.190263) * 145_366.45;

/** The instruments of the panel. */
export class Instruments {
  readonly readings: Readings = {
    airspeedKt: 0,
    altitudeFt: 0,
    climbFpm: 0,
    heading: 0,
    bank: 0,
    pitch: 0,
    compass: 0,
    turn: 0,
    slip: 0,
    manifoldInHg: 29.9,
    rpm: 0,
    exhaust: 0,
    suctionInHg: 0,
    fuelPsi: 0,
    oilPsi: 0,
    oilF: 60,
    headF: 60,
    amps: 0,
    fuelLeft: 0,
    fuelRight: 0,
  };
  /** Pressure at sea level that the altimeter is set to, Pa. The co-pilot sets it. */
  settingPa = 101_325;
  private before: number | null = null;

  private sensed(
    model: FlightModel,
    systems: Systems,
    dt: number,
  ): Pick<Readings, keyof typeof DELAY> {
    const { sums, rates, euler } = model;
    const { pressures, electrical, engine, fuel, gyros } = systems;
    const altitudeFt = pressureAltitudeFt(pressures.staticPa) - pressureAltitudeFt(this.settingPa);
    const climbFpm =
      this.before === null || dt <= 0
        ? model.velocity.y * 196.85
        : ((altitudeFt - this.before) / dt) * 60;
    this.before = altitudeFt;
    // The ball rolls to where the sum of weight and side force points.
    const slip = Math.max(-0.26, Math.min(0.26, -Math.atan2(sums.fy, Math.max(1, -sums.fz))));
    // These gauges get their pointer moved by current: without it they fall to the low end.
    const live = electrical.at('instruments');
    const low = (v: number, least: number) => least + (v - least) * live;
    return {
      airspeedKt: indicated(model.data, pressures.calibrated) * 1.94384,
      altitudeFt,
      climbFpm,
      // Its gyro is tilted by 30 degrees, so it feels some of the roll as well.
      turn: (rates.z * Math.cos(euler.bank) + rates.x * 0.5) * electrical.at('turn'),
      slip,
      manifoldInHg: model.engine?.intake ?? model.air.pressurePa / HG,
      rpm: ((model.propeller?.speed ?? 0) * 30) / Math.PI,
      exhaust: engine.exhaust,
      suctionInHg: gyros.suction,
      fuelPsi: fuel.psi,
      oilPsi: low(engine.gaugePsi, 0),
      oilF: low(engine.oilF, 40),
      headF: low(engine.headF, 60),
      amps: electrical.amps,
      fuelLeft: low(fuel.shown('left', slip), 0),
      fuelRight: low(fuel.shown('right', slip), 0),
    };
  }

  /** `dt` is the time since the last call; 0 puts every pointer in its place at once. */
  update(model: FlightModel, systems: Systems, dt: number): void {
    if (dt <= 0) this.before = null;
    const r = this.readings;
    const { heading, bank, pitch } = model.euler;
    const { error, compass } = systems.gyros;
    r.heading = heading + error.heading;
    r.bank = bank + error.bank;
    r.pitch = pitch + error.pitch;
    r.compass = compass;
    const sensed = this.sensed(model, systems, dt);
    for (const key of Object.keys(DELAY) as (keyof typeof DELAY)[]) {
      const share = dt <= 0 ? 1 : 1 - Math.exp(-dt / DELAY[key]);
      r[key] += (sensed[key] - r[key]) * share;
    }
  }
}
