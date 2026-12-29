import type { Landing } from './landing.ts';

/**
 * One flight as it is kept. A flight is only ever added; while it goes on, its line is written anew
 * under the same id. Everything here is measured. Totals, points, medals and licenses are worked out
 * from the list each time, so that rules may change and two copies can always be joined.
 */
export interface Flight {
  /** Never changes and never comes twice. */
  id: string;
  version: 1;
  /** When it began and when this line was written, by the clock of the computer, ms. */
  began: number;
  written: number;
  aircraft: string;
  /** Ident of an airport or name of a place in the air, and the runway of the start. */
  from: string;
  runway: string | null;
  /** It began in the air, for example on an approach. */
  air: boolean;
  /** Where it was meant to go. */
  to: string | null;
  /** Clock in the simulator at the start, ms, and the kind of sky. */
  hour: number;
  sky: string;
  help: string;
  /** Seconds in all and in the air, seconds of night in the air; meters; m/s; kg. */
  seconds: number;
  aloft: number;
  night: number;
  meters: number;
  highest: number;
  fastest: number;
  fuel: number;
  landings: Landing[];
  /** How often the pilot went back in time; missing in the first flights that were kept. */
  rewinds?: number;
  end: 'open' | 'landed' | 'left' | 'crashed';
  /** The lesson that was passed on this flight. */
  lesson?: string;
}

/** What stays of a flight that was removed, so that another copy does not bring it back. */
export interface Removed {
  id: string;
  removed: number;
}

export type Entry = Flight | Removed;

export const isRemoved = (e: Entry): e is Removed => 'removed' in e;

export function newId(random: (n: number) => Uint8Array): string {
  return [...random(9)].map((b) => b.toString(36).padStart(2, '0')).join('');
}

const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Reads one entry from a file or from storage; null when it is none. Later versions are changed here. */
export function readEntry(raw: unknown): Entry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Partial<Flight & Removed>;
  if (typeof e.id !== 'string' || !e.id) return null;
  if (number(e.removed)) return { id: e.id, removed: e.removed };
  if (e.version !== 1 || typeof e.from !== 'string' || !Array.isArray(e.landings)) return null;
  const numbers = [e.began, e.written, e.seconds, e.aloft, e.meters, e.highest, e.fastest];
  return numbers.every(number) ? (e as Flight) : null;
}

/**
 * Joins any number of copies. A removed flight stays removed; of two lines for one flight the one
 * written later counts. The order of the copies does not matter.
 */
export function join(...copies: (readonly Entry[])[]): Entry[] {
  const all = new Map<string, Entry>();
  for (const e of copies.flat()) {
    const old = all.get(e.id);
    if (!old) all.set(e.id, e);
    else if (isRemoved(old)) {
      if (isRemoved(e) && e.removed > old.removed) all.set(e.id, e);
    } else if (isRemoved(e) || later(e, old)) all.set(e.id, e);
  }
  return [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

const later = (a: Flight, b: Flight): boolean =>
  a.written !== b.written ? a.written > b.written : a.seconds > b.seconds;

/** Names of all lessons that were passed on some flight. */
export const lessonsOf = (flights: readonly Flight[]): Set<string> =>
  new Set(flights.flatMap((f) => f.lesson ?? []));

/** The flights that are there, the latest first. */
export const flightsOf = (entries: readonly Entry[]): Flight[] =>
  entries.filter((e): e is Flight => !isRemoved(e)).sort((a, b) => b.began - a.began);
