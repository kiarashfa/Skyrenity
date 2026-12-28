import { DEG, type Vec3 } from '../sim/math/geo.ts';

/** A place on the sky that turns with the stars: right ascension and declination, rad. */
interface Place {
  ra: number;
  dec: number;
}

/** Days since noon of the first of January 2000. */
const days = (timeUtc: number): number => timeUtc / 86_400_000 - 10957.5;

/** How far the sky has turned over a meridian, rad. */
export const skyTurn = (timeUtc: number, lon: number): number =>
  (280.46061837 + 360.98564736629 * days(timeUtc)) * DEG + lon;

const tiltOf = (d: number): number => (23.439 - 4e-7 * d) * DEG;

/** From longitude and latitude along the path of the sun to the grid of the stars. */
function onSky(along: number, off: number, tilt: number): Place {
  const x = Math.cos(off) * Math.cos(along);
  const y = Math.cos(tilt) * Math.cos(off) * Math.sin(along) - Math.sin(tilt) * Math.sin(off);
  const z = Math.sin(tilt) * Math.cos(off) * Math.sin(along) + Math.cos(tilt) * Math.sin(off);
  return { ra: Math.atan2(y, x), dec: Math.asin(z) };
}

/** Direction in local space: x east, y up, -z north. */
function toLocal({ ra, dec }: Place, timeUtc: number, lat: number, lon: number): Vec3 {
  const hour = skyTurn(timeUtc, lon) - ra;
  return {
    x: -Math.cos(dec) * Math.sin(hour),
    y: Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hour),
    z: -(Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(hour)),
  };
}

/** Direction to the sun in local space, good to about 0.02 degrees. The air bends it a little more. */
export function sunDirection(timeUtc: number, lat: number, lon: number): Vec3 {
  const d = days(timeUtc);
  const mean = (280.46 + 0.9856474 * d) * DEG;
  const orbit = (357.528 + 0.9856003 * d) * DEG;
  const along = mean + (1.915 * Math.sin(orbit) + 0.02 * Math.sin(2 * orbit)) * DEG;
  return toLocal(onSky(along, 0, tiltOf(d)), timeUtc, lat, lon);
}

/** Direction to the moon in local space, good to about 0.3 degrees, as seen from the ground. */
export function moonDirection(timeUtc: number, lat: number, lon: number): Vec3 {
  const d = days(timeUtc);
  const c = d / 36525;
  const wave = (size: number, start: number, speed: number) =>
    size * Math.sin((start + speed * c) * DEG);
  const along =
    218.32 +
    481267.881 * c +
    wave(6.29, 135, 477198.87) +
    wave(-1.27, 259.3, -413335.36) +
    wave(0.66, 235.7, 890534.22) +
    wave(0.21, 269.9, 954397.74) +
    wave(-0.19, 357.5, 35999.05) +
    wave(-0.11, 186.5, 966404.03);
  const off =
    wave(5.13, 93.3, 483202.02) +
    wave(0.28, 228.2, 960400.89) +
    wave(-0.28, 318.3, 6003.15) +
    wave(-0.17, 217.6, -407332.21);
  const v = toLocal(onSky(along * DEG, off * DEG, tiltOf(d)), timeUtc, lat, lon);
  // The moon is so near that it stands up to a degree lower than from the middle of the earth.
  const near = Math.sin((0.9508 + 0.0518 * Math.cos((135 + 477198.87 * c) * DEG)) * DEG);
  return unit({ x: v.x, y: v.y - near, z: v.z });
}

/** Lifts a direction as the air does: half a degree at the horizon, nothing overhead. */
export function bent(v: Vec3): Vec3 {
  const up = Math.asin(Math.max(-1, Math.min(1, v.y))) / DEG;
  // Far below the horizon nothing is seen, and the formula ends there.
  const h = Math.max(up, -1.5);
  const lift = (1.02 / 60 / Math.tan((h + 10.3 / (h + 5.11)) * DEG)) * DEG;
  const fade = Math.max(0, Math.min(1, (up + 6) / 4.5));
  const e = up * DEG + lift * fade;
  const flat = Math.hypot(v.x, v.z) || 1;
  return { x: (v.x / flat) * Math.cos(e), y: Math.sin(e), z: (v.z / flat) * Math.cos(e) };
}

/** Light of the moon against the full moon, from the angle between sun and moon on the sky. */
export function moonShare(sun: Vec3, moon: Vec3): number {
  const apart = Math.acos(
    Math.max(-1, Math.min(1, sun.x * moon.x + sun.y * moon.y + sun.z * moon.z)),
  );
  const phase = 180 - apart / DEG;
  return 10 ** (-0.4 * (0.026 * phase + 4e-9 * phase ** 4));
}

/**
 * Turns directions on the grid of the stars (x to the spring point, z to the north pole of the sky) into
 * local space. Nine numbers, row by row.
 */
export function starsToLocal(timeUtc: number, lat: number, lon: number): number[] {
  const t = skyTurn(timeUtc, lon);
  const [st, ct, sl, cl] = [Math.sin(t), Math.cos(t), Math.sin(lat), Math.cos(lat)];
  return [-st, ct, 0, cl * ct, cl * st, sl, sl * ct, sl * st, -cl];
}

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}
