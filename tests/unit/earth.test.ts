import { describe, expect, it } from 'vitest';
import { attitudeToQuat, bodyToLocal, localToBody } from '../../src/sim/math/frames.ts';
import { DEG, geoDeg, LocalFrame } from '../../src/sim/math/geo.ts';
import { GroundMap } from '../../src/sim/math/ground-map.ts';
import { latToV, tileSpan, tileU, tileV, vToLat } from '../../src/sim/math/mercator.ts';

const anchors = [geoDeg(37.62, -122.38), geoDeg(46.55, 7.98), geoDeg(-33.9, 151.2), geoDeg(0, 0)];

describe('local frame', () => {
  it('returns to the same place', () => {
    for (const a of anchors) {
      const f = new LocalFrame(a);
      for (const [dLat, dLon, h] of [
        [0, 0, 0],
        [0.3, -0.4, 1200],
        [-1.5, 2, 11000],
      ] as const) {
        const g = { lat: a.lat + dLat * DEG, lon: a.lon + dLon * DEG, height: h };
        const back = f.toGeo(f.toLocal(g));
        expect(Math.abs(back.lat - g.lat) * 6.4e6).toBeLessThan(1e-3);
        expect(Math.abs(back.lon - g.lon) * 6.4e6).toBeLessThan(1e-3);
        expect(Math.abs(back.height - g.height)).toBeLessThan(1e-3);
      }
    }
  });

  it('points east, up and north the right way, with the curve of the earth', () => {
    const f = new LocalFrame(geoDeg(37, -122));
    expect(f.toLocal(geoDeg(37, -121.9)).x).toBeGreaterThan(8000);
    expect(f.toLocal(geoDeg(37.1, -122)).z).toBeLessThan(-11000);
    expect(f.toLocal(geoDeg(37, -122, 100)).y).toBeCloseTo(100, 6);
    const far = f.toLocal(geoDeg(37.9, -122));
    expect(far.y / (-(far.z ** 2) / 2 / 6.36e6)).toBeCloseTo(1, 1);
  });
});

describe('ground map', () => {
  it('agrees with the exact conversion', () => {
    for (const a of anchors) {
      const f = new LocalFrame(a);
      const m = new GroundMap(f);
      for (const [km, limit] of [
        [10, 0.01],
        [50, 1],
        [200, 50],
      ] as const) {
        let worst = 0;
        for (let k = 0; k < 16; k++) {
          const d = (km * 1000) / 6.371e6;
          const g = {
            lat: a.lat + d * Math.sin((k * Math.PI) / 8),
            lon: a.lon + (d * Math.cos((k * Math.PI) / 8)) / Math.cos(a.lat),
            height: 500,
          };
          const e = f.toLocal(g);
          const p = m.toLocal(g.lon, latToV(g.lat), g.height);
          worst = Math.max(worst, Math.hypot(e.x - p.x, e.y - p.y, e.z - p.z));
        }
        expect(worst, `${km} km`).toBeLessThan(limit);
      }
    }
  });
});

describe('map tiles', () => {
  it('converts latitude both ways and nests tiles', () => {
    expect(vToLat(latToV(0.7))).toBeCloseTo(0.7, 12);
    expect(tileU(5, 6)).toBeCloseTo(tileU(6, 12), 12);
    expect(tileV(5, 6) - tileSpan(5)).toBeCloseTo(tileV(5, 7), 12);
  });
});

describe('attitude', () => {
  it('turns body axes into local space and back', () => {
    const east = attitudeToQuat({ heading: Math.PI / 2, pitch: 0, bank: 0 });
    expect(bodyToLocal(east, { x: 1, y: 0, z: 0 }).x).toBeCloseTo(1);
    const up = attitudeToQuat({ heading: 0, pitch: 0.2, bank: 0 });
    expect(bodyToLocal(up, { x: 1, y: 0, z: 0 }).y).toBeCloseTo(Math.sin(0.2));
    const right = attitudeToQuat({ heading: 0, pitch: 0, bank: 0.3 });
    expect(bodyToLocal(right, { x: 0, y: 1, z: 0 }).y).toBeCloseTo(-Math.sin(0.3));
    const q = attitudeToQuat({ heading: 1, pitch: -0.4, bank: 0.7 });
    const v = localToBody(q, bodyToLocal(q, { x: 1, y: 2, z: 3 }));
    expect([v.x, v.y, v.z].map((n) => +n.toFixed(9))).toEqual([1, 2, 3]);
  });
});
