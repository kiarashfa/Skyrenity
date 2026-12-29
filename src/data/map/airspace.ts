import bay from './bay-airspace.json';

/** Air in which controllers separate traffic (B, C, D), or that is restricted (R). */
export interface Airspace {
  name: string;
  kind: 'B' | 'C' | 'D' | 'R';
  /** Floor and ceiling, ft above the sea; 0 is the ground. */
  lowFt: number;
  highFt: number;
  /** Longitudes and latitudes in turn, degrees. */
  ring: number[];
}

/** Written by scripts/pipeline/airspace.py from the data of the FAA. Not for real navigation. */
export const AIRSPACE = bay as Airspace[];
