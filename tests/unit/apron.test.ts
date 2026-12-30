import { describe, expect, it } from 'vitest';
import { loadWays } from '../../src/data/traffic.ts';
import {
  apronOf,
  BLACK,
  OIL,
  RED,
  rounded,
  RUBBER,
  STROKE,
  YELLOW,
} from '../../src/traffic/apron.ts';
import { type Point, Ways } from '../../src/traffic/ways.ts';

const fields = (await loadWays()).map((f) => new Ways(f));
interface Line {
  a: Point;
  b: Point;
  half: number;
  ink: number;
}
const linesOf = (ways: Ways): Line[] => {
  const { strokes: s } = apronOf(ways);
  return Array.from({ length: s.length / STROKE }, (_, k) => {
    const [ax, ay, bx, by, half, ink] = s.subarray(k * STROKE, k * STROKE + 6);
    return { a: [ax!, ay!], b: [bx!, by!], half: half!, ink: ink! };
  });
};
const cross = (p: Point, q: Point, r: Point) =>
  (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
/** Whether two lines cross with some meters to spare on both sides of each. */
const cuts = (m: Line, n: Line) =>
  cross(m.a, m.b, n.a) * cross(m.a, m.b, n.b) < -4 &&
  cross(n.a, n.b, m.a) * cross(n.a, n.b, m.b) < -4;

describe('the ground of the airports', () => {
  it('has lines at every airport, all in their place', () => {
    for (const ways of fields) {
      const all = linesOf(ways);
      expect(all.length, ways.ident).toBeGreaterThan(300);
      for (const l of all) {
        expect(Number.isFinite(l.a[0] + l.a[1] + l.b[0] + l.b[1]), ways.ident).toBe(true);
        expect(l.half).toBeGreaterThan(0);
        expect(l.ink).toBeGreaterThanOrEqual(BLACK);
        expect(l.ink).toBeLessThanOrEqual(RUBBER);
      }
    }
  });

  it('has no taxi line on a runway', () => {
    for (const ways of fields) {
      const yellow = linesOf(ways).filter((l) => l.ink === YELLOW);
      for (let k = 0; k < ways.ends.length; k += 2) {
        const e = ways.ends[k]!;
        const on = yellow.filter(({ a, b }) => {
          const [dx, dy] = [(a[0] + b[0]) / 2 - e.from[0], (a[1] + b[1]) / 2 - e.from[1]];
          const s = dx * e.way[0] + dy * e.way[1];
          const t = dy * e.way[0] - dx * e.way[1];
          return s > 2 && s < e.length - 2 && Math.abs(t) < e.width / 2 - 2;
        });
        expect(on, `${ways.ident} ${e.name}`).toHaveLength(0);
      }
    }
  });

  it('gives each gate a red line and a name', () => {
    const ways = fields.find((w) => w.ident === 'KSFO')!;
    const all = linesOf(ways);
    const near = (l: Line, x: number, y: number) => Math.hypot(l.a[0] - x, l.a[1] - y) < 45;
    for (const s of ways.stands.filter((q) => q.name && q.place > 2)) {
      expect(all.filter((l) => l.ink === RED && near(l, s.x, s.y)).length, s.name).toBeGreaterThan(
        9,
      );
      expect(all.some((l) => l.ink === OIL && near(l, s.x, s.y))).toBe(true);
    }
    // Neighbors hardly ever cross: where the map has two gates in one place.
    const red = all.filter((l) => l.ink === RED);
    let crossings = 0;
    for (let i = 0; i < red.length; i++)
      for (let k = i + 1; k < red.length; k++) if (cuts(red[i]!, red[k]!)) crossings++;
    expect(crossings / red.length).toBeLessThan(0.25);
  });

  it('bends lines without leaving their points', () => {
    const points: Point[] = [
      [0, 0],
      [20, 0],
      [34, 6],
      [40, 20],
      [40, 60],
    ];
    const curve = rounded(points);
    for (const p of points)
      expect(Math.min(...curve.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])))).toBeLessThan(
        1e-9,
      );
    // No step in direction is large any more, and nothing swings far out.
    for (let k = 2; k < curve.length; k++) {
      const [a, b, c] = [curve[k - 2]!, curve[k - 1]!, curve[k]!];
      const turn = Math.atan2(
        cross(a, b, c),
        (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]),
      );
      expect(Math.abs(turn)).toBeLessThan(0.35);
      expect(c[0]).toBeLessThan(42);
      expect(c[1]).toBeGreaterThan(-2);
    }
  });
});
