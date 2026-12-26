import type { Vec3 } from './geo.ts';

/** Rotation as a unit quaternion. */
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Heading clockwise from north, pitch up, bank to the right, all in radians. */
export interface Attitude {
  heading: number;
  pitch: number;
  bank: number;
}

const multiply = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

const about = (axis: 'x' | 'y' | 'z', angle: number): Quat => {
  const q: Quat = { x: 0, y: 0, z: 0, w: Math.cos(angle / 2) };
  q[axis] = Math.sin(angle / 2);
  return q;
};

/**
 * Turns view axes (x right, y up, -z ahead) into local space (x east, y up, -z north).
 * With all angles at zero the view looks level to the north.
 */
export function attitudeToQuat(a: Attitude): Quat {
  return multiply(multiply(about('y', -a.heading), about('x', a.pitch)), about('z', -a.bank));
}

export function rotate(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}

/** Body axes (x forward, y right, z down) to local space. The only place that swaps these axes. */
export const bodyToLocal = (q: Quat, v: Vec3): Vec3 => rotate(q, { x: v.y, y: -v.z, z: -v.x });
export const localToBody = (q: Quat, v: Vec3): Vec3 => {
  const r = rotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, v);
  return { x: -r.z, y: r.x, z: -r.y };
};
