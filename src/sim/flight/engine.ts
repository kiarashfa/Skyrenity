import type { EngineData } from './aircraft.ts';

const INHG = 3386.389;

/**
 * A piston engine without a compressor, as a formula for power fitted to a handbook. The mixture is
 * taken as right for the height. Heat, oil and carburetor ice are not part of it.
 */
export class PistonEngine {
  /** Intake pressure in inches of mercury. */
  intake = 29.92;
  powerW = 0;
  torque = 0;
  fuelKgS = 0;

  constructor(readonly data: EngineData) {}

  step(
    throttle: number,
    burning: boolean,
    omega: number,
    pressurePa: number,
    temperatureK: number,
    /** Pressure of the oncoming air, Pa. */
    onrush: number,
  ): void {
    const d = this.data;
    const x = Math.max(0.02, (omega * 30) / Math.PI / d.ratedRpm);
    const outside = pressurePa / INHG;
    // Air flows in through the throttle and out through the cylinders until both agree.
    const open = d.throttleIdle + (d.throttleFull - d.throttleIdle) * throttle ** 1.6;
    const z = open / x;
    this.intake = ((outside + (d.ram * onrush) / INHG) * z) / (1 + z ** 4) ** 0.25;
    // Standard temperature at this pressure: warm air is thinner and gives less power.
    const standard = 288.15 * (pressurePa / 101325) ** 0.190263;
    const cold = Math.sqrt(standard / temperatureK);
    const [from, to] = d.cleanBurn;
    const t = Math.max(0, Math.min(1, (this.intake - from) / (to - from)));
    const clean = burning ? t * t * (3 - 2 * t) : 0;
    const p = d.power;
    const work = p.intake * this.intake * clean * cold;
    const share = work + p.outside * outside + p.constant + p.speed * x;
    // `share` is mean pressure in the cylinders, so it gives torque directly.
    const ratedTorque = (d.ratedPowerW * 30) / (Math.PI * d.ratedRpm);
    this.torque = ratedTorque * share;
    // Friction cannot turn a standing engine backward.
    if (this.torque < 0) this.torque *= Math.min(1, x / 0.05);
    this.powerW = this.torque * omega;
    const used = Math.max(0, this.powerW / d.ratedPowerW);
    this.fuelKgS = burning ? Math.max(d.fuelIdle, d.fuelFull * (0.02 + 0.98 * used)) : 0;
  }
}
