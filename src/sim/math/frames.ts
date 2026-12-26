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

/**
 * Writes the nine numbers that turn body axes into local space: three rows (east, up, south) of
 * three columns (forward, right, down). For code that converts many vectors with one attitude.
 */
export function bodyMatrix(q: Quat, out: Float64Array): void {
  const f = bodyToLocal(q, { x: 1, y: 0, z: 0 });
  const r = bodyToLocal(q, { x: 0, y: 1, z: 0 });
  const d = bodyToLocal(q, { x: 0, y: 0, z: 1 });
  out[0] = f.x;
  out[1] = r.x;
  out[2] = d.x;
  out[3] = f.y;
  out[4] = r.y;
  out[5] = d.y;
  out[6] = f.z;
  out[7] = r.z;
  out[8] = d.z;
}

/** Turns an attitude by body rates (roll right, pitch up, yaw right, in rad/s) over a time. */
export function turn(q: Quat, roll: number, pitch: number, yaw: number, dt: number): Quat {
  const rate = Math.hypot(roll, pitch, yaw);
  if (rate * dt < 1e-12) return q;
  const s = Math.sin((rate * dt) / 2) / rate;
  const n = multiply(q, {
    x: pitch * s,
    y: -yaw * s,
    z: -roll * s,
    w: Math.cos((rate * dt) / 2),
  });
  const k = 1 / Math.hypot(n.x, n.y, n.z, n.w);
  return { x: n.x * k, y: n.y * k, z: n.z * k, w: n.w * k };
}

/** Heading from 0 to a full circle, pitch and bank. Straight up or down, heading takes the bank. */
export function quatToAttitude(q: Quat): Attitude {
  const f = bodyToLocal(q, { x: 1, y: 0, z: 0 });
  const r = bodyToLocal(q, { x: 0, y: 1, z: 0 });
  const d = bodyToLocal(q, { x: 0, y: 0, z: 1 });
  const pitch = Math.asin(Math.max(-1, Math.min(1, f.y)));
  if (Math.abs(f.y) > 0.99999) {
    return { heading: Math.atan2(r.z, r.x), pitch, bank: 0 };
  }
  const heading = Math.atan2(f.x, -f.z);
  return {
    heading: heading < 0 ? heading + 2 * Math.PI : heading,
    pitch,
    bank: Math.atan2(-r.y, -d.y),
  };
}

/** An attitude between two that lie close together. */
export function mixQuat(a: Quat, b: Quat, t: number): Quat {
  const s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -t : t;
  const r = 1 - t;
  const q = {
    x: a.x * r + b.x * s,
    y: a.y * r + b.y * s,
    z: a.z * r + b.z * s,
    w: a.w * r + b.w * s,
  };
  const k = 1 / Math.hypot(q.x, q.y, q.z, q.w);
  return { x: q.x * k, y: q.y * k, z: q.z * k, w: q.w * k };
}
