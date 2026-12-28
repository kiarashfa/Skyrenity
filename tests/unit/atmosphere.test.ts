import { describe, expect, it } from 'vitest';
import { looksAt } from '../../src/render/sky.ts';
import { readStars } from '../../src/render/stars.ts';
import { DEG } from '../../src/sim/math/geo.ts';
import { Atmosphere, mistFor, type Rgb } from '../../src/world/atmosphere.ts';

const air = new Atmosphere(mistFor(140));
const bright = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const level = (deg: number) => {
  const m = Math.sin(deg * DEG);
  return bright(air.skyLight(0, m)) + bright(air.sunlight(0, m)) * Math.max(0, m);
};

describe('light of the day', () => {
  it('falls all the way from noon to night and never stops or leaps', () => {
    let last = level(75);
    for (let e = 74.5; e >= -14; e -= 0.5) {
      const now = level(e);
      expect(now).toBeLessThan(last * 1.001);
      // Half a degree takes two to three minutes; the picture may lose a seventh of its brightness.
      const seen = (l: number) => looksAt(l / level(75));
      expect(seen(now)).toBeGreaterThan(seen(last) * 0.86);
      last = now;
    }
  });

  it('has the right strength at sunset and at the end of twilight', () => {
    // Clear noon about 100,000 lux, sunset about 400 to 1,000, six degrees below about 3 to 6.
    expect(level(0) / level(70)).toBeGreaterThan(0.004);
    expect(level(0) / level(70)).toBeLessThan(0.012);
    expect(level(-6) / level(70)).toBeGreaterThan(2e-5);
    expect(level(-6) / level(70)).toBeLessThan(9e-5);
  });

  it('is white at noon, red at the horizon, and blue in the sky after sunset', () => {
    const noon = air.sunlight(0, 1);
    expect(noon[2] / noon[0]).toBeGreaterThan(0.7);
    const low = air.sunlight(0, Math.sin(1 * DEG));
    expect(low[2] / low[0]).toBeLessThan(0.05);
    const overhead = air.sky(0, 1, Math.sin(-5 * DEG), Math.sin(-5 * DEG));
    expect(overhead[2]).toBeGreaterThan(overhead[0] * 1.5);
  });

  it('lasts longer up high', () => {
    const m = Math.sin(-1.5 * DEG);
    expect(bright(air.sunlight(0, m))).toBe(0);
    expect(bright(air.sunlight(4000, m))).toBeGreaterThan(0.01);
  });

  it('gets weaker and the horizon paler in mist', () => {
    const misty = new Atmosphere(mistFor(15));
    const m = Math.sin(30 * DEG);
    expect(bright(misty.sunlight(0, m))).toBeLessThan(bright(air.sunlight(0, m)) * 0.8);
    const paler = (a: Atmosphere) => {
      const c = a.sky(0, 0.03, m, 0);
      return c[0] / c[2];
    };
    expect(paler(misty)).toBeGreaterThan(paler(air));
  });
});

it('eyes keep every hour darker than the one before', () => {
  for (let k = 0; k < 9; k += 0.1) {
    expect(looksAt(10 ** -(k + 0.1))).toBeLessThan(looksAt(10 ** -k));
  }
  expect(looksAt(1)).toBe(1);
  expect(looksAt(1e-8)).toBeGreaterThan(0.02);
});

describe('list of stars', () => {
  it('gives places, brightness and color', () => {
    const v = new DataView(new ArrayBuffer(10));
    v.setUint32(0, 1, true);
    v.setUint16(4, 16384, true);
    v.setInt16(6, 32767 / 2, true);
    v.setUint8(8, 50);
    v.setUint8(9, 110);
    const { places, looks } = readStars(v.buffer);
    expect(places[0]).toBeCloseTo(0, 4);
    expect(places[1]).toBeCloseTo(Math.SQRT1_2, 4);
    expect(places[2]).toBeCloseTo(Math.SQRT1_2, 4);
    expect([...looks]).toEqual([0, expect.closeTo(0.6, 5)]);
  });

  it('refuses a damaged file', () => {
    expect(() => readStars(new ArrayBuffer(9))).toThrow();
  });
});
