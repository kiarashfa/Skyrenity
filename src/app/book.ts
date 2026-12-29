import { CARDINAL_LANDING } from '../data/aircraft/cessna-177b-landing.ts';
import { CHALLENGES } from '../data/challenges.ts';
import { LICENSES } from '../data/licenses.ts';
import { LESSONS } from '../data/lessons.ts';
import { REGION } from '../data/map/index.ts';
import { type Book, bookOf, earnedAt, holds, type License, type Touch } from '../game/career.ts';
import type { Flight } from '../game/logbook.ts';
import { nice, spotOf } from './flight-plan.ts';

const NM = 1852;
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const year = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

export const readBook = (flights: readonly Flight[]): Book => bookOf(flights, CARDINAL_LANDING);

/** "Today, 10:42 AM", "Dec 26", or with the year when it is another one. */
export function whenOf(ms: number, now = new Date()): string {
  const d = new Date(ms);
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= from) return `Today, ${time.format(d)}`;
  if (ms >= from - 86_400_000) return `Yesterday, ${time.format(d)}`;
  return (d.getFullYear() === now.getFullYear() ? day : year).format(d);
}

/** One flight as the logbook lists it. */
export interface Line {
  flight: Flight;
  title: string;
  /** Points of its last landing, or of the challenge; null without any. */
  points: number | null;
  /** Where it began and where it came down last; null when that is no place of the map. */
  a: string | null;
  b: string | null;
}

const nameOf = (id: string | null) => spotOf(id)?.name ?? null;

export function lineOf(f: Flight, b: Book): Line {
  const last = f.landings.at(-1);
  const landed = b.touches.findLast((t) => t.flight === f)?.points ?? null;
  const points = f.challenge ? f.challenge.points : landed;
  const end = last?.airport ?? null;
  const [from, to] = [nameOf(f.from) ?? f.from, nameOf(end)];
  const lesson = LESSONS.find((l) => l.id === f.lesson)?.name;
  const task = CHALLENGES.find((c) => c.id === f.challenge?.id)?.name;
  const title =
    lesson ??
    task ??
    (to && end !== f.from ? `${from} to ${to}` : f.final ? `Approach to ${from}` : `From ${from}`);
  return { flight: f, title, points, a: nameOf(f.from) && f.from, b: to && end };
}

/** What a flight was like, for its card. */
export function factsOf(f: Flight): string[] {
  const feet = nice(Math.round(f.highest / 0.3048 / 10) * 10);
  const ended = {
    ...{ landed: null, crashed: 'It ended in a crash' },
    ...{ left: 'It ended in the air', open: 'It was not finished' },
  }[f.end];
  return [
    `${minutes(f.aloft)} in the air${f.night > 60 ? `, ${minutes(f.night)} of it at night` : ''}`,
    `${(f.meters / NM).toFixed(f.meters < 10 * NM ? 1 : 0)} nautical miles, up to ${feet} ft`,
    `Co-pilot on ${f.help}`,
    ...(f.landings.length > 1 ? [`${f.landings.length} landings`] : []),
    ...(f.rewinds ? [`Went back in time ${f.rewinds === 1 ? 'once' : `${f.rewinds} times`}`] : []),
    ...(ended && !(f.end === 'left' && f.landings.length) ? [ended] : []),
  ];
}
const minutes = (s: number) => {
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? 'A minute' : `${m} minutes`;
  return `${(s / 3600).toFixed(1)} hours`;
};

export const hoursOf = (flights: readonly Flight[]): number =>
  flights.reduce((s, f) => s + f.aloft, 0) / 3600;

export function totalsOf(b: Book): [name: string, value: string][] {
  const { flights, touches } = b;
  const sum = (f: (x: Flight) => number) => flights.reduce((s, x) => s + f(x), 0);
  const most = (f: (x: Flight) => number) => Math.max(0, ...flights.map(f));
  const points = touches.map((t) => t.points);
  const mean = points.length ? points.reduce((s, p) => s + p, 0) / points.length : 0;
  const medals = flights.filter((f) => (f.challenge?.points ?? 0) > 0).length;
  return [
    ['Hours in the air', hoursOf(flights).toFixed(1)],
    ['Flights', nice(flights.length)],
    ['Landings', nice(touches.length)],
    ['Best landing', points.length ? `${Math.max(...points)} points` : 'None yet'],
    ['Average landing', points.length ? `${Math.round(mean)} points` : 'None yet'],
    ['Distance', `${nice(sum((f) => f.meters) / NM)} nm`],
    ['Longest flight', `${nice(most((f) => f.meters) / NM)} nm`],
    ['Highest', `${nice(Math.round(most((f) => f.highest) / 0.3048 / 10) * 10)} ft`],
    ['At night', `${(sum((f) => f.night) / 3600).toFixed(1)} hours`],
    ['Lessons passed', `${b.lessons.size} of ${LESSONS.length}`],
    ['Challenges finished', nice(medals)],
  ];
}

export interface Visit {
  id: string;
  name: string;
  touches: Touch[];
  best: number | null;
  /** Of the last landing, ms. */
  last: number | null;
  /** A flight began here. */
  started: boolean;
}

/** All airports of the region, those with the most landings first. */
export function visitsOf(b: Book): Visit[] {
  return REGION.airports
    .map((a): Visit => {
      const touches = b.touches.filter((t) => t.landing.airport === a.ident);
      return {
        ...{ id: a.ident, name: a.name, touches },
        best: touches.length ? Math.max(...touches.map((t) => t.points)) : null,
        last: touches.length ? Math.max(...touches.map((t) => t.flight.began)) : null,
        started: b.flights.some((f) => f.from === a.ident && !f.air),
      };
    })
    .toSorted(
      (p, q) => q.touches.length - p.touches.length || Number(q.started) - Number(p.started),
    );
}

export const licensesOf = (b: Book): { license: License; at: number | null }[] =>
  LICENSES.map((license) => ({ license, at: earnedAt(license, b.flights, CARDINAL_LANDING) }));

export const heldBy = (b: Book): string[] => LICENSES.filter((l) => holds(l, b)).map((l) => l.id);
/** The one to work for: the first in order that is not held yet. */
export const nextLicense = (b: Book): License | null =>
  LICENSES.find((l) => !l.rating && !holds(l, b)) ?? null;
/** The highest one that is held, for the home page. */
export const titleOf = (b: Book): string | null =>
  LICENSES.findLast((l) => !l.rating && holds(l, b))?.name ?? null;
