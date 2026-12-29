import { DEG, EARTH_A, EARTH_E2, type Geo } from '../sim/math/geo.ts';

/** One direction of a runway. Lengths in meters. */
export interface Strip {
  airport: string;
  name: string;
  /** Where landings may begin, rad and m above the sea. */
  threshold: Geo;
  /** Direction of a landing from true north, rad. */
  course: number;
  /** From the threshold to the far end of the pavement. */
  length: number;
  width: number;
}

/** A place seen from a runway: past its threshold, to the right of its line, and above it. */
export interface OnStrip {
  past: number;
  side: number;
  above: number;
}

/** Meters to the north and east of a place, on the ellipsoid. */
function metersFrom(a: Geo, b: Geo): { north: number; east: number } {
  const bend = 1 - EARTH_E2 * Math.sin(a.lat) ** 2;
  return {
    north: ((b.lat - a.lat) * EARTH_A * (1 - EARTH_E2)) / bend ** 1.5,
    east: ((b.lon - a.lon) * EARTH_A * Math.cos(a.lat)) / Math.sqrt(bend),
  };
}

export function onStrip(s: Strip, p: Geo): OnStrip {
  const { north, east } = metersFrom(s.threshold, p);
  const [sin, cos] = [Math.sin(s.course), Math.cos(s.course)];
  return {
    past: north * cos + east * sin,
    side: east * cos - north * sin,
    above: p.height - s.threshold.height,
  };
}

/** The place that lies so on a runway. */
export function fromStrip(s: Strip, { past, side, above }: OnStrip): Geo {
  const [sin, cos] = [Math.sin(s.course), Math.cos(s.course)];
  const north = past * cos - side * sin;
  const east = past * sin + side * cos;
  const { lat, lon, height } = s.threshold;
  const bend = 1 - EARTH_E2 * Math.sin(lat) ** 2;
  return {
    lat: lat + (north * bend ** 1.5) / (EARTH_A * (1 - EARTH_E2)),
    lon: lon + (east * Math.sqrt(bend)) / (EARTH_A * Math.cos(lat)),
    height: height + above,
  };
}

export const angleTo = (a: number, b: number): number =>
  Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** Past the threshold, where the wheels should meet the runway: a fifth of it, at most 1,000 ft. */
export const aimOf = (length: number): number => Math.max(90, Math.min(305, length * 0.2));

/** Way down of three degrees to the aiming point. */
export const SLOPE = Math.tan(3 * DEG);
export const pathAbove = (past: number, length: number): number =>
  Math.max(0, aimOf(length) - past) * SLOPE;

/** The runway somebody is landing on: ahead or below, and in its direction. */
export function stripAhead(strips: readonly Strip[], p: Geo, track: number): Strip | null {
  let best: Strip | null = null;
  let least = Infinity;
  for (const s of strips) {
    if (Math.abs(p.lat - s.threshold.lat) > 0.09 || Math.abs(p.lon - s.threshold.lon) > 0.11)
      continue;
    if (Math.abs(angleTo(s.course, track)) > 35 * DEG) continue;
    const at = onStrip(s, p);
    if (at.past > s.length || at.past < -7500) continue;
    // Close to the line counts more, the closer one is.
    const off = Math.abs(at.side) / (40 + Math.max(0, -at.past) * 0.25);
    if (off > 1 || off >= least) continue;
    [best, least] = [s, off];
  }
  return best;
}
