import { type Circuit, CIRCUITS, type Consumer, type SystemsData } from './data.ts';
import type { FailureName, Failures } from './failures.ts';

/** Current of a short circuit, A. */
const SHORT = 70;
/** Seconds that the voltage climbs before the guard shuts the alternator off. */
const CLIMBS = 2.5;
const SHORTS: Partial<Record<Circuit, FailureName>> = {
  flaps: 'flapShort',
  instruments: 'gaugesShort',
  turn: 'turnShort',
  pitotHeat: 'pitotShort',
  autopilot: 'pilotShort',
  radio1: 'radio1Short',
  radio2: 'radio2Short',
};

/**
 * One battery, one alternator, and a bar that feeds every circuit through its own breaker. Nominal
 * 14 volts.
 */
export class Electrical {
  volts = 14;
  /** Current into the battery, A; negative while it is drained. */
  amps = 0;
  /** What is left in the battery, 0 to 1. */
  charge = 1;
  /** The guard against too much voltage has shut the alternator off. */
  tripped = false;
  /** Which breakers are pushed in. */
  readonly breakers = Object.fromEntries(CIRCUITS.map((c) => [c, true])) as Record<
    Circuit,
    boolean
  >;
  /** How warm each breaker is; at 1 it pops out. */
  private readonly warmth = new Map<Circuit, number>();
  private climbed = 0;

  constructor(
    readonly data: SystemsData['electrical'],
    private readonly failures: Failures,
  ) {}

  reset(): void {
    this.volts = 14;
    this.amps = this.climbed = 0;
    this.charge = 1;
    this.tripped = false;
    this.pushAll();
  }

  pushAll(): void {
    for (const c of CIRCUITS) this.breakers[c] = true;
    this.warmth.clear();
  }

  /** How well electric things work, 0 to 1: they give up between 11 and 8 volts. */
  get power(): number {
    return Math.max(0, Math.min(1, (this.volts - 8) / 3));
  }

  private shorted(c: Circuit): boolean {
    const name = SHORTS[c];
    return name !== undefined && this.failures.has(name);
  }

  /** The same for what hangs on one breaker. */
  at(c: Circuit): number {
    return this.breakers[c] && !this.shorted(c) ? this.power : 0;
  }

  /** The red lamp: the battery feeds everything alone. */
  warns(on: { battery: boolean; alternator: boolean }): number {
    return on.battery && (!on.alternator || this.tripped) ? this.at('field') : 0;
  }

  step(
    on: { battery: boolean; alternator: boolean },
    rpm: number,
    consumers: Iterable<Consumer>,
    dt: number,
  ): void {
    const { data: d, failures, breakers } = this;
    if (this.tripped && !(on.alternator && on.battery)) {
      // Switching the master off and on again resets the guard. That is enough for a passing fault.
      this.tripped = false;
      this.climbed = 0;
      failures.set('voltage', false);
    }
    if (!on.battery) {
      this.volts = this.amps = 0;
      return;
    }
    const load = this.share(consumers, dt);
    const [from, full] = d.alternatorRpm;
    const turning = Math.max(0, Math.min(1, (rpm - from) / (full - from)));
    const whole = breakers.alternator && breakers.field && !failures.has('alternator');
    const most = on.alternator && whole && !this.tripped ? d.alternatorA * turning ** 0.6 : 0;
    // A full battery takes next to nothing.
    const spare = most - load;
    const wild = spare > 0 && (failures.has('voltage') || failures.has('regulator'));
    this.climbed = wild ? this.climbed + dt : 0;
    if (this.climbed > CLIMBS) this.tripped = true;
    const takes = 0.5 + (1 - this.charge) * 45 + this.climbed * 12;
    this.amps = spare > 0 ? Math.min(spare, takes) : spare;
    this.charge = Math.max(0, Math.min(1, this.charge + (this.amps * dt) / 3600 / d.batteryAh));
    const rest = (11.4 + 1.3 * this.charge) * Math.min(1, this.charge / 0.06);
    const goal = spare > 0 ? 14 + this.climbed : Math.max(0, rest + this.amps * 0.018);
    this.volts += (goal - this.volts) * (1 - Math.exp(-dt / 0.3));
  }

  /** Current of everything that is on. A breaker with too much of it gets warm and pops out. */
  private share(consumers: Iterable<Consumer>, dt: number): number {
    const { loads, circuits } = this.data;
    const flow = new Map<Circuit, number>();
    let sum = 0;
    for (const c of consumers) {
      const { circuit, amps } = loads[c];
      if (circuit === null) sum += amps;
      else if (this.breakers[circuit]) {
        flow.set(circuit, (flow.get(circuit) ?? 0) + (this.shorted(circuit) ? SHORT : amps));
      }
    }
    for (const [c, amps] of flow) {
      sum += amps;
      const over = (amps / circuits[c]) ** 2 - 1;
      const warm = Math.max(0, (this.warmth.get(c) ?? 0) + (over > 0 ? over / 12 : -0.3) * dt);
      this.warmth.set(c, warm);
      if (warm < 1) continue;
      this.breakers[c] = false;
      this.warmth.set(c, 0);
    }
    return sum;
  }
}
