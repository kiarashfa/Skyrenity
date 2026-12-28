import { type Geo, geoDeg } from '../sim/math/geo.ts';

/** Kinds of boats, by the names that scripts/pipeline/boats.py gives them. */
export type BoatKind =
  'sail' | 'motor' | 'skiff' | 'sailing' | 'ferry' | 'container' | 'feeder' | 'tanker' | 'bulker';

/** Length of the large ones, m. */
const LONG = { ferry: 40, container: 336, feeder: 222, tanker: 244, bulker: 190 } as const;
/** Ships on their way: every second way leads to the container port, the others to the oil port. */
const ON_WAY = [
  ['container', 'feeder', 'container'],
  ['tanker', 'bulker'],
] as const;
const AT_ANCHOR = ['tanker', 'bulker', 'feeder', 'tanker'] as const;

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
  /** Place of its middle, a second place ahead that gives the heading, and speed at a time in seconds. */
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
  let [under, still] = [0, 0];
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
      // Beyond both ends the way goes straight on.
      let k = 0;
      while (k < along.length - 2 && along[k + 1]! < s) k++;
      const f = (s - along[k]!) / (along[k + 1]! - along[k]!);
      return between(points[k]!, points[k + 1]!, f);
    };
    const cargo = w.speed ? ON_WAY[under % 2]! : [AT_ANCHOR[still % AT_ANCHOR.length]!];
    if (w.class === 'cargo') w.speed ? under++ : still++;
    for (let k = 0; k < w.ships; k++) {
      const kind = w.class === 'ferry' ? 'ferry' : cargo[k % cargo.length]!;
      const size = LONG[kind];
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
          const way = back ? -1 : 1;
          // Heading from a place behind to one ahead: long and fast ships swing slowly through a bend.
          const reach = Math.max(size * 0.4, w.speed * 6);
          const [bow, tail] = [on(where + way * reach), on(where - way * reach)];
          // While it rests it turns around on the spot.
          const rest = Math.max(0, (back ? t - trip : t) - (trip - REST)) / REST;
          const a = Math.PI * rest * rest * (3 - 2 * rest);
          const place = on(where);
          const wide = Math.cos(place.lat);
          const [north, east] = [bow.lat - tail.lat, (bow.lon - tail.lon) * wide];
          const ahead = {
            lat: place.lat + north * Math.cos(a) - east * Math.sin(a),
            lon: place.lon + (east * Math.cos(a) + north * Math.sin(a)) / wide,
            height: 0,
          };
          return { place, ahead, speed: v };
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
