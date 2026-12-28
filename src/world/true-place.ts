import { type Geo, LocalFrame } from '../sim/math/geo.ts';
import { latToV, vToLat } from '../sim/math/mercator.ts';

/** Radius of the sphere that the map squares are measured on, m. */
export const MAP_RADIUS = 6378137;

/**
 * Files measure places in a square of the map with one scale for the whole square, on a sphere. The earth is
 * flatter than that, and the map grows to the north: toward the edge of a square of 8 km this makes 12 m.
 * Gives a function that turns meters east and south of the middle into true ones.
 */
export function truePlace(middle: Pick<Geo, 'lat'>): (x: number, z: number) => [number, number] {
  const frame = new LocalFrame({ lat: middle.lat, lon: 0, height: 0 });
  const scale = MAP_RADIUS * Math.cos(middle.lat);
  const v = latToV(middle.lat);
  return (x, z) => {
    const p = frame.toLocal({ lat: vToLat(v - z / scale), lon: x / scale, height: 0 });
    return [p.x, p.z];
  };
}

/** Moves places (east and north of the southwestern corner, m) of a square to where they truly are. */
export function settle(points: Float32Array, side: number, middle: Pick<Geo, 'lat'>): void {
  const at = truePlace(middle);
  for (let k = 0; k < points.length; k += 2) {
    const [x, z] = at(points[k]! - side / 2, side / 2 - points[k + 1]!);
    points[k] = side / 2 + x;
    points[k + 1] = side / 2 - z;
  }
}
