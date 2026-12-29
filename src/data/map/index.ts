import bay from './bay.json';

export interface RunwayEnd {
  name: string;
  lat: number;
  lon: number;
  elevationFt: number;
  /** Landings begin this far behind the edge of the pavement. */
  displacedFt: number;
  /** Direction of a takeoff from here, degrees from true north. */
  course: number;
}

export interface Runway {
  lengthFt: number;
  widthFt: number;
  ends: RunwayEnd[];
}

export interface Airport {
  ident: string;
  name: string;
  lat: number;
  lon: number;
  /** The longest first. */
  runways: Runway[];
}

/** A region as the map shows it; edges in radians on the map, east and north grow. */
export interface RegionMap {
  west: number;
  east: number;
  south: number;
  north: number;
  airports: Airport[];
}

/** Written by scripts/pipeline/relief.py from the data of the FAA. Not for real navigation. */
export const REGION: RegionMap = bay;
/** Folder of its pictures on this site. */
export const REGION_FILES = 'map/bay/';
