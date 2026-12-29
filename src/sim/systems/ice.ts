import type { Moisture } from '../flight/air.ts';
import type { SystemsData } from './data.ts';

const between = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Ice on the aircraft: on wing and tail, over the pitot tube, and frost on the windows. */
export class Ice {
  /** Thickness at the front of the wing, mm. */
  mm = 0;
  /** Frost on the windows, 0 to 1. */
  frost = 0;

  constructor(readonly data: SystemsData['ice']) {}

  get kg(): number {
    return this.mm * 1e-3 * this.data.frontM2 * 850;
  }

  /** How much the wing has lost, 0 to 1. */
  get share(): number {
    return Math.min(1, this.mm / this.data.worstMm);
  }

  /** Gives the change of the ice over the pitot tube, 1 closes it. */
  step(
    now: { airK: number; speed: number; pitotHeat: number; defrost: number },
    moisture: Moisture,
    dt: number,
  ): number {
    const celsius = now.airK - 273.15;
    // Drops stay liquid well below freezing; under -20 C most clouds are made of ice already.
    const wet = moisture.liquid * between((celsius + 24) / 10, 0, 1);
    if (celsius < 0) {
      // Half of the drops in the way hit the front of the wing.
      this.mm += ((0.5 * wet * now.speed) / 850) * dt;
      this.mm = Math.max(0, this.mm - 0.0004 * dt * (moisture.spreadK > 2 ? 1 : 0));
    } else this.mm = Math.max(0, this.mm - 0.05 * (0.3 + celsius) * dt);

    const damp = between(1 - moisture.spreadK / 1.5, 0, 1);
    const grows = celsius < 0 ? (0.3 * damp + Math.min(1, wet * 3)) / 70 : 0;
    const clears = now.defrost / 28 + (celsius > 0 ? 1 / 12 : 1 / 900);
    this.frost = between(this.frost + (grows * (1 - this.frost) - clears * this.frost) * dt, 0, 1);

    if (now.pitotHeat > 0.5 || celsius > 0) return -dt / 15;
    return (Math.min(1, wet * 3) * dt) / 45;
  }
}
