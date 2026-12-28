import { type FlightModel, indicated } from '../flight/model.ts';

/** What the instruments show. They follow the truth with the delay of the real ones. */
export interface Readings {
  airspeedKt: number;
  altitudeFt: number;
  climbFpm: number;
  /** Heading, bank and pitch as the gyros hold them, rad. */
  heading: number;
  bank: number;
  pitch: number;
  /** Turn to the right, rad/s, and how far the ball hangs to the right, rad. */
  turn: number;
  slip: number;
  manifoldInHg: number;
  rpm: number;
  /** Warmth of the exhaust, 0 to 1 of the scale. */
  exhaust: number;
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
  exhaust: 6,
};
const HG = 3386.389;
const TOP_POWER = 134_000;

/** Height in the standard atmosphere for a pressure: what an altimeter set to 29.92 shows. */
export const pressureAltitudeFt = (pa: number): number =>
  (1 - (pa / 101_325) ** 0.190263) * 145_366.45;

/** The instruments of the panel, driven by the flight model. */
export class Instruments {
  readonly readings: Readings = {
    airspeedKt: 0,
    altitudeFt: 0,
    climbFpm: 0,
    heading: 0,
    bank: 0,
    pitch: 0,
    turn: 0,
    slip: 0,
    manifoldInHg: 29.9,
    rpm: 0,
    exhaust: 0,
  };
  /** Pressure at sea level that the altimeter is set to, Pa. The co-pilot sets it. */
  settingPa = 101_325;
  private before: number | null = null;

  private truth(model: FlightModel, dt: number): Omit<Readings, 'heading' | 'bank' | 'pitch'> {
    const { sums, rates, euler } = model;
    const altitudeFt =
      pressureAltitudeFt(model.air.pressurePa) - pressureAltitudeFt(this.settingPa);
    const climbFpm =
      this.before === null || dt <= 0
        ? model.velocity.y * 196.85
        : ((altitudeFt - this.before) / dt) * 60;
    this.before = altitudeFt;
    return {
      airspeedKt: indicated(model.data, model.calibrated) * 1.94384,
      altitudeFt,
      climbFpm,
      // Its gyro is tilted by 30 degrees, so it feels some of the roll as well.
      turn: rates.z * Math.cos(euler.bank) + rates.x * 0.5,
      // The ball rolls to where the sum of weight and side force points.
      slip: Math.max(-0.26, Math.min(0.26, -Math.atan2(sums.fy, Math.max(1, -sums.fz)))),
      manifoldInHg: model.engine?.intake ?? model.air.pressurePa / HG,
      rpm: ((model.propeller?.speed ?? 0) * 30) / Math.PI,
      exhaust: Math.min(1, 0.25 + 0.6 * Math.max(0, (model.engine?.powerW ?? 0) / TOP_POWER)),
    };
  }

  /** `dt` is the time since the last call; 0 puts every pointer in its place at once. */
  update(model: FlightModel, dt: number): void {
    if (dt <= 0) this.before = null;
    const r = this.readings;
    const { heading, bank, pitch } = model.euler;
    Object.assign(r, { heading, bank, pitch });
    const truth = this.truth(model, dt);
    for (const key of Object.keys(DELAY) as (keyof typeof DELAY)[]) {
      const share = dt <= 0 ? 1 : 1 - Math.exp(-dt / DELAY[key]);
      r[key] += (truth[key] - r[key]) * share;
    }
  }
}
