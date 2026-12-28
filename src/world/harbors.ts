import { type Geo, geoDeg } from '../sim/math/geo.ts';

/** Kinds of boats in the order of scripts/pipeline/boats.py. */
export const BOATS = ['sail', 'motor', 'skiff', 'sailing', 'ferry', 'cargo'] as const;
export type BoatKind = (typeof BOATS)[number];

export interface HarborIndex {
  zoom: number;
  tiles: [number, number, string, number][];
  /** Ways of ships: latitude and longitude in turn, degrees. */
  ways: { class: 'ferry' | 'cargo'; speed: number; ships: number; points: number[] }[];
  /** Circles of sailing boats: latitude, longitude, radius in m. */
  circles: [number, number, number][];
}

/** Which boat lies at a berth of this length. */
export function boatAt(long: number, chance: number): BoatKind {
  const c = (chance & 255) / 256;
  if (long < 7.2) return c < 0.72 ? 'skiff' : 'sail';
  return c < 0.6 ? 'sail' : 'motor';
}

/** A ship that follows its way for ever. */
export interface Mover {
  kind: BoatKind;
  long: number;
  chance: number;
  /** Place, direction as a second place ahead of it, and speed at a time in seconds. */
  at(time: number): { place: Geo; ahead: Geo; speed: number };
}

const EARTH = 6.371e6;
/** Time a ferry spends at its pier, s. */
const REST = 90;

function between(a: Geo, b: Geo, f: number): Geo {
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, height: 0 };
}

const metersBetween = (a: Geo, b: Geo): number =>
  Math.hypot(b.lat - a.lat, (b.lon - a.lon) * Math.cos(a.lat)) * EARTH;

/** All ships and sailing boats of a region. */
export function movers(index: HarborIndex): Mover[] {
  const out: Mover[] = [];
  index.ways.forEach((w, n) => {
    const points = Array.from({ length: w.points.length / 2 }, (_, k) =>
      geoDeg(w.points[2 * k]!, w.points[2 * k + 1]!, 0),
    );
    const along = [0];
    points.forEach((p, k) => {
      if (k) along.push(along[k - 1]! + metersBetween(points[k - 1]!, p));
    });
    const long = along.at(-1)!;
    const on = (s: number): Geo => {
      const v = Math.max(0, Math.min(long, s));
      let k = 0;
      while (k < along.length - 2 && along[k + 1]! < v) k++;
      const f = (s - along[k]!) / (along[k + 1]! - along[k]!);
      return between(points[k]!, points[k + 1]!, f);
    };
    const [size, kind] = w.class === 'ferry' ? [40, 'ferry' as const] : [300, 'cargo' as const];
    for (let k = 0; k < w.ships; k++) {
      const chance = n * 37 + k * 11;
      if (!w.speed) {
        out.push({
          kind,
          long: size,
          chance,
          at: () => ({ place: points[0]!, ahead: points[1]!, speed: 0 }),
        });
        continue;
      }
      // There and back; ferries rest at both ends, ships turn far out at sea or in the port.
      const trip = long / w.speed + REST;
      out.push({
        kind,
        long: size,
        chance,
        at: (time) => {
          const t = (time + (2 * trip * k) / w.ships + n * 211) % (2 * trip);
          const back = t >= trip;
          const s = Math.min(1, (back ? t - trip : t) / (trip - REST));
          // Slow at both ends.
          const eased = s + (0.5 * Math.sin(2 * Math.PI * s)) / -Math.PI / 6;
          const v = s < 1 ? w.speed * (1 - Math.cos(2 * Math.PI * s) / 6) : 0;
          const where = back ? (1 - eased) * long : eased * long;
          return { place: on(where), ahead: on(where + (back ? -30 : 30)), speed: v };
        },
      });
    }
  });
  index.circles.forEach(([lat, lon, r], k) => {
    const middle = geoDeg(lat, lon, 0);
    const way = k % 2 ? 1 : -1;
    const speed = 2.4 + (k % 5) * 0.35;
    const place = (a: number): Geo => ({
      // An egg, so that they do not look like toys on a string.
      lat: middle.lat + (r * Math.sin(a) * (0.75 + 0.25 * Math.sin(a * 2 + k))) / EARTH,
      lon: middle.lon + (r * Math.cos(a)) / (EARTH * Math.cos(middle.lat)),
      height: 0,
    });
    out.push({
      kind: 'sailing',
      long: 8.5 + (k % 7) * 0.9,
      chance: k * 53,
      at: (time) => {
        const a = way * ((time * speed) / r) + k * 2.4;
        return { place: place(a), ahead: place(a + way * (6 / r)), speed };
      },
    });
  });
  return out;
}
