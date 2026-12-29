import { readEntry, type Flight, isRemoved } from '../game/logbook.ts';
import { DEG, geoDeg } from '../sim/math/geo.ts';
import type { Place } from '../sim/nav/gps.ts';
import { readFlight, type SharedFlight } from './flight-link.ts';
import { nice, SPOTS, wayBetween } from './flight-plan.ts';
import type { Start } from './start-places.ts';

/** How an aircraft stands or flies, so that the flight can go on another time. */
export interface Situation {
  /** Degrees, m above the sea, and the way of the nose, degrees from true north. */
  lat: number;
  lon: number;
  height: number;
  heading: number;
  /** Speed and climb, m/s, and flaps from 0 to 1; null on the ground. */
  flying: { calibrated: number; climb: number; flaps: number } | null;
  /** Clock in the simulator, ms. */
  utc: number;
  /** Fuel in the left and right wing, kg. */
  fuel: [number, number];
  running: boolean;
  inside: boolean;
  /** The plan of the GPS, and the place that is flown to. */
  places: Place[];
  next: number;
  /** Its line in the logbook, which goes on. */
  line: Flight;
}

export interface KeptFlight {
  version: 1;
  saved: number;
  /** The player asked for it. One that was kept on leaving the page gives way to the next flight. */
  asked: boolean;
  now: Situation;
  /** Place, weather, help and aircraft, as in a link. */
  setup: string;
}

const number = (v: unknown, least: number, most: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= least && v <= most;

function readPlace(raw: unknown): Place | null {
  const p = (raw ?? {}) as Partial<Place>;
  const at = Array.isArray(p.at) && p.at.length === 3 && p.at.every((v) => number(v, -9e3, 9e3));
  const kind = (['airport', 'vor', 'point'] as const).find((k) => k === p.kind);
  if (!at || !kind || typeof p.id !== 'string' || typeof p.name !== 'string') return null;
  return { id: p.id.slice(0, 5), name: p.name.slice(0, 40), at: p.at!, kind };
}

/** Reads what was kept; null when there is nothing, or nothing that could be flown. */
export async function readKept(
  raw: unknown,
): Promise<{ kept: KeptFlight; setup: SharedFlight['setup'] } | null> {
  if (typeof raw !== 'object' || raw === null) return null;
  const k = raw as Partial<KeptFlight>;
  const n = k.now as Partial<Situation> | undefined;
  if (k.version !== 1 || !n || typeof k.setup !== 'string' || !number(k.saved, 0, 1e15))
    return null;
  const line = readEntry(n.line);
  if (!line || isRemoved(line)) return null;
  const f = n.flying;
  const flies =
    f === null ||
    (!!f && number(f.calibrated, 25, 90) && number(f.climb, -15, 15) && number(f.flaps, 0, 1));
  const right =
    number(n.lat, -90, 90) &&
    number(n.lon, -180, 180) &&
    number(n.height, -100, 9000) &&
    number(n.heading, -360, 720) &&
    number(n.utc, 0, 1e15) &&
    Array.isArray(n.fuel) &&
    n.fuel.length === 2 &&
    n.fuel.every((v) => number(v, 0, 200));
  if (!flies || !right) return null;
  const shared = await readFlight(k.setup);
  if (!shared || shared === 'newer') return null;
  const places = Array.isArray(n.places) ? n.places.flatMap((p) => readPlace(p) ?? []) : [];
  const now: Situation = {
    ...(n as Situation),
    ...{ line, places, inside: n.inside === true, running: n.running === true },
    next: number(n.next, 0, places.length - 1) ? Math.floor(n.next) : 0,
  };
  return {
    kept: { version: 1, saved: k.saved, asked: k.asked === true, now, setup: k.setup },
    setup: shared.setup,
  };
}

/** Where the flight goes on. */
export const startOfKept = ({ lat, lon, height, heading, flying }: Situation): Start => ({
  at: geoDeg(lat, lon, height),
  heading: heading * DEG,
  flying,
});

/** In words: where the aircraft waits. */
export function wordsOfKept({ lat, lon, height, flying, places, next }: Situation): string {
  const near = SPOTS.filter((s) => !['final', 'coast'].includes(s.id)).toSorted(
    (a, b) => wayBetween({ lat, lon }, a).nm - wayBetween({ lat, lon }, b).nm,
  )[0]!;
  const to = places[next]?.name;
  if (!flying) return `On the ground near ${near.name}${to ? `, on the way to ${to}` : ''}`;
  const feet = nice(Math.round(height / 0.3048 / 100) * 100);
  return `Near ${near.name} at ${feet} ft${to ? `, on the way to ${to}` : ''}`;
}
