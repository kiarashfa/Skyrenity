import { attitudeToQuat, mixQuat, type Quat } from '../sim/math/frames.ts';
import { DEG, type Geo } from '../sim/math/geo.ts';
import { type CameraPose, shifted } from './shots.ts';

const EARTH = 6_378_137;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const share = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, x: number) => {
  const t = share((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const softer = (x: number) => {
  const t = share(x);
  return t * t * t * (t * (6 * t - 15) + 10);
};
/** The short way from one direction to another, degrees. */
const turnTo = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/** A camera that looks at a point: direction and how far down in degrees, `fov` is the height of the picture. */
export interface Sight {
  lat: number;
  lon: number;
  h: number;
  dist: number;
  turn: number;
  tilt: number;
  fov: number;
}

/** The first picture of the site: low before the Golden Gate at dawn. The films there follow these numbers. */
const HOME: Sight = (() => {
  const [lat, lon, h, turn, tilt, dist] = [37.8135, -122.512, 240, 64, 1.5, 3600];
  const level = Math.cos(tilt * DEG) * dist;
  return {
    lat: lat + (Math.cos(turn * DEG) * level) / EARTH / DEG,
    lon: lon + (Math.sin(turn * DEG) * level) / (EARTH * Math.cos(lat * DEG)) / DEG,
    h: h - Math.sin(tilt * DEG) * dist,
    ...{ dist, turn, tilt, fov: 44 },
  };
})();

/** Seconds of the way from the first picture up to the map. */
export const RISE = 3.6;

export function riseAt(t: number): Sight {
  const e = softer(t / RISE);
  return {
    ...HOME,
    h: mix(HOME.h, 0, e),
    dist: Math.exp(mix(Math.log(HOME.dist), Math.log(30_000), e)),
    turn: HOME.turn + turnTo(HOME.turn, 20) * e,
    tilt: mix(HOME.tilt, 54, softer((t / RISE) * 1.08)),
    fov: mix(HOME.fov, 32, e),
  };
}

/** From the map down to the aircraft: seconds, first distance, and between which the pictures change over, m. */
export const FALL = { seconds: 8.5, from: 30_000, to: 17.5, join: [12_500, 6500] as const };
/** From here on the aircraft flies, s. */
export const FALL_FLIES = 6.4;

/** Share of the map in the picture at a distance. */
export const mapShare = (dist: number): number => {
  const [high, low] = FALL.join.map(Math.log) as [number, number];
  return share((Math.log(dist) - low) / (high - low));
};

/** Where the camera looks from after `t` seconds; `heading` of the aircraft in degrees. */
export function fallAt(t: number, heading: number): Omit<Sight, 'lat' | 'lon' | 'h'> {
  const u = share(t / FALL.seconds);
  const e = u < 0.5 ? 0.5 * (2 * u) ** 1.7 : 1 - 0.5 * (2 - 2 * u) ** 2.6;
  const begin = { turn: 8, tilt: 60, fov: 32 };
  return {
    dist: Math.exp(mix(Math.log(FALL.from), Math.log(FALL.to), e)),
    turn: begin.turn + turnTo(begin.turn, heading) * smooth(0.05, 1, e),
    tilt: mix(begin.tilt, 11, smooth(0.12, 0.98, e)),
    fov: mix(begin.fov, 52, smooth(0.2, 1, e)),
  };
}

/** The same as a camera in the world, which ends exactly as the one behind the aircraft. */
export function fallPose(
  t: number,
  at: Geo,
  heading: number,
  chase: CameraPose,
  angle: number,
): CameraPose & { angle: number } {
  const s = fallAt(t, heading / DEG);
  const [turn, tilt] = [s.turn * DEG, s.tilt * DEG];
  const level = Math.cos(tilt) * s.dist;
  const eye = shifted(at, {
    x: -Math.sin(turn) * level,
    y: Math.sin(tilt) * s.dist,
    z: Math.cos(turn) * level,
  });
  const look: Quat = attitudeToQuat({ heading: turn, pitch: -tilt, bank: 0 });
  const k = smooth(0.62, 1, t / FALL.seconds);
  return {
    eye: {
      lat: mix(eye.lat, chase.eye.lat, k),
      lon: mix(eye.lon, chase.eye.lon, k),
      height: mix(eye.height, chase.eye.height, k),
    },
    look: mixQuat(look, chase.look, k),
    angle: mix(s.fov * DEG, angle, k),
  };
}
