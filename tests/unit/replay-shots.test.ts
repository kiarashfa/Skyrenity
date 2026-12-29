import { describe, expect, it } from 'vitest';
import {
  between,
  directed,
  fromStand,
  fromWing,
  lookAt,
  type Path,
  REPLAY_CAMERAS,
  standFor,
} from '../../src/camera/replay-shots.ts';
import { attitudeToQuat, rotate } from '../../src/sim/math/frames.ts';
import { DEG, type Geo, geoDeg } from '../../src/sim/math/geo.ts';

const start = geoDeg(37.6, -122.4, 300);
/** Straight north at 45 m/s. */
const path: Path = {
  at: (t) => ({ ...start, lat: start.lat + (45 * t) / 6.378e6 }),
  ground: () => 20,
  ...{ from: 0, to: 120 },
};
const ahead = (eye: Geo, look: Parameters<typeof rotate>[0], to: Geo) => {
  const v = rotate(look, { x: 0, y: 0, z: -1 });
  const d = between(eye, to);
  const far = Math.hypot(d.x, d.y, d.z);
  return (v.x * d.x + v.y * d.y + v.z * d.z) / far;
};

describe('cameras of a replay', () => {
  it('look where they should', () => {
    const eye = geoDeg(37.61, -122.39, 100);
    expect(ahead(eye, lookAt(eye, start), start)).toBeCloseTo(1, 4);
  });

  it('stand beside the way, never in the ground, and keep the aircraft in the picture', () => {
    for (const kind of ['flyby', 'ground'] as const) {
      for (let t = 0; t < 119; t += 0.5) {
        const stand = standFor(t, kind, path);
        expect(t).toBeGreaterThanOrEqual(stand.from);
        expect(t).toBeLessThan(stand.to);
        expect(stand.eye.height).toBeGreaterThan(21);
        const at = path.at(t);
        const shot = fromStand(stand, at, t, kind);
        const off = Math.acos(Math.min(1, ahead(shot.eye, shot.look, at)));
        expect(off, `${kind} at ${t}`).toBeLessThan(shot.angle * 0.2);
        const d = between(shot.eye, at);
        expect(Math.hypot(d.x, d.y, d.z)).toBeGreaterThan(8);
      }
    }
  });

  it('stand at the same place for the same time, also when one goes back', () => {
    const first = standFor(33, 'flyby', path);
    standFor(80, 'flyby', path);
    expect(standFor(33.4, 'flyby', path)).toEqual(first);
  });

  it('sit on the wing and lean with it', () => {
    const level = fromWing(start, attitudeToQuat({ heading: 0, pitch: 0, bank: 0 }));
    expect(between(start, level.eye).x).toBeLessThan(-3);
    const right = rotate(level.look, { x: 1, y: 0, z: 0 });
    expect(Math.abs(right.y)).toBeLessThan(0.02);
    const turned = fromWing(start, attitudeToQuat({ heading: 0, pitch: 0, bank: 30 * DEG }));
    const leaning = rotate(turned.look, { x: 1, y: 0, z: 0 });
    expect(Math.abs(leaning.y)).toBeLessThan(0.55);
  });

  it('change by themselves with the director', () => {
    const seen = new Set(Array.from({ length: 60 }, (_, t) => directed('director', t)));
    expect(seen.size).toBe(REPLAY_CAMERAS.length - 1);
    expect(directed('wing', 5)).toBe('wing');
  });
});

describe('the stand on the ground', () => {
  it('sees a high aircraft at a slant', () => {
    const at = (t: number) => geoDeg(37.6 + t * 0.0004, -122.4, 520);
    const stand = standFor(10, 'ground', { at, from: 0, to: 60, ground: () => 0 });
    const d = between(stand.eye, at(stand.from + 10));
    expect(Math.atan2(d.y, Math.hypot(d.x, d.z)) / DEG).toBeLessThan(45);
    expect(stand.eye.height).toBe(2);
  });
});
