/** What a rule can look at: numbers with names, such as `heightFt` or `bankDeg`. */
export type Measures = Readonly<Record<string, number>>;

/** One comparison; with `holdSeconds` it has to stay true for that long. */
export interface Check {
  measure: string;
  is: '>' | '<' | 'between';
  value: number | readonly [number, number];
  holdSeconds?: number;
}

/**
 * Rules are data. `all` and `any` look at the same moment. `each` remembers what has been fulfilled
 * once, in any order; `inOrder` passes one after the other.
 */
export type Rule =
  | Check
  | { all: readonly Rule[] }
  | { any: readonly Rule[] }
  | { each: readonly Rule[] }
  | { inOrder: readonly Rule[] };

/** The rules that a rule is made of. */
export const partsOf = (rule: Rule): readonly Rule[] =>
  'all' in rule
    ? rule.all
    : 'any' in rule
      ? rule.any
      : 'each' in rule
        ? rule.each
        : 'inOrder' in rule
          ? rule.inOrder
          : [];
/** All comparisons in it. */
export const checksOf = (rule: Rule): Check[] =>
  'measure' in rule ? [rule] : partsOf(rule).flatMap(checksOf);

export function meets(c: Check, m: Measures): boolean {
  const v = m[c.measure];
  // A measure that does not exist now, such as the way to a runway, meets nothing.
  if (v === undefined || !Number.isFinite(v)) return false;
  if (typeof c.value !== 'number') return v >= c.value[0] && v <= c.value[1];
  return c.is === '>' ? v > c.value : v < c.value;
}

/** Follows one rule through a flight. */
export class RuleRun {
  private held = 0;
  private met = false;
  private passed = 0;
  /** For `each`: this part was fulfilled once. */
  private done = false;
  private readonly parts: RuleRun[];

  constructor(private readonly rule: Rule) {
    this.parts = partsOf(rule).map((r) => new RuleRun(r));
  }

  /** Looks at a moment that lasts `dt` seconds. Reports whether the rule is fulfilled now. */
  step(m: Measures, dt: number): boolean {
    const { rule, parts } = this;
    if ('all' in rule) {
      // Every part has to see every moment, or its seconds would not count.
      return parts.map((p) => p.step(m, dt)).every(Boolean);
    }
    if ('any' in rule) return parts.map((p) => p.step(m, dt)).some(Boolean);
    if ('each' in rule) {
      for (const p of parts) if (!p.done) p.done = p.step(m, dt);
      return parts.every((p) => p.done);
    }
    if ('inOrder' in rule) {
      const next = parts[this.passed];
      if (next?.step(m, dt)) this.passed++;
      return this.passed === parts.length;
    }
    this.met = meets(rule, m);
    this.held = this.met ? this.held + dt : 0;
    return this.met && this.held + 1e-9 >= (rule.holdSeconds ?? 0);
  }

  /** How far it is, 0 to 1: passed parts of an order, or seconds of holding. */
  get share(): number {
    const { rule, parts } = this;
    if ('inOrder' in rule) {
      const now = parts[this.passed]?.share ?? 0;
      return Math.min(1, (this.passed + now) / Math.max(1, parts.length));
    }
    if (parts.length) {
      const all = parts.map((p) => (p.done ? 1 : p.share));
      return 'any' in rule ? Math.max(...all) : all.reduce((a, b) => a + b, 0) / all.length;
    }
    const long = 'holdSeconds' in rule ? (rule.holdSeconds ?? 0) : 0;
    return long ? Math.min(1, this.held / long) : +this.met;
  }
}

/** Share of the moments in which a rule without memory is fulfilled. */
export function shareOf(rule: Rule, moments: readonly Measures[]): number {
  if (!moments.length) return 0;
  const good = moments.filter((m) => new RuleRun(rule).step(m, 0)).length;
  return good / moments.length;
}
