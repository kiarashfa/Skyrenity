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

/** The view from the seat points down a little, to hold the panel and the horizon, rad. */
export const SEAT_VIEW = 0.24;
const STILL = { offset: { x: 0, y: 0, z: 0 }, nod: 0, tilt: 0 };

/**
 * Height of the picture as an angle, rad. From the seat it depends on the shape of the window: the
 * whole panel should fit from side to side. `zoom` above one brings things closer.
 */
export function pictureAngle(inside: boolean, aspect: number, zoom: number): number {
  const half = inside ? Math.max(0.49, Math.min(0.8, 1.08 / aspect)) : 0.49;
  return 2 * Math.atan(half / zoom);
}

/**
 * From the pilot's seat. `eye` is where the eyes are from the center of mass, in body axes; `sway` is
 * what the head does on its own.
 */
export function cockpitCamera(
  at: Geo,
  body: Quat,
  eye: Vec3,
  look: { x: number; y: number },
  sway: { offset: Vec3; nod: number; tilt: number } = STILL,
): CameraPose {
  const { offset: o, nod, tilt } = sway;
  const pitch = look.y - SEAT_VIEW + nod;
  const head = attitudeToQuat({ heading: -look.x, pitch, bank: tilt });
  const place = { x: eye.x + o.x, y: eye.y + o.y, z: eye.z + o.z };
  return { eye: shifted(at, bodyToLocal(body, place)), look: combine(body, head) };
}

/** Seconds until the camera has mostly followed a turn, and a change of the nose. */
const FOLLOW = { heading: 0.32, pitch: 0.5 };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Behind and above the aircraft, nearly level with the horizon. It follows a little late, so that
 * the aircraft is seen to turn and to raise its nose. Dragging swings it around.
 */
export class ChaseCamera {
  private heading = 0;
  private pitch = 0;

  /** `dt` is the time since the last picture, or null when the camera jumps. */
  pose(
    at: Geo,
    a: Attitude,
    look: { x: number; y: number },
    /** Height of the ground at a place: the camera stays above it. */
    ground: (g: Geo) => number,
    dt: number | null,
    /** A small turn of the camera itself. */
    shake: Quat | null = null,
  ): CameraPose {
    const share = (time: number) => (dt === null ? 1 : 1 - Math.exp(-dt / time));
    this.heading += wrap(a.heading - this.heading) * share(FOLLOW.heading);
    this.pitch += (a.pitch - this.pitch) * share(FOLLOW.pitch);
    const q = attitudeToQuat({
      heading: this.heading - look.x,
      pitch: -0.1 + this.pitch * 0.35 + look.y,
      bank: a.bank * 0.12,
    });
    const eye = shifted(at, rotate(q, { x: 0, y: 1.5, z: 12.5 }));
    eye.height = Math.max(eye.height, ground(eye) + 0.6);
    return { eye, look: shake ? combine(q, shake) : q };
  }
}

const combine = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
