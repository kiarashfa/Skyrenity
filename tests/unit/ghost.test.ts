import { describe, expect, it } from 'vitest';
import { Ghost, type GhostPoint } from '../../src/game/ghost.ts';
import { DEG, EARTH_A, geoDeg } from '../../src/sim/math/geo.ts';

/** Six minutes with turns to both sides, once around the compass, down to the ground. */
function run(seconds: number, from = 0): GhostPoint[] {
  const out: GhostPoint[] = [];
  const at = geoDeg(37.6, -122.4, 900);
  let heading = 350 * DEG;
  for (let t = 0; t <= seconds; t += 0.25) {
    const bank = 25 * DEG * Math.sin(t / 17);
    heading += ((9.81 * Math.tan(bank)) / 50) * 0.25;
    at.lat += (50 * 0.25 * Math.cos(heading)) / EARTH_A;
    at.lon += (50 * 0.25 * Math.sin(heading)) / (EARTH_A * Math.cos(at.lat));
    at.height = Math.max(3, 900 - t * 2.5);
    out.push({
      ...{ t: t + from, at: { ...at }, bank, pitch: 2 * DEG, flaps: t > 200 ? 0.5 : 0 },
      heading: heading % (2 * Math.PI),
    });
  }
  return out;
}

const off = (a: GhostPoint, b: GhostPoint) =>
  Math.hypot(
    (a.at.lat - b.at.lat) * EARTH_A,
    (a.at.lon - b.at.lon) * EARTH_A * Math.cos(a.at.lat),
    a.at.height - b.at.height,
  );
const round = (a: number) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));

describe('a ghost', () => {
  it('flies the recorded way, also after it was written and read', () => {
    const way = run(360);
    const g = Ghost.read(Ghost.of(way)!.bytes())!;
    for (const p of way) {
      const q = g.at(p.t)!;
      expect(off(p, q)).toBeLessThan(0.9);
      expect(round(p.heading - q.heading)).toBeLessThan(3 * DEG);
      expect(round(p.bank - q.bank)).toBeLessThan(3 * DEG);
    }
    expect(g.at(300)!.flaps).toBeCloseTo(0.5, 5);
  });

  it('takes little room', () => {
    expect(Ghost.of(run(360))!.bytes().length).toBeLessThan(2600);
  });

  it('moves smoothly between the moments that were kept', () => {
    const g = Ghost.of(run(120))!;
    let before = g.at(10)!;
    for (let t = 10 + 1 / 60; t < 100; t += 1 / 60) {
      const now = g.at(t)!;
      expect(off(before, now) * 60).toBeGreaterThan(45);
      expect(off(before, now) * 60).toBeLessThan(55);
      before = now;
    }
  });

  it('begins when its run began, and stays where it ended', () => {
    const g = Ghost.of(run(60, 30))!;
    expect(g.at(29)).toBeNull();
    expect(g.at(30.5)).not.toBeNull();
    expect(g.at(500)!.at).toEqual(g.at(g.end)!.at);
    expect(Ghost.of(run(0))).toBeNull();
  });

  it('does not trust what it reads', () => {
    const good = Ghost.of(run(60))!.bytes();
    expect(Ghost.read(good.slice(0, 80))).toBeNull();
    expect(Ghost.read(new Uint8Array())).toBeNull();
    expect(Ghost.read(Uint8Array.from([9, ...good.slice(1)]))).toBeNull();
    expect(Ghost.read(Uint8Array.from([...good, 0]))).toBeNull();
    // Whatever is in there: no error, no endless work, and only places on this planet.
    let seed = 1;
    for (let n = 0; n < 300; n++) {
      const bad = Uint8Array.from(good, (b) => {
        seed = (seed * 48271) % 2147483647;
        return seed % 40 === 0 ? seed % 256 : b;
      });
      bad[0] = 1;
      const p = Ghost.read(bad)?.at(5);
      if (p) expect(Object.values(p.at).every(Number.isFinite)).toBe(true);
    }
  });
});
