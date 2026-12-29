import type { Geo, Vec3 } from '../math/geo.ts';

export const G = 9.80665;
/** Density at sea level on a standard day, kg/m3. */
export const RHO0 = 1.225;
const T0 = 288.15;
export const P0 = 101325;
const LAPSE = 0.0065;
const GAS = 287.053;
const EXPONENT = G / (GAS * LAPSE);
const TROPOPAUSE = 11000;

export interface AirSample {
  temperatureK: number;
  pressurePa: number;
}

/** Water in the air: drops of cloud and rain, g/m3, and how far the air is from its dew point, K. */
export interface Moisture {
  liquid: number;
  spreadK: number;
}

export type Surface =
  'asphalt' | 'concrete' | 'grass' | 'gravel' | 'sand' | 'snow' | 'ice' | 'water';

/** The world as an aircraft meets it. Answers at once, from memory. */
export interface FlightWorld {
  groundHeight(p: Geo): number;
  /** Points away from the ground, in local axes (x east, y up, z south). */
  groundNormal(p: Geo, out: Vec3): void;
  surface(p: Geo): Surface;
  /** Small unevenness under a wheel, m, on top of the ground height. */
  bumps(p: Geo, surface: Surface): number;
  air(p: Geo, out: AirSample): void;
  /** Movement of the air over the ground in m/s, local axes. Differs from place to place. */
  wind(p: Geo, time: number, out: Vec3): void;
  moisture(p: Geo, time: number, out: Moisture): void;
}

/**
 * Standard atmosphere up to 20 km, with the whole column warmer or colder by `offsetK`.
 * The pressure follows the standard day, so heights are pressure altitudes.
 */
export function standardAir(height: number, out: AirSample, offsetK = 0): void {
  const h = Math.min(height, TROPOPAUSE);
  const t = T0 - LAPSE * h;
  let p = P0 * (t / T0) ** EXPONENT;
  if (height > TROPOPAUSE) p *= Math.exp((-G * (height - TROPOPAUSE)) / (GAS * t));
  out.temperatureK = t + offsetK;
  out.pressurePa = p;
}

/** Height at which a standard day has this pressure, m. */
export const pressureHeight = (pa: number): number =>
  (T0 / LAPSE) * (1 - (pa / P0) ** (1 / EXPONENT));

/** Air of a day that is warmer than standard, with its own pressure at sea level. */
export function dayAir(height: number, out: AirSample, warmK: number, seaPa: number): void {
  const more = pressureHeight(seaPa);
  standardAir(height + more, out, warmK);
  // The pressure belongs to another height, the warmth does not.
  if (height < TROPOPAUSE - 500) out.temperatureK += LAPSE * more;
}

export const density = (a: AirSample): number => a.pressurePa / (GAS * a.temperatureK);
export const soundSpeed = (a: AirSample): number => Math.sqrt(1.4 * GAS * a.temperatureK);

/** Flat ground at one height with still, standard air. Every part can be replaced. */
export function flatWorld(change: Partial<FlightWorld> & { height?: number } = {}): FlightWorld {
  const { height = 0, ...rest } = change;
  return {
    groundHeight: () => height,
    groundNormal: (_, out) => {
      out.x = 0;
      out.y = 1;
      out.z = 0;
    },
    surface: () => 'asphalt',
    bumps: () => 0,
    air: (p, out) => standardAir(p.height, out),
    wind: (_, _t, out) => {
      out.x = 0;
      out.y = 0;
      out.z = 0;
    },
    moisture: (_, _t, out) => {
      out.liquid = 0;
      out.spreadK = 15;
    },
    ...rest,
  };
}
