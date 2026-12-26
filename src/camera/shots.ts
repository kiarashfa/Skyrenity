import { type Attitude, attitudeToQuat, type Quat, rotate } from '../sim/math/frames.ts';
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

export function cockpitCamera(at: Geo, a: Attitude, look: { x: number; y: number }): CameraPose {
  const body = attitudeToQuat(a);
  const head = attitudeToQuat({ heading: -look.x, pitch: look.y - 0.06, bank: 0 });
  return { eye: at, look: combine(body, head) };
}

/** Behind and above the aircraft, level with the horizon. Dragging swings it around. */
export function chaseCamera(at: Geo, a: Attitude, look: { x: number; y: number }): CameraPose {
  const direction = { heading: a.heading - look.x, pitch: -0.1 + look.y, bank: a.bank * 0.12 };
  const q = attitudeToQuat(direction);
  return { eye: shifted(at, rotate(q, { x: 0, y: 1.6, z: 15 })), look: q };
}

const combine = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
