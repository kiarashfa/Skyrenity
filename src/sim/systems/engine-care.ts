import type { Moisture } from '../flight/air.ts';
import type { SystemsData } from './data.ts';

const between = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const near = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);
const smooth = (a: number, b: number, v: number) => {
  const t = between((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const fahrenheit = (kelvin: number) => kelvin * 1.8 - 459.67;

/** Fuel for its air at which an engine gives the most power; 1 burns both without a rest. */
export const BEST_POWER = 1.12;
/** Full rich at sea level. */
const FULL_RICH = 1.35;

/** How rich the engine runs: thin air makes the same lever richer. */
export const richness = (lever: number, density: number): number =>
  FULL_RICH * between(lever, 0, 1) ** 0.8 * Math.sqrt(1.225 / density);

/** Lever for a wanted richness. */
export const leverFor = (rich: number, density: number): number =>
  between((rich / FULL_RICH / Math.sqrt(1.225 / density)) ** 1.25, 0, 1);

/** Share of the best power that is left at a richness. */
export function strength(rich: number): number {
  const off = rich - BEST_POWER;
  const share = off > 0 ? 1 - 0.9 * off * off : 1 - 3 * off * off;
  return Math.max(0, share) * smooth(0.6, 0.74, rich) * (1 - smooth(2.1, 2.6, rich));
}

/** Warmth of cylinders and oil, oil pressure, and ice in the carburetor. */
export class EngineCare {
  headF = 60;
  oilF = 60;
  oilPsi = 0;
  /** Exhaust warmth, 0 to 1 of the gauge. */
  exhaust = 0;
  /** Ice in the throat of the carburetor, 0 to 1. */
  carbIce = 0;

  constructor(readonly data: SystemsData['oil']) {}

  /** `dt` 0 puts everything where it settles. */
  step(
    now: {
      rpm: number;
      /** Share of rated power, and whether fuel burns. */
      share: number;
      burning: boolean;
      rich: number;
      throttle: number;
      airK: number;
      calibrated: number;
      cowlFlaps: number;
      carbHeat: number;
    },
    moisture: Moisture,
    dt: number,
  ): void {
    const go = (seconds: number) => (dt <= 0 ? 1 : near(dt, seconds));
    const outF = fahrenheit(now.airK);
    const share = between(now.share, 0, 1.1);
    const wind = Math.min(1, now.calibrated / 55);
    const cool = 1.25 - 0.35 * wind - 0.15 * now.cowlFlaps;
    const lean = 1.04 - 0.3 * Math.max(0, now.rich - 1);
    const head = now.burning ? outF + (150 + 330 * share) * cool * lean : outF;
    this.headF += (head - this.headF) * go(now.burning ? 45 : 45 + 200 * (1 - wind));
    const oil = now.burning ? 75 + 0.5 * outF + 130 * share * cool : outF;
    this.oilF += (oil - this.oilF) * go(now.burning ? 150 : 600);

    const { psi, fromRpm } = this.data;
    const thin = 1.15 - 0.0009 * (this.oilF - 100);
    const pressed = Math.min(psi, (now.rpm / fromRpm) * psi * 1.1) * between(thin, 0.6, 1.4);
    this.oilPsi += (pressed - this.oilPsi) * go(0.8);

    const peak = 1 - 2.4 * (now.rich - 1) ** 2;
    const glow = now.burning ? between((0.42 + 0.5 * share) * peak, 0, 1) : 0;
    this.exhaust += (glow - this.exhaust) * go(5);

    if (dt > 0) this.freeze(now, moisture, dt);
  }

  /** Fuel that turns to vapor cools the throat by some twenty degrees: ice can form on a mild day. */
  private freeze(
    now: { burning: boolean; throttle: number; airK: number; carbHeat: number },
    moisture: Moisture,
    dt: number,
  ): void {
    const throat =
      now.airK - 273.15 - (now.burning ? 23 - 9 * now.throttle : 0) + 45 * now.carbHeat;
    if (throat > 0.5) {
      this.carbIce = Math.max(0, this.carbIce - (dt * Math.min(1, throat / 10)) / 25);
      return;
    }
    const damp = between(1 - moisture.spreadK / 9, 0, 1) + Math.min(0.4, moisture.liquid);
    // Very cold air holds no water worth speaking of.
    const cold = smooth(-22, -8, throat);
    const rate = (damp * cold * (1.3 - 0.8 * now.throttle)) / 260;
    if (now.burning) this.carbIce = Math.min(1, this.carbIce + rate * dt);
  }
}
