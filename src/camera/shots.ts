import {
  type Attitude,
  attitudeToQuat,
  bodyToLocal,
  type Quat,
  rotate,
} from '../sim/math/frames.ts';
import { EARTH_A, type Geo, type Vec3 } from '../sim/math/geo.ts';

/** A place shifted by meters in local axes. Good over the short distances cameras use. */
export const shifted = (g: Geo, by: Vec3): Geo => ({
  lat: g.lat - by.z / EARTH_A,
  lon: g.lon + by.x / (EARTH_A * Math.cos(g.lat)),
  height: g.height + by.y,
});

export interface CameraPose {
  eye: Geo;
  look: Quat;
}

/** From the pilot's seat. `eye` is where the eyes are from the center of mass, in body axes. */
export function cockpitCamera(
  at: Geo,
  body: Quat,
  eye: Vec3,
  look: { x: number; y: number },
): CameraPose {
  const head = attitudeToQuat({ heading: -look.x, pitch: look.y - 0.06, bank: 0 });
  return { eye: shifted(at, bodyToLocal(body, eye)), look: combine(body, head) };
}

/** Behind and above the aircraft, level with the horizon. Dragging swings it around. */
export function chaseCamera(
  at: Geo,
  a: Attitude,
  look: { x: number; y: number },
  /** Height of the ground at a place: the camera stays above it. */
  ground: (g: Geo) => number,
): CameraPose {
  const direction = { heading: a.heading - look.x, pitch: -0.1 + look.y, bank: a.bank * 0.12 };
  const q = attitudeToQuat(direction);
  const eye = shifted(at, rotate(q, { x: 0, y: 1.6, z: 15 }));
  eye.height = Math.max(eye.height, ground(eye) + 1);
  return { eye, look: q };
}

const combine = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
