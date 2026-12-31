import type { Craft } from './craft.ts';
import type { Field, Flight } from './field.ts';
import type { End } from './ways.ts';

/** How an airport is used with one wind. Names of runway ends. */
export interface Flow {
  land: readonly string[];
  leave: readonly string[];
  /** For wide aircraft and for small ones, where they differ. */
  heavy?: { land?: readonly string[]; leave?: readonly string[] };
  small?: { land?: readonly string[]; leave?: readonly string[] };
}

/** What moves at an airport. Not taken from any real timetable. */
export interface FieldFacts {
  /** The best one first; the wind decides. Without any, all ends are used as the wind says. */
  flows?: readonly Flow[];
  /** Airliners and small aircraft that begin or end a flight in an hour of the day. */
  large: number;
  small: number;
  /** Ends whose circuits turn to the right. */
  right?: readonly string[];
  /** Courses to and from which airliners fly, degrees. */
  courses?: readonly number[];
}

export interface Wind {
  /** Where it comes from, degrees, and its speed, m/s. */
  from: number;
  speed: number;
}

/** Share of the usual traffic for each hour of the local day. */
const DAY = [
  ...[0.18, 0.08, 0.04, 0.04, 0.08, 0.3, 0.8, 1, 1, 1, 1, 1],
  ...[1, 1, 0.95, 0.95, 1, 1, 0.95, 0.9, 0.85, 0.8, 0.6, 0.35],
];
/** Planned this long ahead, s: an approach takes five minutes. */
export const AHEAD = 420;
const TRIES = 6;
/** Arrivals are planned this much earlier than departures, which fill the gaps, s. */
const FIRST = 420;

const headwind = (e: End, w: Wind) => w.speed * Math.cos(((w.from - e.course) * Math.PI) / 180);

/** The flow for a wind: the first one without much wind from behind, else the one with the least. */
export function flowFor(ends: readonly End[], facts: FieldFacts, wind: Wind): Flow {
  const worst = (f: Flow) =>
    Math.min(
      ...[...f.land, ...f.leave].map((n) =>
        headwind(
          ends.find((e) => e.name === n)!,
          wind,
        ),
      ),
    );
  const own = facts.flows?.length ? facts.flows : null;
  const all: Flow[] = own ? [...own] : [];
  if (!own) {
    // Both directions of the longest runway with all that lie beside it.
    const main = ends.reduce((a, b) => (b.length > a.length ? b : a));
    for (const sign of [1, -1]) {
      const names = ends
        .filter((e) => (e.way[0] * main.way[0] + e.way[1] * main.way[1]) * sign > 0.98)
        .map((e) => e.name);
      all.push({ land: names, leave: names });
    }
  }
  return all.find((f) => worst(f) > -2.6) ?? all.reduce((a, b) => (worst(b) > worst(a) ? b : a));
}

/** An aircraft that may arrive: its type and airline. */
export interface Visitor {
  craft: Craft;
  kind: number;
  carrier: number;
}

/** Fills the time of one airport with flights. */
export class Schedule {
  readonly flights: Flight[] = [];
  readonly stats = { asked: 0, planned: 0 };
  private clock: number;
  private seed: number;
  private flow: Flow;

  constructor(
    readonly field: Field,
    private readonly facts: FieldFacts,
    /** Aircraft for a class of place by a number from 0 to 1. */
    private readonly visitor: (place: number, chance: number) => Visitor | null,
    wind: Wind,
    /** Seconds of the local day at time 0. */
    private readonly day: number,
    begin: number,
    /** Stands from which a tug can push somebody: most leave from there. */
    private readonly tugs: ReadonlySet<number> | null = null,
  ) {
    this.clock = begin;
    this.seed = [...field.ways.ident].reduce((s, c) => (s * 31 + c.charCodeAt(0)) | 0, 7) >>> 0;
    this.flow = flowFor(field.ways.ends, facts, wind);
  }

  blow(wind: Wind): void {
    this.flow = flowFor(this.field.ways.ends, this.facts, wind);
  }

  private chance(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 2 ** 32;
  }
  private pick<T>(list: readonly T[]): T | undefined {
    return list[Math.floor(this.chance() * list.length)];
  }
  /** One of some stands, more often one with a tug. */
  private stand(list: readonly number[], often: number): number | undefined {
    const { tugs } = this;
    if (!tugs) return this.pick(list);
    const those = list.filter((k) => tugs.has(k));
    return this.pick(those.length && this.chance() < often ? those : list);
  }
  private end(use: 'land' | 'leave', c: Craft): End | undefined {
    const more = c.place === 4 ? this.flow.heavy : c.place < 2 ? this.flow.small : undefined;
    const names = more?.[use] ?? this.flow[use];
    const fits = this.field.ways.ends.filter((e) => names.includes(e.name) && e.length >= c.runway);
    return this.pick(fits);
  }

  /** Plans one more movement if it is time for it. Returns whether there may be more to do. */
  step(now: number): boolean {
    if (this.clock > now + AHEAD) return false;
    const hour = Math.floor(((((this.day + this.clock) % 86400) + 86400) % 86400) / 3600);
    const share = DAY[hour]!;
    const total = (this.facts.large + this.facts.small) * share;
    if (total < 0.05) {
      this.clock += 600;
      return true;
    }
    this.clock += (3600 / total) * (0.55 + 0.9 * this.chance());
    this.stats.asked++;
    const large = this.chance() < this.facts.large / (this.facts.large + this.facts.small);
    const f = large ? this.airliner(this.clock) : this.small(this.clock);
    if (f) {
      this.stats.planned++;
      this.flights.push(f);
    }
    return true;
  }

  private airliner(time: number): Flight | null {
    const { field, facts } = this;
    const { stands } = field.ways;
    const course = () =>
      this.pick(facts.courses ?? [0, 90, 180, 270])! + 20 * (this.chance() - 0.5);
    const big = stands.flatMap((s, k) => (s.place > 2 ? [k] : []));
    const taken = big.filter((k) => field.guest(k, time));
    // Keeps about two thirds of the stands taken.
    const out = this.chance() < 0.5 + (taken.length / big.length - 0.62) * 1.6;
    for (let n = 0; n < TRIES; n++) {
      if (out) {
        const k = this.stand(taken, 0.95);
        const g = k === undefined ? undefined : field.guest(k, time);
        // Nobody leaves right after coming.
        if (!g || g.from > time - 1500) continue;
        const end = this.end('leave', g.craft);
        const f = end && field.depart(k!, end, course(), Math.ceil(time) + 15 * n);
        if (f) return f;
      } else {
        const free = big.filter((s) => !field.guest(s, time + FIRST - 400));
        const k = this.stand(free, 0.75);
        if (k === undefined) return null;
        const v = this.visitor(stands[k]!.place, this.chance());
        const end = v && this.end('land', v.craft);
        const f =
          end &&
          field.arrive(
            k,
            v.craft,
            v.kind,
            v.carrier,
            end,
            course(),
            Math.ceil(time) + FIRST + 25 * n,
          );
        if (f) return f;
      }
    }
    return null;
  }

  private small(time: number): Flight | null {
    const { field, facts } = this;
    const { stands } = field.ways;
    const all = stands.flatMap((s, k) => (s.place < 3 ? [k] : []));
    const what = this.chance();
    for (let n = 0; n < TRIES; n++) {
      const t = Math.ceil(time) + (what < 0.36 ? FIRST / 2 : 0) + 20 * n;
      const course = this.chance() * 360;
      const k = this.pick(all);
      if (k === undefined) return null;
      const g = field.guest(k, t - 400);
      if (what < 0.36 && !g) {
        const v = this.visitor(stands[k]!.place, this.chance());
        const end = v && this.end('land', v.craft);
        const f = end && field.arrive(k, v.craft, v.kind, v.carrier, end, course, t);
        if (f) return f;
      } else if (what >= 0.36 && g && g.from <= t - 900) {
        const end = this.end('leave', g.craft);
        if (!end) continue;
        const round =
          what > 0.7 && g.craft.place === 0
            ? { left: !facts.right?.includes(end.name), end }
            : undefined;
        const f = field.depart(k, end, course, t, round);
        if (f) return f;
      }
    }
    return null;
  }
}
