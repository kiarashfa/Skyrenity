import { EARTH_A, type Geo } from '../math/geo.ts';
import type { Surface } from './air.ts';

/** Height and length of the waves in the ground, m, from long to short. */
type Waves = readonly (readonly [height: number, length: number])[];

const PAVED: Waves = [
  [0.008, 17],
  [0.004, 5],
  [0.0017, 1.7],
];
const GRASS: Waves = [
  [0.026, 9],
  [0.018, 3.1],
  [0.008, 1.2],
];
const WAVES: Record<Surface, Waves> = {
  asphalt: PAVED,
  concrete: PAVED,
  gravel: GRASS,
  grass: GRASS,
  sand: GRASS,
  snow: PAVED,
  ice: PAVED,
  water: [],
};

/** A number from -1 to 1 that always belongs to the same corner of the grid. */
function corner(x: number, y: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) / 2147483648;
}

function wave(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j];
  const [a, b] = [u * u * (3 - 2 * u), v * v * (3 - 2 * v)];
  const near = corner(i, j) * (1 - a) + corner(i + 1, j) * a;
  const next = corner(i, j + 1) * (1 - a) + corner(i + 1, j + 1) * a;
  return near * (1 - b) + next * b;
}

/**
 * Small unevenness of the ground under a wheel, m: too fine for any map, but felt in the seat. The
 * same place is always the same. Runways are not flat either.
 */
export function bumps(p: Geo, surface: Surface): number {
  // Any fixed scale will do: the pattern only has to stay where it is.
  const north = p.lat * EARTH_A;
  const east = p.lon * EARTH_A * 0.8;
  let height = 0;
  for (const [size, length] of WAVES[surface]) {
    height += size * wave(east / length + 31 * length, north / length);
  }
  return height;
}
