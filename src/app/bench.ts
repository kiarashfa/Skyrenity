import type { Attitude } from '../sim/math/frames.ts';
import { DEG, type Geo, geoDeg } from '../sim/math/geo.ts';
import type { SkyKind } from '../world/weather.ts';

/** Where an aircraft is and how it lies in the air. */
export interface Pose {
  at: Geo;
  attitude: Attitude;
}

export interface BenchScene {
  timeUtc: number;
  inside: boolean;
  /** Kind of sky, fair without it. */
  sky?: SkyKind;
  /** Where the aircraft is after some seconds. The same on every run. */
  at(t: number): Pose;
}

const line = (
  lat: number,
  lon: number,
  height: number,
  headingDeg: number,
  speed: number,
  climb: number,
  turnDeg = 0,
  pitchDeg = 0,
) => {
  return (t: number): Pose => {
    const at = geoDeg(lat, lon, height + climb * t);
    const h = (headingDeg + turnDeg * t) * DEG;
    // Position along a slow turn, from its middle direction.
    const mid = (headingDeg + (turnDeg * t) / 2) * DEG;
    at.lat += (speed * t * Math.cos(mid)) / 6.371e6;
    at.lon += (speed * t * Math.sin(mid)) / (6.371e6 * Math.cos(at.lat));
    const bank = Math.atan((speed * turnDeg * DEG) / 9.81);
    return { at, attitude: { heading: h, pitch: pitchDeg * DEG, bank } };
  };
};

const NOON = Date.UTC(2026, 5, 21, 19, 40);
const NIGHT = Date.UTC(2026, 5, 22, 5, 30);

const FINAL = line(37.5985, -122.3225, 172, 298, 34, -1.8, 0, -1);

export const SCENES: Record<string, BenchScene> = {
  'bay-high': { timeUtc: NOON, inside: false, at: line(37.735, -122.375, 914, 318, 60, 0, 1.2) },
  // Fifty feet above the fields south of Half Moon Bay airport.
  'ground-low': {
    timeUtc: NOON,
    inside: false,
    at: line(37.4925, -122.4775, 33, 317, 45, 0),
  },
  // Two hundred feet above the ocean, toward the Golden Gate.
  'water-low': { timeUtc: NOON, inside: false, at: line(37.785, -122.57, 60, 62, 45, 0) },
  // Nine hundred feet above San Francisco, toward downtown.
  'city-low': { timeUtc: NOON, inside: false, at: line(37.7735, -122.455, 275, 62, 55, 0, 0.4) },
  // Twenty feet above the grass beside the runway of Half Moon Bay.
  'grass-low': { timeUtc: NOON, inside: false, at: line(37.5092, -122.4965, 27, 318, 40, 0) },
  // Over the gates of San Francisco airport, a hundred feet up.
  'gate-busy': {
    timeUtc: NOON,
    inside: false,
    at: line(37.61714, -122.37844, 38, 276, 28, 0, 0, -4),
  },
  // Three hundred feet above the piers of San Francisco, toward the Bay Bridge.
  'harbor-low': { timeUtc: NOON, inside: false, at: line(37.8125, -122.418, 90, 118, 50, 0) },
  // A hundred and fifty feet above the parking lots of Oakland's airport, full of cars.
  'cars-low': { timeUtc: NOON, inside: false, at: line(37.7215, -122.2115, 200, 45, 40, 0) },
  // Four hundred feet above the redwoods west of Woodside.
  'woods-low': { timeUtc: NOON, inside: false, at: line(37.43, -122.33, 700, 130, 50, 0) },
  'cockpit-final': { timeUtc: NOON, inside: true, at: FINAL },
  // The same approach two hours after sunset, with moon and stars.
  'night-final': { timeUtc: NIGHT, inside: true, at: FINAL },
  // Over the city at the same hour, toward downtown.
  'night-city': { timeUtc: NIGHT, inside: false, at: line(37.7735, -122.455, 275, 62, 55, 0, 0.4) },
  // Over the lit aprons of San Francisco airport.
  'night-gate': {
    timeUtc: NIGHT,
    inside: false,
    at: line(37.61714, -122.37844, 38, 276, 28, 0, 0, -4),
  },
  // Three thousand feet above the Bay: the lamps of all towns around it.
  'night-high': { timeUtc: NIGHT, inside: false, at: line(37.735, -122.375, 914, 318, 60, 0, 1.2) },
  // In and out of the clouds of a broken sky.
  'in-cloud': {
    timeUtc: NOON,
    inside: true,
    sky: 'broken',
    at: line(37.72, -122.4, 1420, 330, 55, 0, 0.6),
  },
  // Close above their tops.
  'cloud-tops': {
    timeUtc: NOON,
    inside: false,
    sky: 'broken',
    at: line(37.72, -122.4, 1950, 330, 55, 0, 0.6, -3),
  },
  // Over the city under a closed sky.
  'gray-city': {
    timeUtc: NOON,
    inside: false,
    sky: 'overcast',
    at: line(37.7735, -122.455, 275, 62, 55, 0, 0.4),
  },
  // The approach again: in rain, over wet ground, behind wet windows.
  'rain-final': { timeUtc: NOON, inside: true, sky: 'rain', at: FINAL },
  // The same at night: lamps mirrored in the wet runway.
  'night-rain': { timeUtc: NIGHT, inside: true, sky: 'rain', at: FINAL },
  // Over the city in a thunderstorm.
  'storm-city': {
    timeUtc: NOON,
    inside: false,
    sky: 'storm',
    at: line(37.7735, -122.455, 275, 62, 55, 0, 0.4),
  },
  // From the ocean over the morning fog toward the Golden Gate.
  'fog-gate': {
    timeUtc: Date.UTC(2026, 5, 21, 14, 30),
    inside: false,
    sky: 'fog',
    at: line(37.79, -122.56, 330, 62, 50, 0, 0, -3),
  },
  // Over the redwoods in snow.
  'snow-woods': {
    timeUtc: NOON,
    inside: false,
    sky: 'snow',
    at: line(37.43, -122.33, 700, 130, 50, 0),
  },
  // Over the Bay toward the city, just after sunset.
  'dusk-high': {
    timeUtc: Date.UTC(2026, 5, 22, 3, 50),
    inside: false,
    at: line(37.735, -122.375, 914, 300, 60, 0, 1.2),
  },
};

export interface Spread {
  median: number;
  p95: number;
}

export interface BenchReport {
  scene: string;
  chip: string;
  mode: string;
  level: number;
  seconds: number;
  pixels: number;
  size: string;
  fps: number;
  frameMs: Spread & { worst: number };
  over50ms: number;
  mainMs: Spread;
  gpuMs: Spread;
  parts: Record<string, Spread>;
  draws: number;
  triangles: number;
  tiles: number;
  gpuMemoryMB: number;
  heapMB: number | null;
  loadedMB: number;
  tileWorkMs: number;
  address: string;
}

export function spread(values: number[]): Spread {
  if (!values.length) return { median: 0, p95: 0 };
  const s = values.toSorted((a, b) => a - b);
  const at = (q: number) => +s[Math.min(s.length - 1, Math.floor(q * s.length))]!.toFixed(2);
  return { median: at(0.5), p95: at(0.95) };
}
