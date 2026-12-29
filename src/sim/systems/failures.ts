/** Everything that can break. Each one shows itself to the pilot, and each one can be repaired. */
export const FAILURES = [
  'engine',
  'magnetoLeft',
  'magnetoRight',
  'oilLeak',
  'oilGauge',
  'fuelPump',
  'fuelLeak',
  'alternator',
  'voltage',
  'regulator',
  'flapShort',
  'gaugesShort',
  'turnShort',
  'pitotShort',
  'pilotShort',
  'radio1Short',
  'radio2Short',
  'vacuum',
  'pitot',
  'static',
  'gps',
  'tire',
] as const;
export type FailureName = (typeof FAILURES)[number];

/** An engine that is run too hot wears these out sooner. */
const WORN_BY_HEAT: readonly FailureName[] = ['engine', 'oilLeak', 'magnetoLeft', 'magnetoRight'];
/** Chance adds no more than this many at a time. */
const MOST = 2;

/**
 * What is broken now. Without a failure nothing in the aircraft behaves differently. Every system
 * asks here in one place.
 */
export class Failures {
  /** Seconds since each one began. */
  private readonly now = new Map<FailureName, number>();
  /** Those that came by chance: the pilot may not know of them. */
  readonly byChance = new Set<FailureName>();
  /** Mean time between two failures that come by chance, s; null for never. */
  every: number | null = null;
  random: () => number = Math.random;

  /** How likely each one is against the others. */
  constructor(private readonly likely: Readonly<Record<FailureName, number>>) {}

  has(name: FailureName): boolean {
    return this.now.has(name);
  }

  /** Seconds since it began, 0 without it. */
  age(name: FailureName): number {
    return this.now.get(name) ?? 0;
  }

  get count(): number {
    return this.now.size;
  }

  get active(): FailureName[] {
    return [...this.now.keys()];
  }

  set(name: FailureName, on: boolean): void {
    if (!on) {
      this.now.delete(name);
      this.byChance.delete(name);
    } else if (!this.now.has(name)) this.now.set(name, 0);
  }

  repair(): void {
    this.now.clear();
    this.byChance.clear();
  }

  /** `strain` is 1 for an engine that is treated well, and more for one that is too hot. */
  step(strain: number, dt: number): void {
    for (const [name, age] of this.now) this.now.set(name, age + dt);
    if (this.every === null || this.byChance.size >= MOST) return;
    const weight = (n: FailureName) => this.likely[n] * (WORN_BY_HEAT.includes(n) ? strain : 1);
    let all = 0;
    let left = 0;
    for (const n of FAILURES) {
      all += this.likely[n];
      if (!this.now.has(n)) left += weight(n);
    }
    if (this.random() >= (dt / this.every) * (left / all)) return;
    let at = this.random() * left;
    for (const n of FAILURES) {
      if (this.now.has(n)) continue;
      at -= weight(n);
      if (at > 0) continue;
      this.set(n, true);
      this.byChance.add(n);
      return;
    }
  }
}
