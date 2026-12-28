import type { FlightModel } from '../../../src/sim/flight/model.ts';
import { DEG, type Geo } from '../../../src/sim/math/geo.ts';

export interface Keys {
  pitch: number;
  roll: number;
  yaw: number;
  power: number;
  brake: number;
}

/**
 * Lands with nothing but keys that are down or up, like a person at a keyboard: it looks at height,
 * speed and the runway, and taps. `aim` is the point where the glide path meets the runway.
 */
export function landingKeys(m: FlightModel, throttle: number, aim: Geo, heading: number): Keys {
  const keys: Keys = { pitch: 0, roll: 0, yaw: 0, power: 0, brake: 0 };
  const height = m.heightOverGround - 1.2;
  const north = (aim.lat - m.position.lat) * 6.371e6;
  const east = (aim.lon - m.position.lon) * 6.371e6 * Math.cos(aim.lat);
  const ahead = north * Math.cos(heading) + east * Math.sin(heading);
  const side = east * Math.cos(heading) - north * Math.sin(heading);
  const a = m.euler;

  const track = Math.max(-6, Math.min(6, side * 0.06)) * DEG;
  const down = m.wheels.some((w) => w.onGround);
  // In the air it looks where the aircraft goes, which in a wind is not where the nose points.
  const v = m.velocity;
  const going = down ? a.heading : Math.atan2(v.x, -v.z);
  const off = Math.atan2(Math.sin(going - heading), Math.cos(going - heading));
  if (down) {
    const turn = track - off - 0.5 * m.rates.z;
    const yaw = Math.abs(turn) < 1 * DEG ? 0 : Math.sign(turn);
    return { ...keys, yaw, power: -1, brake: 1 };
  }

  // Down a path of three degrees, then less and less sink close to the ground.
  const high = height - Math.max(0, ahead) * 0.052;
  const path = Math.max(-5, Math.min(0, -0.052 * m.airspeed - 0.12 * high));
  const sink = height > 8 ? path : -0.3 - 0.17 * Math.max(0, height);
  // The nose leads the flight path, so a nose already on its way needs no more pushing.
  const more = 0.7 * ((sink - m.velocity.y) / m.airspeed) - 0.3 * m.rates.y;
  if (more > 0.7 * DEG) keys.pitch = 1;
  else if (more < -0.7 * DEG) keys.pitch = -1;

  const bank = Math.max(-0.2, Math.min(0.2, track - off));
  const lean = bank - a.bank - 0.4 * m.rates.x;
  if (lean > 2 * DEG) keys.roll = 1;
  else if (lean < -2 * DEG) keys.roll = -1;

  const want = height > 2.5 ? Math.max(0.05, Math.min(0.8, 0.32 + 0.05 * (34 - m.calibrated))) : 0;
  if (want - throttle > 0.03) keys.power = 1;
  else if (want - throttle < -0.03) keys.power = -1;
  return keys;
}
