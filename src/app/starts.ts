import { cessna177b } from '../data/aircraft/cessna-177b.ts';
import type { AircraftData, LoadItem } from '../sim/flight/aircraft.ts';
import { DEG, type Geo, geoDeg } from '../sim/math/geo.ts';

export type StartPlace =
  'runway' | 'sanCarlos' | 'halfMoonBay' | 'bay' | 'gate' | 'final' | 'coast';

export interface Start {
  at: Geo;
  heading: number;
  /** Calibrated airspeed and rate of climb in m/s, or null to begin standing on the ground. */
  flying: { calibrated: number; climb: number; flaps: number } | null;
}

export const STARTS: Record<StartPlace, Start> = {
  runway: { at: geoDeg(37.614038, -122.358343, 4), heading: 297.81 * DEG, flying: null },
  // On the center lines of runways 30, a few meters behind the edge.
  sanCarlos: { at: geoDeg(37.509267, -122.246597, 2), heading: 317.98 * DEG, flying: null },
  halfMoonBay: { at: geoDeg(37.508499, -122.49537, 10), heading: 316.93 * DEG, flying: null },
  bay: {
    at: geoDeg(37.72, -122.365, 914),
    heading: 318 * DEG,
    flying: { calibrated: 55, climb: 0, flaps: 0 },
  },
  gate: {
    at: geoDeg(37.785, -122.535, 520),
    heading: 52 * DEG,
    flying: { calibrated: 52, climb: 0, flaps: 0 },
  },
  final: {
    at: geoDeg(37.594, -122.312, 230),
    heading: 298 * DEG,
    flying: { calibrated: 36, climb: -1.9, flaps: 0.5 },
  },
  // Four kilometers out, on a path of three degrees to the landing threshold.
  coast: {
    at: geoDeg(37.482297, -122.464643, 233),
    heading: 316.93 * DEG,
    flying: { calibrated: 36, climb: -1.9, flaps: 0.5 },
  },
};

export const AIRCRAFT: AircraftData = cessna177b;

/** Two people in front and both tanks three quarters full. */
export const LOAD: LoadItem[] = [
  ['pilot', 80],
  ['copilot', 70],
  ['fuelLeft', 50],
  ['fuelRight', 50],
].map(([place, kg]) => ({ kg: kg as number, at: AIRCRAFT.mass.places[place as string]!.at }));
