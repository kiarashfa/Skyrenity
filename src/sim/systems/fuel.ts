import type { SystemsData } from './data.ts';
import type { Failures } from './failures.ts';
import type { PanelState } from './panel.ts';

const between = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Fuel that a leak in the left wing lets out, kg/s. */
const LEAK = 0.03;

/** Two wing tanks, a selector, a shutoff valve, two pumps, and lines that hold some seconds of fuel. */
export class Fuel {
  leftKg = 0;
  rightKg = 0;
  linesKg = 0;
  psi = 0;

  constructor(
    readonly data: SystemsData['fuel'],
    private readonly failures: Failures,
  ) {}

  fill(leftKg: number, rightKg: number): void {
    this.leftKg = leftKg;
    this.rightKg = rightKg;
    this.linesKg = this.data.linesKg;
    this.psi = this.data.pumpPsi;
  }

  /** Share of each tank that is full, as its float shows it: the fuel runs to one side in a slip. */
  shown(side: 'left' | 'right', slip: number): number {
    const share = (side === 'left' ? this.leftKg : this.rightKg) / this.data.tankKg;
    const lean = (side === 'left' ? 1 : -1) * slip * 0.9;
    return between(share + lean * Math.min(1, share * 4), 0, 1);
  }

  /** `burnedKg` is what the engine took since the last step. */
  step(
    panel: Pick<PanelState, 'selector' | 'fuelOpen' | 'fuelPump'>,
    burnedKg: number,
    now: { rpm: number; power: number; slip: number; pitch: number; flaps: number },
    dt: number,
  ): void {
    const { tankKg, unusableKg, linesKg, pumpPsi } = this.data;
    if (this.failures.has('fuelLeak')) this.leftKg = Math.max(0, this.leftKg - LEAK * dt);
    // In a steep descent with flaps down, little fuel runs away from the outlet of its tank.
    const away = now.pitch < -0.1 && now.flaps > 0.18;
    const least = away ? Math.max(unusableKg, tankKg / 16) : unusableKg;
    const left = panel.selector === 'right' ? 0 : Math.max(0, this.leftKg - least);
    const right = panel.selector === 'left' ? 0 : Math.max(0, this.rightKg - least);
    const driven = now.rpm > 350 && !this.failures.has('fuelPump');
    const pumps = driven || (panel.fuelPump && now.power > 0.6);
    const wanted = Math.min(linesKg - this.linesKg + burnedKg, 0.05 * dt + burnedKg);
    let flow = 0;
    if (panel.fuelOpen && pumps && left + right > 0) {
      flow = Math.min(wanted, left + right);
      // With both tanks open the higher wing gives more.
      let share = between(0.5 - now.slip * 1.2, 0.1, 0.9);
      if (left <= 0) share = 0;
      else if (right <= 0) share = 1;
      const fromLeft = between(flow * share, Math.max(0, flow - right), left);
      this.leftKg -= fromLeft;
      this.rightKg -= flow - fromLeft;
    }
    this.linesKg = between(this.linesKg + flow - burnedKg, 0, linesKg);
    const goal = pumps && this.linesKg > linesKg * 0.05 && left + right > 0 ? pumpPsi : 0;
    this.psi += ((panel.fuelOpen ? goal : 0) - this.psi) * (1 - Math.exp(-dt / 0.8));
  }

  get reachesEngine(): boolean {
    return this.linesKg > 1e-4;
  }
}
