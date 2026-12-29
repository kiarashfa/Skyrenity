import { DEG, type Geo, geoDeg } from '../sim/math/geo.ts';

/** Measured starts on runways, and those in the air. */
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
    // On a path of three degrees that crosses the edge of the pavement at about 65 ft.
    at: geoDeg(37.594, -122.312, 250),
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
