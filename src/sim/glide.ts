import type { Attitude } from './math/frames.ts';
import { EARTH_A, type Geo } from './math/geo.ts';

/** Wishes of the pilot, each from -1 to 1. */
export interface GlideInput {
  pitch: number;
  bank: number;
  /** Lift aid: holds the height when 1, sinks like a glider when 0. */
  lift: number;
}

export interface GlideState {
  at: Geo;
  attitude: Attitude;
  speed: number;
}

const G = 9.80665;
const TRIM_SPEED = 46;
const SINK = 1.3;

/**
 * A calm glide: height trades for speed, a bank turns the flight path. It knows no stall and no
 * wind, and it never touches the ground.
 */
export function stepGlide(s: GlideState, input: GlideInput, floor: number, dt: number): void {
  const a = s.attitude;
  a.bank += (input.bank * 0.85 - a.bank) * Math.min(1, dt * 1.6);
  a.pitch += (input.pitch * 0.32 - a.pitch) * Math.min(1, dt * 1.2);
  let climb = Math.sin(a.pitch) * s.speed - SINK * (1 - input.lift);
  s.speed +=
    (-G * Math.sin(a.pitch) * (1 - 0.75 * input.lift) + (TRIM_SPEED - s.speed) * 0.09) * dt;
  s.speed = Math.max(28, Math.min(95, s.speed));
  // Close to the ground the path flattens out.
  const room = s.at.height - floor;
  if (climb < 0) climb *= Math.max(0, Math.min(1, room / 25));
  if (room < 0) s.at.height = floor;
  a.heading += ((G * Math.tan(a.bank)) / s.speed) * dt;
  const level = Math.sqrt(Math.max(1, s.speed ** 2 - climb ** 2));
  s.at.lat += (level * Math.cos(a.heading) * dt) / (EARTH_A + s.at.height);
  s.at.lon += (level * Math.sin(a.heading) * dt) / ((EARTH_A + s.at.height) * Math.cos(s.at.lat));
  s.at.height += climb * dt;
}
