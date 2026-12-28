import { describe, expect, it } from 'vitest';
import { DEG, type Vec3 } from '../../src/sim/math/geo.ts';
import { bent, moonDirection, moonShare, starsToLocal, sunDirection } from '../../src/world/sun.ts';

const LAT = 37.77 * DEG;
const LON = -122.42 * DEG;
const up = (v: Vec3) => Math.asin(v.y) / DEG;
const apart = (a: Vec3, b: Vec3) => Math.acos(a.x * b.x + a.y * b.y + a.z * b.z) / DEG;

describe('sun', () => {
  it('rises and sets in San Francisco at the right minute', () => {
    // The upper edge touches the horizon when the bent middle stands a quarter of a degree below it.
    const height = (t: number) => up(bent(sunDirection(t, LAT, LON))) + 0.267;
    const cross = (from: number, to: number) => {
      let [a, b] = [from, to];
      const rising = height(b) > height(a);
      for (let k = 0; k < 40; k++) {
        const m = (a + b) / 2;
        if (height(m) > 0 === rising) b = m;
        else a = m;
      }
      return a;
    };
    const rise = cross(Date.UTC(2026, 5, 21, 11), Date.UTC(2026, 5, 21, 15));
    const set = cross(Date.UTC(2026, 5, 22, 1), Date.UTC(2026, 5, 22, 5));
    // 5:48 in the morning and 8:35 in the evening, local time.
    expect(Math.abs(rise - Date.UTC(2026, 5, 21, 12, 48)) / 60_000).toBeLessThan(2);
    expect(Math.abs(set - Date.UTC(2026, 5, 22, 3, 35)) / 60_000).toBeLessThan(2);
  });

  it('is lifted by half a degree at the horizon and never jumps', () => {
    const at = (deg: number) => ({ x: Math.cos(deg * DEG), y: Math.sin(deg * DEG), z: 0 });
    expect(up(bent(at(-0.55)))).toBeCloseTo(0, 0);
    expect(up(bent(at(60))) - 60).toBeLessThan(0.02);
    for (let e = -12; e < 89; e += 0.05) {
      const step = up(bent(at(e + 0.05))) - up(bent(at(e)));
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(0.15);
    }
  });
});

describe('moon', () => {
  it('stands before the sun in the eclipse of August 2026', () => {
    // Greatest eclipse at 17:46 UTC, 65.2 degrees north, 25.2 degrees west.
    const t = Date.UTC(2026, 7, 12, 17, 46);
    const [lat, lon] = [65.2 * DEG, -25.2 * DEG];
    expect(apart(sunDirection(t, lat, lon), moonDirection(t, lat, lon))).toBeLessThan(0.5);
  });

  it('is full at the end of June 2026 and new in the middle', () => {
    const share = (t: number) => moonShare(sunDirection(t, LAT, LON), moonDirection(t, LAT, LON));
    expect(share(Date.UTC(2026, 5, 30, 0))).toBeGreaterThan(0.8);
    expect(share(Date.UTC(2026, 5, 15, 3))).toBeLessThan(0.001);
    const half = share(Date.UTC(2026, 5, 21, 22));
    expect(half).toBeGreaterThan(0.05);
    expect(half).toBeLessThan(0.15);
  });
});

describe('stars', () => {
  it('turn around the pole, which stands as high as the latitude', () => {
    const pole = (t: number) => {
      const m = starsToLocal(t, LAT, LON);
      return { x: m[2]!, y: m[5]!, z: m[8]! };
    };
    for (const h of [0, 5, 13]) {
      const p = pole(Date.UTC(2026, 5, 21, h));
      expect(up(p)).toBeCloseTo(37.77, 6);
      expect(p.z).toBeLessThan(0);
    }
  });

  it('agree with the way the sun is placed', () => {
    // At the start of spring the sun stands at the spring point.
    const t = Date.UTC(2026, 2, 20, 14, 46);
    const m = starsToLocal(t, LAT, LON);
    expect(apart({ x: m[0]!, y: m[3]!, z: m[6]! }, sunDirection(t, LAT, LON))).toBeLessThan(0.05);
  });
});
