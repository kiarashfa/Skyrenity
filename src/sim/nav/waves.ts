import { DEG, EARTH_A, type Geo, LocalFrame } from '../math/geo.ts';
import type { Spot } from './stations.ts';

export const NM = 1852;
/** Air bends radio waves down, as if the earth were a third larger, m. */
const ROUND = (EARTH_A * 4) / 3;
/** Length of the waves of navigation radios, m. */
const WAVE = 2.7;
/** Strength at the distance that a station is meant to reach, dB above the weakest one of use. */
const SPARE = 6;
const LOOKS = 48;

export const geoOf = (s: Spot, above = 0): Geo => ({
  lat: s[0]! * DEG,
  lon: s[1]! * DEG,
  height: s[2]! + above,
});

/** Way from a station to an aircraft: direction (true, rad), distance over ground and height, m. */
export interface Way {
  bearing: number;
  over: number;
  up: number;
  slant: number;
}

export function wayTo(station: Geo, p: Geo): Way {
  const v = new LocalFrame(station).toLocal(p);
  const over = Math.hypot(v.x, v.z);
  // The flat space begins at sea level, whatever the height of the station.
  const up = v.y - station.height;
  return { bearing: Math.atan2(v.x, -v.z), over, up, slant: Math.hypot(over, up) };
}

/**
 * What hills and the curve of the earth take away on the way, dB. Waves bend a little around an edge:
 * one that only touches the line takes 6 dB, a mountain between the two takes everything.
 */
export function shadow(a: Geo, b: Geo, over: number, ground: (p: Geo) => number): number {
  let worst = -1;
  const p = { lat: 0, lon: 0, height: 0 };
  for (let k = 1; k < LOOKS; k++) {
    const t = k / LOOKS;
    const [near, far] = [over * t, over * (1 - t)];
    // Close to an antenna its own hill does not count.
    if (Math.min(near, far) < 400) continue;
    p.lat = a.lat + (b.lat - a.lat) * t;
    p.lon = a.lon + (b.lon - a.lon) * t;
    const line = a.height + (b.height - a.height) * t - (near * far) / (2 * ROUND);
    const edge = (ground(p) - line) * Math.sqrt((2 / WAVE) * (1 / near + 1 / far));
    if (edge > worst) worst = edge;
  }
  if (worst < -0.78) return 0;
  return 6.9 + 20 * Math.log10(Math.hypot(worst - 0.1, 1) + worst - 0.1);
}

/** Strength over the weakest one of use, dB, in the open. */
export function strengthAt(reachNm: number, slant: number): number {
  return SPARE + 20 * Math.log10((reachNm * NM) / Math.max(200, slant));
}
