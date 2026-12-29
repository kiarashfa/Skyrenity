import type { ChallengeRun } from '../../../src/game/challenge.ts';
import type { GhostPoint } from '../../../src/game/ghost.ts';
import { onStrip, type Strip } from '../../../src/game/runways.ts';
import type { FlightModel } from '../../../src/sim/flight/model.ts';
import { DEG, EARTH_A, type Geo, geoDeg } from '../../../src/sim/math/geo.ts';
import type { Aim } from './student-hands.ts';

type Numbers = Readonly<Record<string, number>>;
export interface Around {
  model: FlightModel;
  strip: Strip | null;
  run: ChallengeRun;
  /** The aircraft to fly beside, now. */
  leader: GhostPoint | null;
  strips: readonly Strip[];
}
export type Pilot = (m: Numbers, s: Around) => Aim;

const limit = (v: number, a: number, b = -a) =>
  Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));
const far = (a: Geo, b: Geo) =>
  Math.hypot((b.lat - a.lat) * EARTH_A, (b.lon - a.lon) * EARTH_A * Math.cos(a.lat));
const bearing = (a: Geo, b: Geo) =>
  Math.atan2((b.lon - a.lon) * Math.cos(a.lat), b.lat - a.lat) / DEG;

/** Power and nose at the end of an approach, and brakes. */
const settle = (m: Numbers, s: Around, kt = 68, flaps?: number): Aim => {
  if (m['down']) {
    const line = s.strip!.course / DEG - limit(m['sideFt']! * 0.6, 8);
    return { power: 0, brake: 1, steer: line, pitch: 0, bank: 0 };
  }
  // Once over the runway there is no way back to the power.
  if (m['aglFt']! < 17 || (m['pastFt']! > 200 && m['aglFt']! < 60 && m['speedKt']! < 60)) {
    const nose = limit(((flaps ? 2 : 3.4) - m['pitchDeg']!) * 0.4, 1);
    const yaw = m['aglFt']! < 5 ? limit(-m['courseOff']! * 0.07, 1) : 0;
    return { path: kt, power: 0, pitch: nose, yaw };
  }
  return { path: kt, powerKt: kt, ...(flaps !== undefined && { flaps }) };
};

/** Degrees by which the nose stands beside the way over the ground. */
const crabOf = (s: Around) => {
  const v = s.model.velocity;
  const off = s.model.euler.heading - Math.atan2(v.x, -v.z);
  return limit(Math.atan2(Math.sin(off), Math.cos(off)) / DEG, 20);
};
/** Glides to a runway: keeps high beside it, and comes down on its line. */
const glide = (m: Numbers, s: Around, strip: Strip, slope: number): Aim => {
  const at = onStrip(strip, s.model.position);
  if (m['down'])
    return { brake: 1, steer: strip.course / DEG - limit(at.side * 2, 8), pitch: 0, bank: 0 };
  const agl = at.above - 1.2;
  // Without power the nose begins to rise much earlier.
  if (agl < 1.6)
    return { heading: strip.course / DEG, pitch: limit((5 - m['pitchDeg']!) * 0.3, 1) };
  if (agl < 20)
    return {
      heading: strip.course / DEG + crabOf(s) * 0.5 - limit(at.side * 0.3, 12),
      climb: -100 - agl * 48,
    };
  // Too high for the way that is left: it goes on beside the line and comes back.
  const need = Math.max(0, 250 - at.past) / slope;
  const high = agl - need;
  // The nose stands as far beside the line as the wind asks for.
  const heading = strip.course / DEG + crabOf(s) - limit(at.side * 0.12, 40);
  const flaps = high > 25 && agl < 320 ? 1 : high > 5 && agl < 260 ? 0.5 : 0;
  return { heading, noseKt: 74, flaps: Math.max(flaps, s.model.controls.flaps) };
};
/** To where the last straight part begins: the higher, the farther out. */
const lose = (m: Numbers, s: Around, strip: Strip, slope: number): Aim => {
  const at = onStrip(strip, s.model.position);
  const agl = at.above - 1.2;
  const lined = Math.abs(at.side) < 120 + Math.max(0, -at.past) * 0.12 && at.past < 900;
  const off = Math.abs(turned(s, strip));
  if (m['down'] || agl < 60 || (lined && off < 100)) return glide(m, s, strip, slope);
  const [sin, cos] = [Math.sin(strip.course), Math.cos(strip.course)];
  const begin = (way: number) => ({
    lat: strip.threshold.lat - (way * cos) / EARTH_A,
    lon: strip.threshold.lon - (way * sin) / (EARTH_A * Math.cos(strip.threshold.lat)),
    height: 0,
  });
  let way = 900;
  while (way < 2000 && (far(s.model.position, begin(way + 100)) + way + 400) / slope < agl - 25)
    way += 100;
  const to = begin(way);
  if (far(s.model.position, to) < 400 && off < 150 && agl < 450) return glide(m, s, strip, slope);
  const spare = agl - (far(s.model.position, to) + way + 250) / slope;
  // Too high: away from there, which costs height twice, and back in time.
  if (spare > 190) {
    const gone = far(s.model.position, to);
    const away = gone < 700 ? strip.course / DEG + 180 : bearing(to, s.model.position);
    return { heading: away, noseKt: 76 };
  }
  return { heading: bearing(s.model.position, to), noseKt: 76 };
};
/** Degrees between the nose and the direction of a runway. */
const turned = (s: Around, strip: Strip) => {
  const a = s.model.euler.heading - strip.course;
  return Math.atan2(Math.sin(a), Math.cos(a)) / DEG;
};

const via = (s: Around, to: Geo, height: number, rest: Aim): Aim => ({
  heading: bearing(s.model.position, to),
  height,
  ...rest,
});
/** Down to the runway of the challenge from somewhere before it. */
function arrive(m: Numbers, s: Around, from: number, kt: number): Aim {
  const at = onStrip(s.strip!, s.model.position);
  const { strip } = s;
  const fast = at.past < -4200;
  // Close enough to the line for a turn onto it.
  if (at.past < 1500 && at.past > -from * 2.6 && Math.abs(at.side) < 150 + 0.22 * Math.abs(at.past))
    return { ...settle(m, s, fast ? kt : 68), ...(!fast && !m['down'] && { flaps: 0.5 }) };
  const p = { past: -from - 400, side: 0 };
  const [sin, cos] = [Math.sin(strip!.course), Math.cos(strip!.course)];
  const t = strip!.threshold;
  const to = {
    lat: t.lat + (p.past * cos) / EARTH_A,
    lon: t.lon + (p.past * sin) / (EARTH_A * Math.cos(t.lat)),
    height: 0,
  };
  const height = (t.height + (from + 700) * 0.0524) / 0.3048;
  return via(s, to, height, { powerKt: kt });
}
const takeoff = (m: Numbers, course: number): Aim =>
  m['down']
    ? { power: 1, steer: course, pitch: m['speedKt']! > 55 ? 0.5 : 0 }
    : { power: 1, noseKt: 80, heading: course, flaps: 0 };
const runway = (s: Around, name: string) =>
  s.strips.find((x) => `${x.airport} ${x.name}` === name)!;

/** Somebody who does each challenge well, but not perfectly. */
export const RIVALS: Record<string, Pilot> = {
  // The power goes early here: floating would lead past the mark.
  spot: (m, s) =>
    !m['down'] && m['aglFt']! < 32 && m['aglFt']! > 16 ? { path: 66, power: 0 } : settle(m, s, 66),
  side: (m, s) => settle(m, s, 70),
  short: (m, s) => settle(m, s, 64, 1),
  low: (m, s) => {
    if (m['aglFt']! > 330)
      return {
        ...{ needles: true, powerKt: 76 },
        ...((m['glide'] ?? 1) < 0.25 && { flaps: 0.5 }),
        ...((m['glide'] ?? 1) > 0.5 && m['aglFt']! > 1500 && { height: 1900 }),
      };
    return settle(m, s);
  },
  glide: (m, s) => lose(m, s, runway(s, 'KOAK 30'), 5.8),
  home: (m, s) => lose(m, s, s.strip!, 6.2),
  rings: () => ({ to: 'ring', power: 1 }),
  shore: () => ({ to: 'ring', power: 1 }),
  pair: (_m, s) => {
    const { leader, model } = s;
    if (!leader) return {};
    // A place 45 m to its right and a little behind.
    const [sin, cos] = [Math.sin(leader.heading), Math.cos(leader.heading)];
    const north = (leader.at.lat - model.position.lat) * EARTH_A;
    const east = (leader.at.lon - model.position.lon) * EARTH_A * Math.cos(model.position.lat);
    const ahead = north * cos + east * sin - 25;
    const side = east * cos - north * sin + 45;
    const v = model.velocity;
    const own = v.x * sin - v.z * cos;
    const across = v.x * cos + v.z * sin;
    const lead = 104 * 0.514444;
    return {
      bank: leader.bank / DEG + limit((side * 0.09 - across) * 2.4, 14),
      climb: limit((leader.at.height - model.position.height) * 60, 700),
      power: limit(0.62 + (ahead * 0.06 + lead - own) * 0.09, 0, 1),
    };
  },
  fuel: (m, s) => {
    const p = s.model.position;
    if (m['down'] && p.lon > -122.2 * DEG) return takeoff(m, runway(s, 'KHWD 28L').course / DEG);
    const gap = geoDeg(37.5, -122.36, 0);
    const west = geoDeg(37.462, -122.44, 0);
    if (m['aglFt']! < 500 && p.lon > -122.2 * DEG) return takeoff(m, 280);
    if (p.lon > gap.lon) return via(s, gap, 2300, { power: 0.62 });
    if (p.lon > west.lon) return via(s, west, 1800, { power: 0.45 });
    return arrive(m, s, 3000, 85);
  },
  fog: (m, s) => {
    const p = s.model.position;
    if (m['down'] && p.lon > -122.29 * DEG) return takeoff(m, runway(s, 'KSQL 30').course / DEG);
    const gap = geoDeg(37.49, -122.35, 0);
    const west = geoDeg(37.462, -122.44, 0);
    if (m['aglFt']! < 500 && p.lon > -122.29 * DEG) return takeoff(m, 300);
    if (p.lon > gap.lon) return { heading: bearing(p, gap), power: 1, noseKt: 88 };
    if (p.lon > west.lon) return via(s, west, 1700, { power: 0.85 });
    return arrive(m, s, 2600, 95);
  },
  storm: (m, s) => arrive(m, s, 9000, 115),
};
