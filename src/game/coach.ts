import { checksOf, type Measures, type Rule, RuleRun } from './rules.ts';

/** Something that can go wrong, and what helps. */
export interface Advice {
  when: Rule;
  say: string;
  /** Said at once, and also to somebody who is already putting it right. */
  urgent?: boolean;
}

/** It has to go wrong for this long before anybody speaks, and longer when it was just said, s. */
const WAIT = 0.5;
const REST = 2;
/** Words stay at least this long, and go when all was well for a moment. */
const STAYS = 2.5;
const CLEAR = 0.8;
/** Somebody who will have put it right within this time is left alone. */
const SOON = 4;

/** How one piece of advice has been doing. */
class Case {
  private readonly run: RuleRun;
  /** Seconds for which it has been wrong, and since it was last said. */
  private wrong = 0;
  private quiet = 99;
  private last = NaN;
  private pace = 0;
  on = false;
  mending = false;

  constructor(private readonly rule: Advice) {
    this.run = new RuleRun(rule.when);
  }

  step(m: Measures, dt: number, said: boolean): void {
    this.on = this.run.step(m, dt);
    this.wrong = this.on ? this.wrong + dt : 0;
    this.quiet = said ? 0 : this.quiet + dt;
    // Whether it gets better shows in its first number: the distance from the limit, and how fast
    // that shrinks.
    const [c] = checksOf(this.rule.when);
    const v = c && m[c.measure];
    if (!c || v === undefined || typeof c.value !== 'number') return;
    if (!Number.isNaN(this.last) && dt > 0) {
      this.pace += ((v - this.last) / dt - this.pace) * Math.min(1, dt * 2.5);
    }
    this.last = v;
    const over = c.is === '>' ? v - c.value : c.value - v;
    const back = c.is === '>' ? -this.pace : this.pace;
    this.mending = this.on && back > 0 && over / back < SOON;
  }

  /** It is worth a word now. */
  get due(): boolean {
    if (!this.on) return false;
    if (this.rule.urgent) return true;
    return !this.mending && this.wrong >= (this.quiet < REST * 2 ? REST : WAIT);
  }
}

/**
 * Picks the one thing to say. The list is in the order of weight. Words do not jump: one piece of
 * advice stays until it is read, a lighter one waits, and only a heavier one cuts in.
 */
export class Coach {
  private readonly cases: Case[];
  private active = -1;
  private shown = 0;
  private clear = 0;

  constructor(private readonly rules: readonly Advice[]) {
    this.cases = rules.map((r) => new Case(r));
  }

  /** Looks at a moment that lasts `dt` seconds. Returns what is said now, or null. */
  step(m: Measures, dt: number): string | null {
    this.cases.forEach((c, k) => c.step(m, dt, k === this.active));
    const next = this.cases.findIndex((c) => c.due);
    if (this.active >= 0) {
      const c = this.cases[this.active]!;
      this.shown += dt;
      this.clear = c.on && !c.mending ? 0 : this.clear + dt;
      const heavier = next >= 0 && next < this.active;
      if (heavier && (this.rules[next]!.urgent || this.shown > STAYS / 2)) this.say(next);
      else if (this.shown >= STAYS && this.clear >= CLEAR) this.say(next);
    } else if (next >= 0) this.say(next);
    return this.active < 0 ? null : this.rules[this.active]!.say;
  }

  private say(k: number): void {
    if (k === this.active) return;
    this.active = k;
    this.shown = this.clear = 0;
  }
}
