import type { Airspace } from '../data/map/airspace.ts';
import { SIGHTS } from '../data/map/sights.ts';
import type { Place } from '../sim/nav/gps.ts';
import { DEG } from '../sim/math/geo.ts';
import { windAt, type Winds } from '../world/air-flow.ts';
import { KNOT } from '../world/weather.ts';
import { type FlightPlan, SPOTS, spotOf, type Via, wayBetween } from './flight-plan.ts';
import { STARTS } from './start-places.ts';

const FT = 0.3048;
/** True airspeed on the way, kt, and gallons an hour. */
const CRUISE = 120;
const BURN = 10;
/** How steeply the flight climbs, and sinks: steeper only when hills ask for it, ft for each nautical mile. */
const CLIMB = 480;
const SINK = [300, 380, 470, 560] as const;
/** Minutes and gallons beyond the way: taxi, takeoff and climb, and the pattern at the end. */
const EXTRA = { minutes: 3, gallons: 1.2 };
/** Least height over the highest ground on the way, ft, and what counts as too close to it. */
const OVER = 1000;
const CLOSE = 500;
/** Closer to an airport than this the flight is low because it takes off or lands, nautical miles. */
const NEAR = 3;
export const HEIGHTS = { least: 1000, most: 9500, step: 500 } as const;
/** Slices of the way that are looked at. */
const SLICES = 260;

export interface Stop extends Via {
  /** Height of the airport, ft, or of a start in the air. */
  elevationFt: number | null;
  airport: boolean;
}

const stopOf = (id: string): Stop => {
  const s = spotOf(id)!;
  const start = s.airport ? null : STARTS[id as keyof typeof STARTS];
  return {
    ...{ id: s.id, name: s.name, lat: s.lat, lon: s.lon, airport: !!s.airport },
    elevationFt: s.airport
      ? s.airport.runways[0]!.ends[0]!.elevationFt
      : (start?.at.height ?? 0) / FT,
  };
};

/** All places of a flight, from its start on. */
export function stopsOf(plan: FlightPlan): Stop[] {
  const via = (plan.via ?? []).map((v) => ({ ...v, elevationFt: null, airport: false }));
  return [stopOf(plan.from), ...via, ...(plan.to ? [stopOf(plan.to)] : [])];
}

/** The plan as the GPS flies it: everything after the start. */
export function placesOn(plan: FlightPlan): Place[] {
  return stopsOf(plan)
    .slice(1)
    .map((s) => ({
      ...{ id: s.id, name: s.name, at: [s.lat, s.lon, (s.elevationFt ?? 0) * FT] },
      kind: SPOTS.some((x) => x.id === s.id && x.airport) ? 'airport' : (s.kind ?? 'point'),
    }));
}

export interface RouteLeg {
  to: Stop;
  nm: number;
  /** Over the ground and with the nose held into the wind, degrees from true north. */
  course: number;
  heading: number;
  /** Speed over the ground, kt. */
  kt: number;
  minutes: number;
}

/** The legs of a flight with the wind at its height. */
export function legsOf(stops: readonly Stop[], winds: Winds, cruiseFt: number): RouteLeg[] {
  const wind = { x: 0, z: 0 };
  windAt(winds, cruiseFt * FT, wind);
  return stops.slice(1).map((to, k) => {
    const { nm, course } = wayBetween(stops[k]!, to);
    const [s, c] = [Math.sin(course * DEG), Math.cos(course * DEG)];
    // Wind along the way and to its right, kt; x is east, z south.
    const along = (wind.x * s - wind.z * c) / KNOT;
    const right = (wind.x * c + wind.z * s) / KNOT;
    const drift = Math.asin(Math.max(-0.9, Math.min(0.9, right / CRUISE)));
    const kt = Math.max(30, CRUISE * Math.cos(drift) + along);
    const heading = (course - drift / DEG + 360) % 360;
    return { to, nm, course, heading, kt, minutes: (nm / kt) * 60 };
  });
}

export interface Totals {
  nm: number;
  minutes: number;
  gallons: number;
}
export function totalsOf(legs: readonly RouteLeg[]): Totals {
  const nm = legs.reduce((s, l) => s + l.nm, 0);
  const way = legs.reduce((s, l) => s + l.minutes, 0);
  return {
    nm,
    minutes: Math.round(way + EXTRA.minutes),
    gallons: (way / 60) * BURN + EXTRA.gallons,
  };
}

/** One place along the way: how far from the start, the ground there and the height of the flight, ft. */
export interface Slice {
  nm: number;
  lat: number;
  lon: number;
  groundFt: number;
  flownFt: number;
  /** Too close to the ground, away from the airports. */
  low: boolean;
}

export interface Profile {
  nm: number;
  slices: Slice[];
  /** Where the places of the flight lie on it. */
  marks: { nm: number; name: string }[];
  /** Least height over the ground away from airports, ft, and where, or null on a short hop. */
  lowest: { ft: number; nm: number } | null;
}

/** Height of the ground in m at a place in degrees. */
export type GroundAt = (lat: number, lon: number) => number;

/** The ground under the way. The heights of the flight still have to be put in. */
function walk(stops: readonly Stop[], ground: GroundAt) {
  const legs = stops
    .slice(1)
    .map((to, k) => ({ a: stops[k]!, b: to, nm: wayBetween(stops[k]!, to).nm }));
  const all = legs.reduce((s, l) => s + l.nm, 0);
  const slices: Omit<Slice, 'flownFt' | 'low'>[] = [];
  let before = 0;
  for (const { a, b, nm } of legs) {
    const count = Math.max(2, Math.round((SLICES * nm) / Math.max(0.1, all)));
    for (let k = slices.length ? 1 : 0; k <= count; k++) {
      const t = k / count;
      const [lat, lon] = [a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t];
      slices.push({ nm: before + nm * t, lat, lon, groundFt: Math.max(0, ground(lat, lon)) / FT });
    }
    before += nm;
  }
  return { slices, nm: all };
}

export function profileOf(stops: readonly Stop[], cruiseFt: number, ground: GroundAt): Profile {
  const land = walk(stops, ground);
  const ways = SINK.map((sink) => flownOver(stops, land, cruiseFt, sink));
  const least = Math.min(...ways.map((w) => w.slices.filter((s) => s.low).length));
  return ways.find((w) => w.slices.filter((s) => s.low).length === least)!;
}

function flownOver(
  stops: readonly Stop[],
  { slices, nm }: ReturnType<typeof walk>,
  cruiseFt: number,
  sink: number,
): Profile {
  const [first, last] = [stops[0]!, stops.at(-1)!];
  const begin = first.elevationFt ?? 0;
  const lands = stops.length > 1 && last.airport;
  const flown = slices.map((s) => {
    const up = begin < cruiseFt;
    const way = up
      ? Math.min(cruiseFt, begin + CLIMB * s.nm)
      : Math.max(cruiseFt, begin - SINK[0] * s.nm);
    const down = lands ? last.elevationFt! + sink * (nm - s.nm) : Infinity;
    const flownFt = Math.min(way, down);
    const field = (first.airport && s.nm < NEAR) || (lands && nm - s.nm < NEAR);
    return { ...s, flownFt, low: !field && flownFt - s.groundFt < CLOSE, field };
  });
  let far = 0;
  const marks = stops.map((s, k) => {
    if (k) far += wayBetween(stops[k - 1]!, s).nm;
    return { nm: far, name: s.name };
  });
  let lowest: Profile['lowest'] = null;
  for (const s of flown) {
    if (s.field) continue;
    const ft = s.flownFt - s.groundFt;
    if (!lowest || ft < lowest.ft) lowest = { ft, nm: s.nm };
  }
  return { nm, slices: flown, marks, lowest };
}

/** The way comes too close to the ground. */
export const tooLow = (p: Profile): boolean => p.slices.some((s) => s.low);

/** Only the climb after takeoff is too low: the pilot can gain height before the hills. */
export const climbsFirst = (p: Profile): boolean => {
  const top = Math.max(...p.slices.map((s) => s.flownFt));
  const up = p.slices.findIndex((s) => s.flownFt >= top - 1);
  return tooLow(p) && !p.slices.some((s, k) => s.low && k >= up);
};

/** Colors of the airspace on maps, close to those of paper charts. */
export const SPACE_INK = { B: '#7db4ff', C: '#ff8fd0', D: '#9fe3ff', R: '#ff6a4d' } as const;

/**
 * A height that clears the ground by a thousand feet. High over the ground eastbound flights take the odd
 * thousands and westbound ones the even, each with 500 ft more, so that they never meet.
 */
export function goodHeight(stops: readonly Stop[], ground: GroundAt): number {
  if (stops.length < 2) return 2500;
  const { slices, nm } = walk(stops, ground);
  const highest = Math.max(...slices.map((s) => s.groundFt));
  const { least, most, step } = HEIGHTS;
  let ft = Math.max(1500, Math.ceil((highest + OVER) / step) * step);
  // On a hop there is no time to climb any higher.
  if (ft - highest < 3000 && nm > 25) ft = Math.max(ft, 2500);
  const middle = slices.map((s) => s.groundFt).toSorted((a, b) => a - b)[slices.length >> 1]!;
  if (ft - middle > 3000) {
    const { course } = wayBetween(stops[0]!, stops.at(-1)!);
    while (ft % 1000 !== 500 || (Math.floor(ft / 1000) % 2 === 1) !== course < 180) ft += step;
  }
  return Math.max(least, Math.min(most, ft));
}

export function inside(ring: readonly number[], lat: number, lon: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [x, y, u, v] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
    if (y > lat !== v > lat && lon < ((u - x) * (lat - y)) / (v - y) + x) odd = !odd;
  }
  return odd;
}

/** A piece of airspace over the way, from one place to another, and whether the flight goes through it. */
export interface Band {
  space: Airspace;
  from: number;
  to: number;
  through: boolean;
}

export function bandsOf(p: Profile, list: readonly Airspace[]): Band[] {
  const out: Band[] = [];
  for (const space of list) {
    let band: Band | null = null;
    for (const s of p.slices) {
      if (!inside(space.ring, s.lat, s.lon)) {
        band = null;
        continue;
      }
      if (!band) out.push((band = { space, from: s.nm, to: s.nm, through: false }));
      band.to = s.nm;
      if (s.flownFt >= space.lowFt && s.flownFt <= space.highFt) band.through = true;
    }
  }
  return out;
}

/** Names of the airspace that a flight goes through, each once, in the order of the way. */
export function crossed(bands: readonly Band[]): { name: string; kind: Airspace['kind'] }[] {
  const out: { name: string; kind: Airspace['kind'] }[] = [];
  for (const { space, through } of bands.toSorted((a, b) => a.from - b.from)) {
    const { name, kind } = space;
    if (through && !out.some((x) => x.name === name && x.kind === kind)) out.push({ name, kind });
  }
  return out;
}

/** Where a new point goes into the way so that it grows the least. Counts the points between. */
export function bestPlace(stops: readonly Stop[], ends: boolean, v: { lat: number; lon: number }) {
  let [best, least] = [Math.max(0, stops.length - 1), Infinity];
  for (let k = 1; k <= stops.length; k++) {
    const [a, b] = [stops[k - 1]!, stops[k]];
    // Behind the last place nothing may come when the flight lands there.
    if (!b && ends) continue;
    const more = b
      ? wayBetween(a, v).nm + wayBetween(v, b).nm - wayBetween(a, b).nm
      : wayBetween(a, v).nm;
    if (more < least) [best, least] = [k - 1, more];
  }
  return best;
}

/** A point of one's own on the map: it has a number instead of a name. */
export function ownPoint(lat: number, lon: number, others: readonly Via[]): Via {
  let k = 1;
  while (others.some((v) => v.id === `PT${k}`)) k++;
  return { id: `PT${k}`, name: `Point ${k}`, lat, lon };
}

/** Places that a flight can lead over: sights, and airports without their runways. */
export const PASSED: readonly Via[] = [
  ...SIGHTS.map(({ id, name, lat, lon }) => ({ id, name, lat, lon })),
  ...SPOTS.filter((s) => s.airport).map(({ id, name, lat, lon }) => ({ id, name, lat, lon })),
];
