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
  /** It began on the way down to that runway, so many meters before it. */
  final?: number;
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
  /** The challenge that was flown, and how it went; null points while it goes on or when it was given up. */
  challenge?: {
    id: string;
    /** Day or week it belongs to; missing for one that is always open. */
    key?: string;
    /** The one try of the day. */
    counts?: boolean;
    level: string;
    points: number | null;
    /** The way it was flown, to fly against: only for a new best. */
    run?: string;
  };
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

/** Numbers that every landing has; without one of them it cannot be judged. */
const MEASURED = [
  ...['t', 'length', 'width', 'sink', 'load', 'past', 'side', 'crab', 'drift', 'pitch'],
  ...['edgeKt', 'touchKt', 'aimKt', 'flaps', 'headwindKt', 'crosswindKt', 'bounces', 'bounce'],
  'wander',
];
function isLanding(v: unknown): v is Landing {
  if (typeof v !== 'object' || v === null) return false;
  const l = v as Record<string, unknown>;
  const { steady: s } = l as { steady?: Record<string, unknown> };
  return (
    MEASURED.every((k) => number(l[k])) &&
    [l['airport'], l['runway']].every((n) => n === null || typeof n === 'string') &&
    !!s &&
    [s['speed'], s['path'], s['setup']].every(number)
  );
}

/** Reads one entry from a file or from storage; null when it is none. Later versions are changed here. */
export function readEntry(raw: unknown): Entry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Partial<Flight & Removed>;
  if (typeof e.id !== 'string' || !e.id) return null;
  if (number(e.removed)) return { id: e.id, removed: e.removed };
  if (e.version !== 1 || typeof e.from !== 'string' || !Array.isArray(e.landings)) return null;
  const numbers = [e.began, e.written, e.seconds, e.aloft, e.meters, e.highest, e.fastest];
  if (!numbers.every(number)) return null;
  // A flight does not go because one landing in it is damaged.
  const landings = e.landings.filter(isLanding);
  return { ...(e as Flight), landings };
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

function later(a: Flight, b: Flight): boolean {
  if (a.written !== b.written) return a.written > b.written;
  if (a.seconds !== b.seconds) return a.seconds > b.seconds;
  // A copy that is kept small leaves out the way of a challenge; the full line goes first.
  return !!a.challenge?.run && !b.challenge?.run;
}

/** Names of all lessons that were passed on some flight. */
export const lessonsOf = (flights: readonly Flight[]): Set<string> =>
  new Set(flights.flatMap((f) => f.lesson ?? []));

/** Last landings of flights that practiced the same approach with the same help, the oldest first. */
export const triesOf = (
  flights: readonly Flight[],
  p: Pick<Flight, 'from' | 'runway' | 'final' | 'help'>,
): Landing[] =>
  flights
    .filter((f) => f.from === p.from && f.runway === p.runway && f.help === p.help)
    .filter((f) => !!p.final && !!f.final && Math.abs(f.final - p.final) < 50)
    .toSorted((a, b) => a.began - b.began)
    .flatMap((f) => f.landings.at(-1) ?? []);

/** Which results belong together: one challenge, of one day or week or always, with one level of help. */
export interface Board {
  id: string;
  level: string;
  key?: string | null;
}
type Try = NonNullable<Flight['challenge']>;
const triesOn = (flights: readonly Flight[], b: Board): Try[] =>
  flights.flatMap(({ challenge: c }) =>
    c && c.id === b.id && c.level === b.level && (c.key ?? null) === (b.key ?? null) ? c : [],
  );

/** The best result, with its way when that was kept. */
export function bestOf(flights: readonly Flight[], b: Board): Try | null {
  let best: Try | null = null;
  for (const t of triesOn(flights, b)) {
    if (t.points !== null && (!best || t.points > best.points!)) best = t;
  }
  return best;
}
/** The try of the day that counts, once it has begun; it stays used up when it was given up. */
export const triedOn = (flights: readonly Flight[], key: string): Try | null =>
  flights.map((f) => f.challenge).find((c) => c?.counts && c.key === key) ?? null;

/** The flights that are there, the latest first. */
export const flightsOf = (entries: readonly Entry[]): Flight[] =>
  entries.filter((e): e is Flight => !isRemoved(e)).sort((a, b) => b.began - a.began);
