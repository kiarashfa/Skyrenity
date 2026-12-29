import { type Flight, lessonsOf } from './logbook.ts';
import type { HelpLevel } from '../sim/flight/help.ts';
import { type Landing, type LandingRules, scoreLanding } from './landing.ts';

/** A landing on a runway, with what counts for a license. */
export interface Touch {
  landing: Landing;
  flight: Flight;
  points: number;
  level: HelpLevel;
}

/** All that a pilot has done, ready to be asked. It is worked out from the flights each time. */
export interface Book {
  flights: readonly Flight[];
  touches: readonly Touch[];
  lessons: ReadonlySet<string>;
}

/** One thing that a license asks for: a number that has to be reached. */
export interface Skill {
  name: string;
  need: number;
  /** What the number counts, when it is not a count: "62 of 75 points". */
  unit?: string;
  reached: (b: Book) => number;
  /** Where one can show it: a lesson or a challenge by its name, or the map. */
  go: { lesson: string } | { challenge: string } | 'map';
}

export interface License {
  id: string;
  name: string;
  /** What its holder can do. */
  text: string;
  /** A rating stands beside the licenses and has no place in their order. */
  rating?: boolean;
  skills: readonly Skill[];
}

/** How far a pilot is with one skill. */
export interface Progress {
  skill: Skill;
  reached: number;
  done: boolean;
}

const NAMES: Record<string, HelpLevel> = { Relaxed: 'relaxed', Assisted: 'assisted', Real: 'real' };
/** With whose help it was flown. The first landings that were kept only knew the name; a mix counts as much help. */
const levelIn = (l: Landing): HelpLevel => l.level ?? NAMES[l.help] ?? 'relaxed';

export function bookOf(flights: readonly Flight[], rules: LandingRules): Book {
  const touches = flights.flatMap((flight) =>
    flight.landings.flatMap((landing): Touch[] => {
      const score = scoreLanding(landing, rules);
      return score ? [{ landing, flight, points: score.total, level: levelIn(landing) }] : [];
    }),
  );
  return { flights, touches, lessons: lessonsOf(flights) };
}

export const progressOf = (l: License, b: Book): Progress[] =>
  l.skills.map((skill) => {
    const reached = skill.reached(b);
    return { skill, reached, done: reached >= skill.need };
  });

export const holds = (l: License, b: Book): boolean =>
  l.skills.every((s) => s.reached(b) >= s.need);

/**
 * When a license was earned, ms: the end of the first flight after which nothing was missing. Null while
 * something is. One more flight never takes anything away, so the middle can be looked at first.
 */
export function earnedAt(
  l: License,
  flights: readonly Flight[],
  rules: LandingRules,
): number | null {
  const all = flights.toSorted((a, b) => a.written - b.written);
  const enough = (n: number) => holds(l, bookOf(all.slice(0, n), rules));
  if (!enough(all.length)) return null;
  let [least, most] = [0, all.length];
  while (least < most) {
    const middle = (least + most) >> 1;
    if (enough(middle)) most = middle;
    else least = middle + 1;
  }
  return all[least - 1]?.written ?? null;
}
