import { DEG, type Vec3 } from '../sim/math/geo.ts';

/** Direction to the sun in local space (x east, y up, -z north), good to about 0.02 degrees. */
export function sunDirection(timeUtc: number, lat: number, lon: number): Vec3 {
  const d = timeUtc / 86_400_000 - 10957.5;
  const mean = (280.46 + 0.9856474 * d) * DEG;
  const orbit = (357.528 + 0.9856003 * d) * DEG;
  const along = mean + (1.915 * Math.sin(orbit) + 0.02 * Math.sin(2 * orbit)) * DEG;
  const tilt = (23.439 - 4e-7 * d) * DEG;
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along));
  const dec = Math.asin(Math.sin(tilt) * Math.sin(along));
  const sidereal = (280.46061837 + 360.98564736629 * d) * DEG;
  const hour = sidereal + lon - ra;
  return {
    x: -Math.cos(dec) * Math.sin(hour),
    y: Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hour),
    z: -(Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(hour)),
  };
}
