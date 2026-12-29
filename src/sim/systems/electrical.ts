import type { Consumer, SystemsData } from './data.ts';

/** One battery, one alternator, and a bar that feeds everything. Nominal 14 volts. */
export class Electrical {
  volts = 14;
  /** Current into the battery, A; negative while it is drained. */
  amps = 0;
  /** What is left in the battery, 0 to 1. */
  charge = 1;
  /** The guard against too much voltage has shut the alternator off. */
  tripped = false;

  constructor(readonly data: SystemsData['electrical']) {}

  reset(): void {
    this.volts = 14;
    this.amps = 0;
    this.charge = 1;
    this.tripped = false;
  }

  /** How well electric things work, 0 to 1: they give up between 11 and 8 volts. */
  get power(): number {
    return Math.max(0, Math.min(1, (this.volts - 8) / 3));
  }

  step(
    on: { battery: boolean; alternator: boolean },
    rpm: number,
    consumers: Iterable<Consumer>,
    dt: number,
  ): void {
    const d = this.data;
    // Switching the master off and on again resets the guard.
    if (!on.alternator) this.tripped = false;
    if (!on.battery) {
      this.volts = this.amps = 0;
      return;
    }
    let load = 0;
    for (const c of consumers) load += d.loads[c];
    const [from, full] = d.alternatorRpm;
    const turning = Math.max(0, Math.min(1, (rpm - from) / (full - from)));
    const most = on.alternator && !this.tripped ? d.alternatorA * turning ** 0.6 : 0;
    // A full battery takes next to nothing.
    const spare = most - load;
    this.amps = spare > 0 ? Math.min(spare, 0.5 + (1 - this.charge) * 45) : spare;
    this.charge = Math.max(0, Math.min(1, this.charge + (this.amps * dt) / 3600 / d.batteryAh));
    const rest = (11.4 + 1.3 * this.charge) * Math.min(1, this.charge / 0.06);
    const goal = spare > 0 ? 14 : Math.max(0, rest + this.amps * 0.018);
    this.volts += (goal - this.volts) * (1 - Math.exp(-dt / 0.3));
  }
}
