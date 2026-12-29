import type { StationList } from '../../sim/nav/stations.ts';

/**
 * Radio stations of each region, from the data of the FAA (public domain). For simulation only, not
 * for real navigation. Written by scripts/pipeline/stations.py.
 */
export const STATIONS: Record<string, () => Promise<StationList>> = {
  bay: () => import('./bay.json').then((m) => m.default),
};
