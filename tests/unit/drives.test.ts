import { describe, expect, it } from 'vitest';
import { Drive, type Spot, waysTo } from '../../src/world/drives.ts';

let seed = 5;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const anywhere = (): Spot => ({
  x: random() * 60 - 30,
  y: random() * 60 - 30,
  turn: random() * 7 - 3.5,
});
const apart = (a: Spot, b: Spot) =>
  Math.hypot(a.x - b.x, a.y - b.y) + Math.abs(Math.sin((a.turn - b.turn) / 2)) * 10;

describe('ways of vehicles', () => {
  it('all end where they should', () => {
    let many = 0;
    for (let k = 0; k < 400; k++) {
      const [a, b] = [anywhere(), anywhere()];
      const all = waysTo(a, b, 5);
      expect(all.length).toBeGreaterThan(1);
      let last = 0;
      for (const pieces of all) {
        const d = new Drive(a, pieces, 5);
        expect(apart(d.end, b)).toBeLessThan(1e-6);
        expect(d.long).toBeGreaterThanOrEqual(last - 1e-9);
        last = d.long;
        many++;
      }
    }
    expect(many).toBeGreaterThan(1500);
  });

  it('go on without a jump, stop before going back, and end at rest', () => {
    const a = { x: 0, y: 0, turn: 0 };
    const d = new Drive(
      a,
      [
        { bend: 0, long: 12 },
        { bend: 1, long: 8, back: true },
        { bend: 0, long: 10 },
      ],
      6,
    );
    let last = d.at(d.after(0).way);
    let slowest = 9;
    let fastest = 0;
    for (let t = 0.05; t <= d.seconds + 1; t += 0.05) {
      const now = d.at(d.after(t).way);
      const speed = Math.hypot(now.x - last.x, now.y - last.y) / 0.05;
      expect(speed).toBeLessThan(5);
      fastest = Math.max(fastest, speed);
      if (t > 4 && t < d.seconds - 2) slowest = Math.min(slowest, speed);
      last = now;
    }
    expect(fastest).toBeGreaterThan(2);
    expect(slowest).toBeLessThan(0.3);
    expect(apart(last, d.end)).toBeLessThan(1e-9);
    // The wheels rolled 12 ahead, 8 back and 10 ahead.
    expect(d.after(99).rolled).toBeCloseTo(14, 9);
  });

  it('go straight on before the beginning, where carts are pulled along', () => {
    const d = new Drive({ x: 5, y: 5, turn: Math.PI / 2 }, [{ bend: -1, long: 6 }], 5);
    expect(d.at(-4)).toEqual({ x: 5, y: expect.closeTo(1, 9), turn: Math.PI / 2 });
    const p = d.at(d.long + 2);
    expect(Math.hypot(p.x - d.end.x, p.y - d.end.y)).toBeCloseTo(2, 9);
  });
});
