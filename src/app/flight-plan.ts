import { type Airport, REGION, type RunwayEnd } from '../data/map/index.ts';
import { fromStrip, pathAbove, SLOPE, type Strip } from '../game/runways.ts';
import { DEG, geoDeg } from '../sim/math/geo.ts';
import { windFrom } from '../world/air-flow.ts';
import { KNOT, type Weather } from '../world/weather.ts';
import { type Start, STARTS } from './start-places.ts';

const NM = 1852;
const FT = 0.3048;
/** The aircraft stands this far behind the edge of the pavement, m. */
const IN = 12;
/** Speed for the time a flight takes, kt, and minutes to climb and to join the pattern. */
const CRUISE = 120;
const AROUND = 3;
/** An approach begins between these ways before the threshold, m. */
const NEAREST = 900;
const FARTHEST = 20_000;

/** A place where a flight can begin. Airports are also places where it can end. */
export interface Spot {
  id: string;
  name: string;
  /** Degrees. */
  lat: number;
  lon: number;
  /** One line about it. */
  text: string;
  airport: Airport | null;
}

export type Wind = { from: number; kt: number };

export const windOf = (w: Pick<Weather, 'windE' | 'windS'>): Wind => {
  const { from, speed } = windFrom(w.windE, w.windS);
  return { from, kt: speed / KNOT };
};

export const nice = (v: number): string => Math.round(v).toLocaleString('en-US');

const AIR = [
  ['gate', 'Golden Gate', 'Low over the ocean, toward the strait'],
  ['bay', 'Over the Bay', 'At 3,000 ft, with the city ahead'],
  ['final', 'Approach to San Francisco', 'Lined up with runway 28R, flaps 15'],
  ['coast', 'Approach to Half Moon Bay', 'Lined up with runway 30, flaps 15'],
] as const;

export const SPOTS: readonly Spot[] = [
  ...AIR.map(([id, name, text]) => {
    const { lat, lon } = STARTS[id].at;
    return { id, name, text, lat: lat / DEG, lon: lon / DEG, airport: null };
  }),
  ...REGION.airports.map((a) => ({
    id: a.ident,
    name: a.name,
    lat: a.lat,
    lon: a.lon,
    text: `${nice(a.runways[0]!.lengthFt)} ft${a.runways.length > 1 ? `, ${a.runways.length} runways` : ''}`,
    airport: a,
  })),
];

export const spotOf = (id: string | null): Spot | null => SPOTS.find((s) => s.id === id) ?? null;

/** A place that a flight leads over; degrees. */
export interface Via {
  /** Short, for the screens of the cockpit. */
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** A radio beacon. */
  kind?: 'vor';
}

export interface FlightPlan {
  from: string;
  /** Name of a runway, or null for the one into the wind. */
  runway: string | null;
  to: string | null;
  /** The flight begins on the way down to that runway, so many meters before its threshold. */
  final: number | null;
  /** Places on the way, and the height above the sea for it, ft; without one a good height is found. */
  via?: Via[];
  cruiseFt?: number;
}

/** Wind along a direction and across it, kt; along is positive from ahead. */
export function windOn(wind: Wind, course: number): { ahead: number; across: number } {
  const off = (wind.from - course) * DEG;
  return { ahead: wind.kt * Math.cos(off), across: Math.abs(wind.kt * Math.sin(off)) };
}

export interface RunwayChoice extends RunwayEnd {
  lengthFt: number;
}

/** All directions of takeoff: long runways first, and of these the ones into the wind. */
export function runwaysOf(a: Airport, wind: Wind): RunwayChoice[] {
  const long = (r: RunwayChoice) => Math.round(r.lengthFt / 2500);
  return a.runways
    .flatMap((r) => r.ends.map((e) => ({ ...e, lengthFt: r.lengthFt })))
    .toSorted(
      (p, q) => long(q) - long(p) || windOn(wind, q.course).ahead - windOn(wind, p.course).ahead,
    );
}

export function runwayOf(plan: FlightPlan, wind: Wind): RunwayChoice | null {
  const a = spotOf(plan.from)?.airport;
  if (!a) return null;
  const all = runwaysOf(a, wind);
  return all.find((r) => r.name === plan.runway) ?? all[0]!;
}

/** Where and how the aircraft begins. */
export function startOf(plan: FlightPlan, wind: Wind): Start {
  const r = runwayOf(plan, wind);
  if (r && plan.final) {
    const strip = STRIPS.find((s) => s.airport === plan.from && s.name === r.name);
    if (strip) return approachTo(strip, plan.final);
  }
  if (!r) return STARTS[plan.from as (typeof AIR)[number][0]] ?? STARTS.gate;
  const course = r.course * DEG;
  const at = geoDeg(r.lat, r.lon, r.elevationFt * FT);
  at.lat += (IN * Math.cos(course)) / 6_371_000;
  at.lon += (IN * Math.sin(course)) / (6_371_000 * Math.cos(at.lat));
  return { at, heading: course, flying: null };
}

/** Way from one place to another: nautical miles, and direction in degrees from true north. */
export function wayBetween(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): { nm: number; course: number } {
  const east = (b.lon - a.lon) * DEG * Math.cos(((a.lat + b.lat) / 2) * DEG);
  const north = (b.lat - a.lat) * DEG;
  return {
    nm: (Math.hypot(east, north) * 6_371_000) / NM,
    course: (Math.atan2(east, north) / DEG + 360) % 360,
  };
}

export function minutesOf(a: Spot, b: Spot, wind: Wind): number {
  const { nm, course } = wayBetween(a, b);
  return Math.round((nm / Math.max(60, CRUISE - windOn(wind, course).ahead)) * 60 + AROUND);
}

/** Places whose name or code fits what was typed, the best first. */
export function findSpots(text: string, list: readonly Spot[] = SPOTS): Spot[] {
  const k = text.trim().toLowerCase();
  if (!k) return [];
  const fit = (t: string) => {
    const x = t.toLowerCase();
    if (x === k) return 0;
    if (x.startsWith(k)) return 1;
    if (x.split(/[\s-]/).some((w) => w.startsWith(k))) return 2;
    return x.includes(k) ? 3 : 9;
  };
  const code = (s: Spot) => (s.airport ? Math.min(fit(s.id), fit(s.id.slice(1))) : 9);
  return list
    .map((s) => ({ s, n: Math.min(code(s), fit(s.name)) }))
    .filter(({ n }) => n < 9)
    .toSorted((a, b) => a.n - b.n)
    .map(({ s }) => s);
}

export function readPlan(stored: unknown): FlightPlan {
  const p = (typeof stored === 'object' && stored ? stored : {}) as Partial<FlightPlan>;
  const from = spotOf(p.from ?? null)?.id ?? 'gate';
  const ends = spotOf(from)?.airport?.runways.flatMap((r) => r.ends.map((e) => e.name)) ?? [];
  const to = spotOf(p.to ?? null);
  const runway = ends.find((n) => n === p.runway) ?? null;
  const far = runway && typeof p.final === 'number' && Number.isFinite(p.final) ? p.final : null;
  const via = far ? [] : readVia(p.via);
  const { cruiseFt } = p;
  const high = typeof cruiseFt === 'number' && cruiseFt >= 500 && cruiseFt <= 12_000;
  return {
    from,
    runway,
    // Whoever flies over other places first may come back to where the flight began.
    to: to?.airport && (to.id !== from || via.length) ? to.id : null,
    final: far && Math.max(NEAREST, Math.min(FARTHEST, far)),
    ...(via.length && { via }),
    ...(high && { cruiseFt: Math.round(cruiseFt) }),
  };
}

/** Points on the way as they were stored or came with a link. */
function readVia(stored: unknown): Via[] {
  if (!Array.isArray(stored)) return [];
  const [w, e] = [REGION.west / DEG, REGION.east / DEG];
  const [s, n] = [REGION.south, REGION.north].map((v) => Math.atan(Math.sinh(v)) / DEG) as [
    number,
    number,
  ];
  return stored
    .flatMap((v: Partial<Via> | null): Via[] => {
      const { id, name, lat, lon, kind } = v ?? {};
      const words = [id, name].every((t) => typeof t === 'string' && t.trim());
      const here = typeof lat === 'number' && typeof lon === 'number';
      if (!words || !here || !(lat > s && lat < n && lon > w && lon < e)) return [];
      const short = { id: id!.slice(0, 5), name: name!.slice(0, 40) };
      return [{ ...short, lat, lon, ...(kind === 'vor' && { kind }) }];
    })
    .slice(0, MOST_VIA);
}
/** Points on the way, at most. */
export const MOST_VIA = 12;

/** Every direction of landing in the region, from the threshold on. */
export const STRIPS: readonly Strip[] = REGION.airports.flatMap((a) =>
  a.runways.flatMap((r) =>
    r.ends.map((e) => {
      const strip: Strip = {
        airport: a.ident,
        name: e.name,
        threshold: geoDeg(e.lat, e.lon, e.elevationFt * FT),
        course: e.course * DEG,
        length: r.lengthFt * FT,
        width: r.widthFt * FT,
      };
      const past = e.displacedFt * FT;
      // The far end lies higher or lower, so the threshold lies in between.
      const other = r.ends.find((x) => x !== e)!;
      const above = ((other.elevationFt - e.elevationFt) * FT * past) / strip.length;
      return {
        ...strip,
        threshold: fromStrip(strip, { past, side: 0, above }),
        length: strip.length - past,
      };
    }),
  ),
);

/** How far before a runway an approach may begin, nautical miles. */
export const FINALS = [3, 5, 10] as const;
/** Hills stand in the straight way down to these. */
const HILLS = new Set(['KSFO 1L', 'KSFO 1R']);

/** Approaches that one can practice to a runway, m before its threshold. */
export const finalsOf = (airport: string, runway: string): number[] =>
  HILLS.has(`${airport} ${runway}`) ? [] : FINALS.map((nm) => nm * NM);
/** From here on the aircraft still flies fast and clean; the pilot slows down and sets the flaps. */
const CLEAN = 4 * NM;

/** On the way down to a runway, this far before its threshold and beside its line, with flaps set. */
export function approachTo(strip: Strip, way = 3400, side = 0): Start {
  const at = fromStrip(strip, { past: -way, side, above: pathAbove(-way, strip.length) });
  const speed = way > CLEAN ? 46 : 36;
  return {
    at,
    heading: strip.course,
    flying: { calibrated: speed, climb: -speed * SLOPE, flaps: way > CLEAN ? 0 : 0.5 },
  };
}
