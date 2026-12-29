import { DEG, EARTH_A, type Geo } from '../sim/math/geo.ts';
import type { GhostPoint } from './ghost.ts';
import type { Approach, Place } from './lesson.ts';
import { type Measures, type Rule, RuleRun } from './rules.ts';

const FT = 0.3048;
const KNOT = 0.514444;

/**
 * A part of the score. It looks at one number, at its end or over the whole flight, or at the share of
 * the time in which something was true, in percent. Full points at `good`, none at `bad`, evenly between.
 */
export interface ScorePart {
  name: string;
  of: { measure: string; take?: 'end' | 'most' | 'mean'; abs?: boolean } | { share: Rule };
  /** Only these moments count. */
  while?: Rule;
  good: number;
  bad: number;
  points: number;
  unit: 'ft' | 's' | 'gal' | '%' | 'points' | 'rings' | 'dots';
}

/** A ring; its direction comes from the rings before and after it. */
export interface TaskGate {
  lat: number;
  lon: number;
  heightFt: number;
  radius?: number;
}

/** An aircraft to fly beside: where it begins, and what it does, leg by leg. */
export interface Leader {
  lat: number;
  lon: number;
  heightFt: number;
  course: number;
  kt: number;
  /** Seconds, degrees of turn in them, and feet of climb. */
  legs: readonly (readonly [seconds: number, turn: number, climb: number])[];
}

export type Medal = 'bronze' | 'silver' | 'gold';
export const MEDALS: readonly Medal[] = ['bronze', 'silver', 'gold'];

export interface Challenge {
  id: string;
  name: string;
  /** One word for the list. */
  kind: string;
  minutes: number;
  text: string;
  goals: readonly string[];
  /** Where it begins on the map, and the runway of a start on the ground. */
  from: string;
  runway?: string;
  /** Runway where it ends, as `KHAF 30`; places and measures are seen from it. */
  to?: string;
  begin: 'runway' | Approach | { at: Place; course: number; kt: number; flaps?: number };
  view?: 'inside' | 'outside';
  hour: number;
  sky: string;
  own?: Readonly<Record<string, number>>;
  /** After so many seconds the weather becomes another one. */
  turns?: { after: number; sky: string; own?: Readonly<Record<string, number>>; say: string };
  /** Gallons in the tanks. */
  fuelGal?: number;
  /** Broken from the first second on. */
  fail?: string;
  gates?: readonly TaskGate[];
  sign?: Place & { name: string };
  leader?: Leader;
  /** Measures that stand on the screen. */
  read: readonly string[];
  /** It is over when this is fulfilled, or lost for a reason. */
  done: Rule;
  lost?: readonly { when: Rule; say: string }[];
  score: readonly ScorePart[];
  /** Points for bronze, silver and gold. */
  medals: readonly [number, number, number];
  /** What the day and the week may change: numbers of the weather from and to, and the hour. */
  vary: { own: Readonly<Record<string, readonly [number, number]>>; hours: readonly number[] };
}

export interface Scored {
  name: string;
  text: string;
  points: number;
  most: number;
}
export interface TaskResult {
  points: number;
  parts: Scored[];
  /** Why it does not count, or null. */
  lost: string | null;
}

export const medalOf = (c: Pick<Challenge, 'medals'>, points: number): Medal | null =>
  MEDALS[c.medals.filter((m) => points >= m).length - 1] ?? null;

const share = (v: number, good: number, bad: number) =>
  Math.max(0, Math.min(1, (bad - v) / (bad - good)));

export const clock = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
function written(v: number, unit: ScorePart['unit'], good: number): string {
  if (unit === 'rings') return `${Math.round(v)} of ${good}`;
  if (unit === 's') return clock(v);
  if (unit === '%') return `${Math.round(v)}% of the time`;
  if (unit === 'gal') return `${v.toFixed(1)} gallons`;
  if (unit === 'dots') return `${(v * 5).toFixed(1)} dots off`;
  return `${Math.round(v).toLocaleString('en-US')} ${unit}`;
}

/** Adds up one part of the score over the flight. */
class Sum {
  private readonly holds: RuleRun | null;
  private readonly counts: RuleRun | null;
  private last = NaN;
  private most = 0;
  private sum = 0;
  private time = 0;

  constructor(private readonly rule: ScorePart) {
    this.holds = 'share' in rule.of ? new RuleRun(rule.of.share) : null;
    this.counts = rule.while ? new RuleRun(rule.while) : null;
  }

  step(m: Measures, dt: number): void {
    const { of } = this.rule;
    const now = this.counts ? this.counts.step(m, dt) : true;
    if ('share' in of) {
      const on = this.holds!.step(m, dt);
      if (!now) return;
      this.sum += on ? 100 * dt : 0;
      this.time += dt;
      return;
    }
    const raw = m[of.measure];
    if (!now || raw === undefined || !Number.isFinite(raw)) return;
    const v = of.abs ? Math.abs(raw) : raw;
    this.last = v;
    this.most = Math.max(this.most, v);
    this.sum += v * dt;
    this.time += dt;
  }

  get value(): number {
    const { of } = this.rule;
    if ('share' in of) return this.time ? this.sum / this.time : 0;
    if (of.take === 'most') return this.time ? this.most : NaN;
    if (of.take === 'mean') return this.time ? this.sum / this.time : NaN;
    return this.last;
  }

  get scored(): Scored {
    const { name, good, bad, points, unit } = this.rule;
    const v = this.value;
    const ok = Number.isFinite(v);
    return {
      name,
      text: ok ? written(v, unit, good) : 'not done',
      points: ok ? Math.round(points * share(v, good, bad)) : 0,
      most: points,
    };
  }
}

export interface TaskPlaces {
  gates: readonly { at: Geo; course: number; radius: number }[];
  sign: { at: Geo; name: string } | null;
}

/** What the screen shows of a challenge. */
export interface TaskView {
  id: string;
  /** `ready`: the flight waits for the pilot. `over`: it is done or lost. */
  phase: 'ready' | 'fly' | 'over';
  time: number;
  gate: number;
  gates: number;
  missed: number;
  read: { name: string; value: number }[];
  result: TaskResult | null;
}

/** Follows a challenge through a flight. */
export class ChallengeRun {
  phase: TaskView['phase'] = 'ready';
  time = 0;
  /** Number of the next ring, and how many went by outside. */
  gate = 0;
  missed = 0;
  now: Readonly<Record<string, number>> = {};
  result: TaskResult | null = null;
  /** Lets the hands of a test pilot treat it like a lesson. */
  readonly n = 0;
  private before = NaN;
  /** Fuel at the start, gallons. */
  private full = 0;
  private readonly done: RuleRun;
  private readonly lost: RuleRun[];
  private readonly sums: Sum[];

  constructor(
    readonly data: Challenge,
    readonly places: TaskPlaces,
  ) {
    this.done = new RuleRun(data.done);
    this.lost = (data.lost ?? []).map((l) => new RuleRun(l.when));
    this.sums = data.score.map((s) => new Sum(s));
  }

  get waits(): boolean {
    return this.phase !== 'fly';
  }
  go(): void {
    if (this.phase === 'ready') this.phase = 'fly';
  }

  get rings(): TaskPlaces['gates'] {
    return this.phase === 'over' ? [] : this.places.gates.slice(this.gate);
  }

  /** A ring counts when the way leads through it. Whoever passes beside it goes on to the next one. */
  private pass(at: Geo): void {
    const g = this.places.gates[this.gate];
    if (!g) return;
    const north = (at.lat - g.at.lat) * EARTH_A;
    const east = (at.lon - g.at.lon) * EARTH_A * Math.cos(g.at.lat);
    const [sin, cos] = [Math.sin(g.course), Math.cos(g.course)];
    const along = north * cos + east * sin;
    const off = Math.hypot(east * cos - north * sin, at.height - g.at.height);
    const crossed = this.before < 0 && along >= 0;
    this.before = along;
    if (!crossed || off > 2500) return;
    if (off > g.radius * 1.12) this.missed++;
    this.gate++;
    this.before = NaN;
  }

  update(m: Measures, at: Geo, dt: number): void {
    if (this.phase === 'over') return;
    this.pass(at);
    const { time, gate, missed } = this;
    if (this.phase === 'ready') this.full = m['fuelGal'] ?? 0;
    const usedGal = this.full - (m['fuelGal'] ?? 0);
    this.now = { ...m, time, gates: gate, missed, hit: gate - missed, usedGal };
    if (this.phase === 'ready') return;
    this.time += dt;
    for (const s of this.sums) s.step(this.now, dt);
    const lost = this.lost.map((r) => r.step(this.now, dt)).indexOf(true);
    if (lost >= 0) this.lose(this.data.lost![lost]!.say);
    else if (this.done.step(this.now, dt)) this.finish(null);
  }

  lose(say: string): void {
    if (this.phase !== 'over') this.finish(say);
  }

  private finish(lost: string | null): void {
    this.phase = 'over';
    const parts = this.sums.map((s) => s.scored);
    const points = lost ? 0 : parts.reduce((n, p) => n + p.points, 0);
    this.result = { points, parts, lost };
  }

  get view(): TaskView {
    const { data, now, phase, time, gate, missed, result } = this;
    return {
      ...{ id: data.id, phase, time, gate, missed, result },
      gates: this.places.gates.length,
      read: data.read.flatMap((name) => {
        const value = now[name];
        return value === undefined ? [] : [{ name, value }];
      }),
    };
  }
}

/** The rings in the world, each across the way from the one before to the one after. */
export function gatesOf(gates: readonly TaskGate[]): TaskPlaces['gates'] {
  const way = (a: TaskGate, b: TaskGate) =>
    Math.atan2((b.lon - a.lon) * Math.cos(a.lat * DEG), b.lat - a.lat);
  return gates.map((g, k) => ({
    at: { lat: g.lat * DEG, lon: g.lon * DEG, height: g.heightFt * FT },
    course: way(gates[Math.max(0, k - 1)]!, gates[Math.min(gates.length - 1, k + 1)]!),
    radius: g.radius ?? 60,
  }));
}

/** The flight of the aircraft one flies beside, twice a second. */
export function leaderPath(l: Leader): GhostPoint[] {
  const dt = 0.5;
  const v = l.kt * KNOT;
  const out: GhostPoint[] = [];
  let [heading, bank, climb, t] = [l.course * DEG, 0, 0, 0];
  const at = { lat: l.lat * DEG, lon: l.lon * DEG, height: l.heightFt * FT };
  for (const [seconds, turn, up] of l.legs) {
    for (let s = 0; s < seconds; s += dt) {
      out.push({ t, at: { ...at }, heading, pitch: 0.03 + climb / v, bank, flaps: 0 });
      // It rolls into a turn and out of it as slowly as a careful pilot.
      const rate = s < seconds - 4 ? (turn * DEG) / Math.max(1, seconds - 4) : 0;
      const wanted = Math.atan((rate * v) / 9.81);
      bank += Math.max(-0.06, Math.min(0.06, wanted - bank));
      climb += Math.max(-0.4, Math.min(0.4, (up * FT) / seconds - climb));
      heading += ((9.81 * Math.tan(bank)) / v) * dt;
      at.lat += (v * dt * Math.cos(heading)) / EARTH_A;
      at.lon += (v * dt * Math.sin(heading)) / (EARTH_A * Math.cos(at.lat));
      at.height += climb * dt;
      t += dt;
    }
  }
  return out;
}
