import { describe, expect, it } from 'vitest';
import { loadTerminals } from '../../src/data/terminals/index.ts';
import { loadWays } from '../../src/data/traffic.ts';
import { Ways } from '../../src/traffic/ways.ts';
import {
  type Corner,
  corners,
  floorsOf,
  PARAPET,
  SERVICE,
  signAt,
  wallsOf,
  wider,
} from '../../src/world/terminals.ts';

const fields = await loadTerminals();
const ways = (await loadWays()).map((f) => new Ways(f));
const area = (p: readonly Corner[]) =>
  p.reduce((sum, [x, y], k) => {
    const [u, v] = p[(k + 1) % p.length]!;
    return sum + (x * v - u * y) / 2;
  }, 0);
const inside = (p: readonly Corner[], [x, y]: Corner) => {
  let odd = false;
  p.forEach(([ax, ay], k) => {
    const [bx, by] = p[(k + 1) % p.length]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  });
  return odd;
};

describe('the terminals', () => {
  it('stand at the three large airports, each in its own style', () => {
    expect(fields.map((f) => f.ident)).toEqual(['KSFO', 'KOAK', 'KSJC']);
    for (const f of fields) {
      expect(f.halls.length, f.ident).toBeGreaterThan(1);
      // No airport has only one kind.
      expect(new Set(f.halls.map((h) => h.style)).size, f.ident).toBeGreaterThan(1);
      const at = ways.find((w) => w.ident === f.ident)!.at;
      expect(f.at).toEqual([at.latDeg, at.lonDeg, at.headingDeg].map((v) => expect.closeTo(v, 4)));
    }
    expect(new Set(fields.flatMap((f) => f.halls.map((h) => h.style))).size).toBe(3);
  });

  it('have outlines that run to the left, and floors of a usual height', () => {
    for (const h of fields.flatMap((f) => f.halls)) {
      const ring = corners(h.ring);
      expect(area(ring), h.name).toBeGreaterThan(2000);
      const { count, high } = floorsOf(h);
      expect(count).toBeGreaterThanOrEqual(1);
      expect(high, h.name).toBeGreaterThan(3.3);
      expect(high, h.name).toBeLessThan(6.6);
      expect(h.floor + SERVICE + count * high + PARAPET).toBeCloseTo(h.top, 6);
      expect(h.foot).toBeLessThan(h.floor);
    }
  });

  it('have walls that look outward', () => {
    for (const h of fields.flatMap((f) => f.halls)) {
      const ring = corners(h.ring);
      for (const w of wallsOf(ring)) {
        const middle: Corner = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
        expect(inside(ring, [middle[0] - w.out[0] * 0.05, middle[1] - w.out[1] * 0.05])).toBe(true);
        expect(inside(ring, [middle[0] + w.out[0] * 0.05, middle[1] + w.out[1] * 0.05])).toBe(
          false,
        );
      }
      expect(area(wider(ring, 2.7))).toBeGreaterThan(area(ring));
    }
  });

  it('carry a sign for nearly every gate, in front of its aircraft', () => {
    for (const f of fields) {
      const halls = f.halls.map((h) => ({ walls: wallsOf(corners(h.ring)) }));
      const gates = ways
        .find((w) => w.ident === f.ident)!
        .stands.map((s, stand) => ({ ...s, stand }))
        .filter((s) => s.name && s.place > 2)
        // The map also has stands far from any terminal, and some inside of buildings.
        .filter((s) => !f.halls.some((h) => inside(corners(h.ring), [s.x, s.y])))
        .filter((s) =>
          f.halls.some((h) => corners(h.ring).some(([x, y]) => Math.hypot(x - s.x, y - s.y) < 55)),
        );
      let hung = 0;
      for (const g of gates) {
        const sign = signAt(g, halls);
        if (!sign) continue;
        hung++;
        const [dx, dy] = [sign.at[0] - g.x, sign.at[1] - g.y];
        expect(Math.hypot(dx, dy), g.name).toBeLessThan(75);
        // It looks at the aircraft.
        expect(dx * sign.out[0] + dy * sign.out[1], g.name).toBeLessThan(0);
      }
      expect(hung / gates.length, f.ident).toBeGreaterThan(0.9);
      expect(hung, f.ident).toBeGreaterThan(15);
    }
  });
});
