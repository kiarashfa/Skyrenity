import type { Help } from '../sim/flight/help.ts';
import { DEG, EARTH_A, type Geo } from '../sim/math/geo.ts';
import { type Advice, Coach } from './coach.ts';
import type { Fault, FaultId } from './fault.ts';
import { checksOf, type Measures, meets, type Rule, RuleRun } from './rules.ts';

const FT = 0.3048;
const NM = 1852;

/** A place on the map, or one seen from the runway of the lesson, m, with its height over it, ft. */
export type Place =
  { lat: number; lon: number; heightFt: number } | { past: number; side: number; aboveFt: number };
/** A ring to fly through. `course` is the direction through it, degrees from north or from the runway. */
export type Gate = Place & { course: number; radius?: number };

/** So many meters before the threshold, on the way down, and so many to the right of the line. */
export interface Approach {
  final: number;
  side?: number;
}

export interface Step {
  /** What to do. Keys stand in brackets: `Hold [W]`. */
  say: string;
  /** The flight waits until the player has read it. */
  talk?: boolean;
  view?: 'inside' | 'outside';
  /** A control in the cockpit that lights up. */
  point?: string;
  /** What the display shows for this step whatever the player has chosen. */
  show?: readonly ('power' | 'flaps' | 'map')[];
  /** Measures that stand beside the words, green when they are right. */
  read?: readonly string[];
  /** More help when it takes longer. */
  tip?: string;
  tipAfter?: number;
  /** Said while something goes wrong, the weightiest first. */
  wrong?: readonly Advice[];
  /** While this holds and nothing is wrong, the player hears that all is right, or these words. */
  right?: { when: Rule; say?: string };
  /** What comes next does not wait for praise. */
  quick?: boolean;
  /** The step has passed. With `talk` alone, or with gates alone, nothing is needed. */
  until?: Rule;
  /** It cannot pass any more: the player flies it again, from here or from some steps before. */
  again?: readonly { when: Rule; say: string; back?: number }[];
  /**
   * The landing is looked at once the wheels are down. One of these faults, and the player hears its
   * cause and flies again, from `back` steps before.
   */
  judge?: { faults: readonly FaultId[]; back: number };
  /** Said when the step has passed. */
  praise?: string;
  /** The aircraft is put here when the step begins: on the way down, m before the runway of the lesson. */
  place?: Approach;
  /** What the co-pilot does in this step: takes the power away over the runway. */
  coPilot?: 'power';
  gates?: readonly Gate[];
  /** A sign over a place; `late` keeps it until the tip. */
  target?: Place & { name: string; late?: boolean };
  /** A compass heading, degrees; `offDeg` counts from it. */
  heading?: number;
  /** Something that breaks when the step begins. */
  fail?: string;
}

export interface Lesson {
  id: string;
  name: string;
  minutes: number;
  /** One line about it, and what has to be shown. */
  text: string;
  goals: readonly string[];
  /** Where it is on the map: a place in the air or an airport. */
  from: string;
  /** Its runway as `KHAF 30`. `begin` says how far before it, or that it begins on it. */
  runway?: string;
  begin: 'runway' | Approach | { at: Place; course: number; kt: number; flaps?: number };
  hour: number;
  /** Name of a sky, or changes to one. */
  sky: string;
  own?: Readonly<Record<string, number>>;
  help: Help;
  view?: 'inside' | 'outside';
  steps: readonly Step[];
}

/** Places of a lesson as they lie in the world, step by step. */
export interface Places {
  gates: readonly (readonly { at: Geo; course: number; radius: number }[])[];
  targets: readonly ({ at: Geo; name: string; late: boolean } | null)[];
}

/**
 * `talk`: the flight waits for the player. `fly`: the step runs. `good`: it has just passed. `missed`:
 * it has to be flown again. `passed`: the lesson is over.
 */
export type Phase = 'talk' | 'fly' | 'good' | 'missed' | 'passed';

/** What the panel of a lesson shows. */
export interface LessonView {
  id: string;
  /** Number of the step, and how many there are. */
  step: number;
  count: number;
  phase: Phase;
  say: string;
  /** Advice below it, and whether something is wrong. */
  more: string | null;
  warn: boolean;
  /** How far the step is, 0 to 1. */
  share: number;
  read: { name: string; value: number; good: boolean | null }[];
  show: readonly string[];
  /** Number of the next gate, and how many the step has. */
  gate: number;
  gates: number;
}

/** Seconds that a passed step is praised, and that takes longer in words of its own. */
const PRAISE = 1.5;
const READ = 3.6;
/** Seconds after the touch in which a landing shows how it was. */
const SETTLED = 2.2;
/** Seconds for which all has to be right before anybody says so, and before words of its own. */
const CALM = 4;
const SURE = 0.8;
const LEAVE_IT = 'That is right. Leave it as it is.';
const TIP = 14;
const GATE = 60;
const WORDS = ['Good.', 'Well done.', 'Right.', 'That is it.'];

/** Meters from one place to another: east, north and up. */
function from(a: Geo, b: Geo): { east: number; north: number; up: number } {
  return {
    east: (b.lon - a.lon) * EARTH_A * Math.cos(a.lat),
    north: (b.lat - a.lat) * EARTH_A,
    up: b.height - a.height,
  };
}

/** Follows a lesson through a flight. Everything it remembers goes back in time with the flight. */
export class LessonRun {
  n = 0;
  phase: Phase = 'fly';
  /** Seconds since the step began or, afterwards, since it passed. */
  private time = 0;
  /** Where on the recorder each step has begun. */
  private readonly began: number[] = [];
  /** Measures at the beginning of the step. */
  private readonly base: Record<string, number> = {};
  private until: RuleRun | null = null;
  private coach: Coach | null = null;
  private calm: RuleRun | null = null;
  private calmFor = 0;
  private again: RuleRun[] = [];
  private gate = 0;
  /** Way to the plane of the next gate, m; negative before it. */
  private before = NaN;
  private advice: string | null = null;
  /** What was missed, and how many steps one goes back for it. */
  private miss = { say: '', back: 0 };
  /** What to do better this time, from the last try. It outlives going back. */
  fix: string | null = null;
  /** The step has just begun: its preparations are due. */
  fresh = true;

  constructor(
    readonly data: Lesson,
    readonly places: Places,
  ) {}

  get step(): Step {
    return this.data.steps[this.n]!;
  }
  /** The flight stands still. */
  get waits(): boolean {
    return this.phase !== 'fly' && this.phase !== 'good';
  }

  /** Every measure, those since the beginning of the step (`heightFt+`), and the way to its places. */
  private seen(m: Measures, at: Geo): Record<string, number> {
    const out: Record<string, number> = { ...m };
    for (const [k, v] of Object.entries(m)) {
      if (this.fresh || !(k in this.base)) this.base[k] = v;
      out[`${k}+`] = v - this.base[k]!;
    }
    if (this.step.heading !== undefined) {
      out['offDeg'] = ((((m['headingDeg']! - this.step.heading) % 360) + 540) % 360) - 180;
    }
    const target = this.places.targets[this.n];
    if (target) {
      const d = from(at, target.at);
      out['targetNm'] = Math.hypot(d.east, d.north) / NM;
    }
    out['gates'] = this.gate;
    return out;
  }

  /** Looks whether the next gate was flown through, or past. */
  private pass(at: Geo): boolean {
    const g = this.places.gates[this.n]?.[this.gate];
    if (!g) return true;
    const d = from(g.at, at);
    const [sin, cos] = [Math.sin(g.course), Math.cos(g.course)];
    const along = d.north * cos + d.east * sin;
    const off = Math.hypot(d.east * cos - d.north * sin, d.up);
    const crossed = this.before < 0 && along >= 0;
    this.before = along;
    if (Math.hypot(along, off) < g.radius * 0.7 || (crossed && off < g.radius * 1.15)) {
      this.gate++;
      this.before = NaN;
    } else if (crossed && off < g.radius + 1500) {
      this.lose('That was past the ring. Fly this part once more.', 0);
      return false;
    }
    return this.gate >= this.places.gates[this.n]!.length;
  }

  private lose(say: string, back: number): void {
    this.phase = 'missed';
    this.miss = { say, back };
  }

  /** `t` is the second of the recorder. The flight must not be moved while it waits. */
  update(
    m: Measures,
    at: Geo,
    t: number,
    dt: number,
    fault: (among: readonly FaultId[]) => Fault | null = () => null,
  ): void {
    const { step } = this;
    if (this.phase === 'passed' || this.phase === 'missed') return;
    if (this.fresh) {
      this.began[this.n] = t;
      this.began.length = this.n + 1;
      this.time = this.gate = this.calmFor = 0;
      this.before = NaN;
      this.advice = null;
      this.until = step.until ? new RuleRun(step.until) : null;
      this.coach = step.wrong ? new Coach(step.wrong) : null;
      this.calm = step.right ? new RuleRun(step.right.when) : null;
      this.again = (step.again ?? []).map((w) => new RuleRun(w.when));
      this.phase = step.talk ? 'talk' : 'fly';
    }
    const seen = this.seen(m, at);
    this.fresh = false;
    this.now = seen;
    if (this.phase === 'talk') return;
    this.time += dt;
    if (this.phase === 'good') {
      if (this.time > (step.praise ? READ : PRAISE)) this.next();
      return;
    }
    const through = this.pass(at);
    if ((this.phase as Phase) === 'missed') return;
    // Every rule has to see every moment.
    const lost = this.again.map((r) => r.step(seen, dt)).indexOf(true);
    const met = this.until ? this.until.step(seen, dt) : true;
    this.advice = this.coach?.step(seen, dt) ?? null;
    this.calmFor = this.calm?.step(seen, dt) && !this.advice ? this.calmFor + dt : 0;
    if (step.judge) {
      // Only when the wheels are down for good does a landing show how it was.
      if (!(seen['sinceTouch']! > SETTLED && seen['down'])) {
        if (lost >= 0) this.lose(step.again![lost]!.say, step.again![lost]!.back ?? 0);
        return;
      }
      const f = fault(step.judge.faults);
      this.fix = f?.fix ?? null;
      if (f) return this.lose(f.say, step.judge.back);
    }
    if (met && through) {
      if (step.quick) return this.next();
      this.phase = 'good';
      this.time = 0;
    } else if (lost >= 0) this.lose(step.again![lost]!.say, step.again![lost]!.back ?? 0);
  }
  /** All measures as the step sees them. */
  now: Readonly<Record<string, number>> = {};

  private next(): void {
    if (this.n + 1 >= this.data.steps.length) {
      this.phase = 'passed';
      return;
    }
    this.n++;
    this.phase = 'fly';
    this.fresh = true;
  }

  /** The player has read what it says. */
  goOn(): void {
    if (this.phase !== 'talk') return;
    // A message with something to do only waits for its beginning.
    if (this.step.until || this.step.gates) this.phase = 'fly';
    else this.next();
  }

  /** Second of the recorder to go back to, for another try. */
  get backTo(): number {
    const back = this.phase === 'missed' ? this.miss.back : 0;
    return this.began[Math.max(0, this.n - back)] ?? 0;
  }

  /** The sign over a place, while it is wanted. */
  get target(): { at: Geo; name: string } | null {
    const t = this.places.targets[this.n];
    if (!t || this.phase === 'passed') return null;
    return t.late && this.phase === 'fly' && this.time < (this.step.tipAfter ?? TIP) ? null : t;
  }
  /** Rings that are still to come. */
  get rings(): Places['gates'][number] {
    return this.phase === 'passed' ? [] : (this.places.gates[this.n]?.slice(this.gate) ?? []);
  }

  get view(): LessonView {
    const { step, phase, now, data } = this;
    const checks = step.until ? checksOf(step.until) : [];
    const tip = step.tip && this.time > (step.tipAfter ?? TIP) ? step.tip : null;
    const warn = phase === 'missed' || (phase === 'fly' && this.advice !== null);
    const own = step.right?.say;
    const calm = this.calmFor > (own ? SURE : CALM) ? (own ?? LEAVE_IT) : null;
    const fix = this.fix && `This time: ${this.fix}`;
    const gates = this.places.gates[this.n]?.length ?? 0;
    return {
      ...{ id: data.id, step: this.n, count: data.steps.length, phase },
      say: phase === 'good' ? (step.praise ?? WORDS[this.n % WORDS.length]!) : step.say,
      more:
        phase === 'missed'
          ? this.miss.say
          : phase === 'fly'
            ? // Words about this very moment go before those from the last try.
              (this.advice ?? (own ? calm : null) ?? fix ?? calm ?? tip)
            : null,
      warn,
      share: phase === 'fly' ? (gates ? this.gate / gates : (this.until?.share ?? 0)) : 0,
      read: (step.read ?? []).flatMap((name) => {
        const value = now[name];
        if (value === undefined) return [];
        const of = checks.filter((c) => c.measure === name);
        return [{ name, value, good: of.length ? of.some((c) => meets(c, now)) : null }];
      }),
      ...{ show: step.show ?? [], gate: this.gate, gates },
    };
  }
}

/** Below this height the co-pilot takes the power away, ft, and how fast, share a second. */
const POWER_OFF = 17;
const BY = 0.45;

/** The power lever after `dt` seconds, when the co-pilot has it. */
export function powerOf(step: Step, m: Measures, lever: number, dt: number): number {
  if (step.coPilot !== 'power' || !(m['aglFt']! < POWER_OFF)) return lever;
  return Math.max(0, lever - BY * dt);
}

/** Puts the places of a lesson into the world. `onRunway` turns those that are seen from its runway. */
export function placesOf(
  lesson: Lesson,
  onRunway: (p: { past: number; side: number; above: number }) => Geo,
  /** Direction of that runway, rad. */
  course: number,
): Places {
  const put = (p: Place): Geo =>
    'lat' in p
      ? { lat: p.lat * DEG, lon: p.lon * DEG, height: p.heightFt * FT }
      : onRunway({ past: p.past, side: p.side, above: p.aboveFt * FT });
  return {
    gates: lesson.steps.map((s) =>
      (s.gates ?? []).map((g) => ({
        at: put(g),
        course: g.course * DEG + ('lat' in g ? 0 : course),
        radius: g.radius ?? GATE,
      })),
    ),
    targets: lesson.steps
      .map(
        (s) => s.target && { at: put(s.target), name: s.target.name, late: s.target.late === true },
      )
      .map((t) => t ?? null),
  };
}
