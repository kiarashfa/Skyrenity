import { describe, expect, it } from 'vitest';
import { angleOf, LENSES, PhotoCamera } from '../../src/app/photo.ts';
import { between, lookAt } from '../../src/camera/replay-shots.ts';
import { DEG, geoDeg } from '../../src/sim/math/geo.ts';

const craft = geoDeg(37.6, -122.4, 300);
const eye = geoDeg(37.6002, -122.4, 302);
const still = { ahead: 0, right: 0, up: 0, turn: 0, nod: 0, wheel: 0, fast: false };
const far = (c: PhotoCamera) => {
  const d = between(craft, c.pose().eye);
  return Math.hypot(d.x, d.y, d.z);
};
const camera = () => new PhotoCamera({ eye, look: lookAt(eye, craft) }, 50 * DEG);

describe('the camera of a photographer', () => {
  it('begins with the picture that was there', () => {
    const c = camera();
    expect(c.pose().angle).toBeCloseTo(50 * DEG, 6);
    expect(c.pose().eye).toEqual(eye);
    expect(angleOf(c.state.lens)).toBeCloseTo(50 * DEG, 6);
  });

  it('goes where it looks, faster with Shift, but not away from the flight', () => {
    const c = camera();
    const before = far(c);
    c.move({ ...still, ahead: 1 }, 0.5, craft, () => 0);
    expect(before - far(c)).toBeCloseTo(4.5, 0);
    for (let k = 0; k < 400; k++) c.move({ ...still, ahead: -1, fast: true }, 1, craft, () => 0);
    expect(far(c)).toBeGreaterThan(2800);
    expect(far(c)).toBeLessThan(3000);
  });

  it('stays above the ground', () => {
    const c = camera();
    for (let k = 0; k < 100; k++) c.move({ ...still, up: -1 }, 1, craft, () => 280);
    expect(c.pose().eye.height).toBeCloseTo(280.35, 5);
  });

  it('has lenses with ends, and long ones turn slowly', () => {
    const c = camera();
    c.move({ ...still, wheel: 500 }, 0.1, craft, () => 0);
    expect(c.state.lens).toBe(LENSES.long);
    const [a, turned] = [c.pose().look, camera()];
    c.move({ ...still, turn: 0.1 }, 0.1, craft, () => 0);
    turned.state.lens = LENSES.short;
    const b = turned.pose().look;
    turned.move({ ...still, turn: 0.1 }, 0.1, craft, () => 0);
    const way = (p: typeof a, q: typeof a) =>
      1 - Math.abs(p.x * q.x + p.y * q.y + p.z * q.z + p.w * q.w);
    expect(way(a, c.pose().look)).toBeLessThan(way(b, turned.pose().look) / 10);
  });

  it('is sharp at the aircraft until somebody sets a distance', () => {
    const c = camera();
    expect(c.sharp(craft, 50)).toBeNull();
    c.state.blur = 0.5;
    expect(c.sharp(craft, 50)!.meters).toBeCloseTo(far(c), 6);
    expect(c.sharp(craft, 50)!.depth).toBeGreaterThan(5);
    c.state.focus = 800;
    expect(c.sharp(craft, 50)!.meters).toBe(800);
  });
});
