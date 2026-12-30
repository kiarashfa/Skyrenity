import { LocalFrame } from '../sim/math/geo.ts';
import { luck, type Placed, Round, type Walker } from './service.ts';
import { type Corner, corners, type Wall, wallsOf, wider } from './terminals.ts';

/** A hangar as it is kept, see scripts/pipeline/hangars.py. Places are in tenths of a meter. */
export interface HangarHall {
  /** Outline, counterclockwise. */
  ring: number[];
  /** Heights above the sea, m: lowest ground at its walls, usual ground, top of the roof. */
  foot: number;
  floor: number;
  top: number;
  /** Middle, half length, half width, direction of the ridge (0.1 degrees); empty with a flat roof. */
  gable: number[];
  /** 0 for one small aircraft, 1 a row with a door for each, 2 a hall. */
  kind: 0 | 1 | 2;
  /**
   * Wall, both ends along it, ground (0.01 m above the sea), height, 1 for the doors of a hall, and how much
   * the floor behind it rises (0.0001).
   */
  doors: [number, number, number, number, number, number, number][];
}

export interface HangarField {
  ident: string;
  /** Latitude, longitude and heading of the x axis, degrees. */
  at: [number, number, number];
  /** Middles of the buildings that these hangars take the place of: latitude and longitude, degrees. */
  away: number[];
  halls: HangarHall[];
  /** Fuel point: x, y, direction (0.1 degrees), ground (0.01 m above the sea). */
  fuel: number[];
}

export interface Door {
  wall: Wall;
  /** Both ends along the wall, ground and height, m. */
  from: number;
  to: number;
  floor: number;
  high: number;
  large: boolean;
  /** Folded up under its beam, or pushed aside, when it is open. */
  open: 'no' | 'folded' | 'aside';
  /** Room behind an open door: along the wall from and to, how deep and how high, m. */
  room: { from: number; to: number; deep: number; high: number } | null;
  /** How much the floor rises inward, m for each m. */
  slope: number;
  luck: number;
  /** Number of the door in its hangar. */
  number: number;
}

export interface Hangar {
  hall: HangarHall;
  walls: Wall[];
  /** Height of the roof above a place, and how much higher the ridge is than the eaves, m. */
  roof: (x: number, y: number) => number;
  rise: number;
  doors: Door[];
  luck: number;
}

/** An aircraft in a hangar as the file of an airport tells it: class, east, up, south, heading, chance. */
export type Housed = [number, number, number, number, number, number];

/** Share of open doors: of those for one aircraft, and of large ones. */
const OPEN = 0.13;
const OPEN_LARGE = 0.38;
/** Usual room for one small aircraft: how far its wing stands behind the door, and how deep it needs, m. */
const WING = 4.3;
const DEEP = 9.6;
const SPAN = 11;
const EARTH = 6.371e6;

/** How far it is from a place to the walls of a ring in one direction, m. */
function through(ring: readonly Corner[], p: Corner, way: Corner): number {
  let best = Infinity;
  ring.forEach((a, k) => {
    const b = ring[(k + 1) % ring.length]!;
    const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
    const cross = way[0] * ey - way[1] * ex;
    if (Math.abs(cross) < 1e-6) return;
    const [dx, dy] = [a[0] - p[0], a[1] - p[1]];
    const t = (dx * ey - dy * ex) / cross;
    const s = (dx * way[1] - dy * way[0]) / cross;
    if (t > 0.05 && s >= 0 && s <= 1) best = Math.min(best, t);
  });
  return best;
}

export const onWall = (w: Wall, s: number, out: number): Corner => [
  w.a[0] + w.along[0] * s + w.out[0] * out,
  w.a[1] + w.along[1] * s + w.out[1] * out,
];

/** Decides for a hangar which doors are open. The same every time. */
export function openHangar(known: HangarHall, seed: number): Hangar {
  const hall = { ...known };
  const ring = corners(hall.ring);
  // Every corner counts, so that the walls keep their numbers.
  const all = ring.map((a, k) => wallsOf([a, ring[(k + 1) % ring.length]!])[0]!);
  const g = hall.gable.map((v) => v / 10);
  const a = ((g[4] ?? 0) * Math.PI) / 180;
  const rise = g.length ? Math.min(g[3]! * 0.16, 1.9) : 0;
  const roof = (x: number, y: number) => {
    if (!g.length) return hall.top - 0.25;
    const beside = Math.abs((y - g[1]!) * Math.cos(a) - (x - g[0]!) * Math.sin(a));
    return hall.top - (rise * beside) / g[3]!;
  };
  // Where the ground rises along a wall, the roof still has to be above the highest door.
  const eave = (w: Wall, s: number) => roof(...onWall(w, s, 0));
  const doorHigh = (high: number, large: number) => Math.max(high / 10, large ? 4 : 2.9);
  hall.top += Math.max(
    0,
    ...hall.doors.flatMap(([wall, from, to, floor, high, large]) =>
      [from, to].map((s) => floor / 100 + doorHigh(high, large) + 0.45 - eave(all[wall]!, s / 10)),
    ),
  );
  const rooms: Corner[] = [];
  let hallOpen = -1;
  const doors = hall.doors.map(([wall, from, to, floor, high, large, slope], k): Door => {
    const w = all[wall]!;
    const chance = luck(seed, k + 3);
    const d: Door = {
      ...{ wall: w, from: from / 10, to: to / 10, floor: floor / 100, high: doorHigh(high, large) },
      ...{ large: large === 1, open: 'no', room: null, luck: luck(seed, k + 500), number: k + 1 },
      slope: slope / 1e4,
    };
    const middle = (d.from + d.to) / 2;
    // Halls with a notch are as deep as at their shallowest place.
    const whole = d.large && hall.gable.length > 0;
    const [s0, s1] = whole ? [0.5, w.length - 0.5] : [middle, middle];
    const behind = Math.min(
      ...Array.from({ length: whole ? 25 : 1 }, (_, i) => i / 24).map((f) =>
        through(ring, onWall(w, s0 + (s1 - s0) * f, -0.3), [-w.out[0], -w.out[1]]),
      ),
    );
    if (d.large) {
      // A hall with little room behind its door stays shut.
      if (chance > OPEN_LARGE || behind < 10 || (hallOpen >= 0 && hallOpen !== wall)) return d;
      hallOpen = wall;
      d.open = 'aside';
      d.room = {
        from: whole ? 0.35 : d.from - 0.2,
        to: whole ? w.length - 0.35 : d.to + 0.2,
        deep: Math.min(behind - 0.2, 42),
        high: Math.min(roof(...onWall(w, 0, 0)), roof(...onWall(w, middle, 0))) - 0.35 - d.floor,
      };
      return d;
    }
    if (chance > OPEN) return d;
    const deep = Math.min(behind - 0.2, 10.6);
    const at = onWall(w, middle, -deep / 2);
    // Rooms from both sides of a row must not run into each other.
    if (deep < 6 || rooms.some((r) => Math.hypot(r[0] - at[0], r[1] - at[1]) < 11.5)) return d;
    rooms.push(at);
    d.open = d.luck < 0.6 ? 'folded' : 'aside';
    d.room = { from: d.from, to: d.to, deep, high: d.high + 0.25 };
    return d;
  });
  // Nobody pushes a door before the open one next to it.
  for (const d of doors)
    if (d.open === 'aside' && !d.large)
      for (const o of doors)
        if (o !== d && o.wall === d.wall && o.open !== 'no' && Math.abs(o.number - d.number) === 1)
          d.open = 'folded';
  return { hall, walls: all, roof, rise, doors, luck: luck(seed, 1) };
}

/** Trees keep this far from the walls, m. */
const CROWN = 3.5;
/** Outlines of all hangars as longitude and latitude, rad: nothing grows there. */
export function groundsOf(fields: readonly HangarField[]): number[][] {
  return fields.flatMap(({ at, halls }) => {
    const [lat, lon, heading] = at.map((v) => (v * Math.PI) / 180) as [number, number, number];
    const frame = new LocalFrame({ lat, lon, height: 0 });
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    return halls.map((h) =>
      // Crowns reach over the walls, too.
      wider(corners(h.ring), CROWN).flatMap(([x, y]) => {
        const g = frame.toGeo({ x: x * sin - y * cos, y: 0, z: -(x * cos + y * sin) });
        return [g.lon, g.lat];
      }),
    );
  });
}

/** Aircraft that stand behind open doors, for the space of what stands on the airport. */
export function housed(field: HangarField, hangars: readonly Hangar[]): Housed[] {
  const h = (field.at[2] * Math.PI) / 180;
  const [sin, cos] = [Math.sin(h), Math.cos(h)];
  const out: Housed[] = [];
  const put = (place: number, w: Wall, s: number, inward: number, up: number, chance: number) => {
    const [x, y] = onWall(w, s, -inward);
    // The nose looks out of the door, a little askew.
    const turn = Math.atan2(w.out[1], w.out[0]) + (chance - 0.5) * 0.08;
    const heading = (((h - turn) * 180) / Math.PI + 360) % 360;
    const down = (x * x + y * y) / (2 * EARTH);
    out.push([
      ...([place, x * sin - y * cos, up - down, -(x * cos + y * sin), heading] as const),
      Math.floor(chance * 65535),
    ]);
  };
  hangars.forEach((q, n) => {
    const seen = new Set<Wall>();
    for (const d of q.doors) {
      const { room, wall } = d;
      if (!room) continue;
      const chance = luck(n * 7 + 5, d.number);
      if (!d.large) {
        if (room.deep > DEEP && d.to - d.from > SPAN && chance < 0.72)
          put(
            0,
            wall,
            (d.from + d.to) / 2,
            WING,
            d.floor + 0.02 + d.slope * WING,
            luck(n, d.number + 90),
          );
        continue;
      }
      if (seen.has(wall)) continue;
      seen.add(wall);
      const wide = room.to - room.from;
      // A business jet stands in the middle of a high hall, small ones in rows.
      if (wide > 22 && room.deep > 21 && d.high > 5.9 && chance < 0.55) {
        put(2, wall, (d.from + d.to) / 2, 10.5, d.floor + 0.02 + d.slope * 10.5, luck(n, 91));
        continue;
      }
      const across = Math.max(1, Math.floor(wide / 13));
      const rows = Math.max(1, Math.min(3, Math.floor((room.deep - 1) / 10.5)));
      for (let i = 0; i < across; i++)
        for (let j = 0; j < rows; j++) {
          const one = luck(n * 31 + i, j + 17);
          if (one < 0.62 && room.deep > DEEP)
            put(
              0,
              wall,
              room.from + ((i + 0.5) * wide) / across,
              5 + j * 10.5,
              d.floor + 0.02 + d.slope * (5 + j * 10.5),
              one / 0.62,
            );
        }
    }
  });
  return out;
}

/** Somebody or something that stays around one place. */
export interface Nook {
  x: number;
  y: number;
  people: Walker[];
  things: Placed[];
}

/** Parts of the fuel point along its island and to its front, m. */
export const FUEL = { long: 11, deep: 3.6, tank: 7.4, radius: 1.2, pump: 4.4 } as const;

/** People at open doors and at the fuel point, and machines beside them. */
export function airfieldLife(field: HangarField, hangars: readonly Hangar[]): Nook[] {
  const out: Nook[] = [];
  const thing = (gear: Placed['gear'], x: number, y: number, turn: number, k: number): Placed => ({
    ...{ gear, x, y, turn, lift: gear === 'cone' ? 1 : 0, rolled: 0, bend: 0 },
    ...{ moves: false, luck: luck(k, 77) },
  });
  const walker = (stops: [number, number, number][], k: number): Walker => {
    const round = new Round(
      stops.map(([x, y, turn], i) => ({ x, y, turn, stay: 18 + luck(k, i + 7) * 50 })),
    );
    return { work: round, rest: round, begin: 0, luck: luck(k, 78) };
  };
  hangars.forEach((q, n) => {
    for (const d of q.doors) {
      const { wall: w } = d;
      if (d.open === 'no') continue;
      const k = n * 53 + d.number;
      const half = Math.min((d.to - d.from) / 2, 8);
      const middle = (d.from + d.to) / 2;
      const [x, y] = onWall(w, middle, 3);
      const look = Math.atan2(-w.out[1], -w.out[0]);
      const spot = (s: number, off: number, turn: number): [number, number, number] => [
        ...onWall(w, middle + s, off),
        look + turn,
      ];
      const people: Walker[] = [];
      if (luck(k, 1) < 0.6) {
        const side = luck(k, 2) < 0.5 ? 1 : -1;
        people.push(
          walker(
            [
              spot(side * half * 0.55, 2.2, side * 0.5),
              spot(side * half * 0.1, 6.5, 0.2),
              spot(-side * half * 0.6, 3.1, -side * 0.6),
            ].slice(0, 1 + Math.floor(luck(k, 3) * 3)),
            k,
          ),
        );
        if (luck(k, 4) < 0.3)
          people.push(walker([spot(-side * half * 0.75, 4.6, -side * 0.9)], k + 9));
      }
      const things: Placed[] = [];
      if (d.large) {
        const turn = look + Math.PI / 2;
        const p = onWall(w, d.from - 0.4, 2.6);
        if (luck(k, 5) < 0.55)
          things.push(thing(luck(k, 6) < 0.5 ? 'power' : 'tractor', ...p, turn, k));
        for (const s of [-1, 1])
          if (luck(k, 8) < 0.5)
            things.push(thing('cone', ...onWall(w, middle + s * half, 8), 0, k));
      }
      if (people.length || things.length) out.push({ x, y, people, things });
    }
  });
  if (field.fuel.length) {
    const [x, y, turn] = [
      field.fuel[0]! / 10,
      field.fuel[1]! / 10,
      (field.fuel[2]! * Math.PI) / 1800,
    ];
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const at = (u: number, v: number): Corner => [x + u * c - v * s, y + u * s + v * c];
    out.push({
      ...{ x, y },
      people: [
        walker(
          [
            [...at(FUEL.pump, 2.9), turn - Math.PI / 2],
            [...at(FUEL.pump - 4, 3.6), turn - Math.PI / 2 - 0.4],
            [...at(-3, 3.2), turn - Math.PI / 2],
          ],
          811,
        ),
      ],
      things: [
        thing('fuel', ...at(-FUEL.long / 2 - 8.5, 0.4), turn + Math.PI, 5),
        thing('cone', ...at(FUEL.long / 2 + 1.4, 1.2), 0, 6),
        thing('cone', ...at(FUEL.long / 2 + 1.4, -1.2), 0, 6),
      ],
    });
  }
  return out;
}
