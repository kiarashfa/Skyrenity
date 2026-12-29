/** Latitude and longitude in degrees, height in m, as the station files hold them. */
export type Spot = readonly number[];

/** A radio beacon that says on which side of it an aircraft is. */
export interface Vor {
  id: string;
  name: string;
  khz: number;
  at: Spot;
  /** What the station takes for north, degrees to the right of true north. */
  variation: number;
  /** How far it is meant to reach, nautical miles. */
  reachNm: number;
  /** It also answers how far away it is. */
  dme: boolean;
}

/** A landing system: a beam along the runway, most with a second one for the way down. */
export interface Ils {
  id: string;
  airport: string;
  runway: string;
  khz: number;
  at: Spot;
  /** True direction of a landing aircraft, and the angle from the middle to a full needle, degrees. */
  course: number;
  half: number;
  /** The beam can be used behind the antenna as well. */
  back: boolean;
  glide?: { at: Spot; angle: number };
  dme?: Spot;
}

export interface AirportSpot {
  id: string;
  name: string;
  at: Spot;
  runways: { names: string[]; ends: number[][]; feet: number }[];
}

/** Everything that sends in one region, and its airports. */
export interface StationList {
  vors: Vor[];
  ils: Ils[];
  airports: AirportSpot[];
}

export const NO_STATIONS: StationList = { vors: [], ils: [], airports: [] };
