import { describe, expect, it } from 'vitest';
import { levelSpeed } from './measure.ts';

describe('level flight', () => {
  // Height in ft, rpm, intake in inHg (40 means full throttle), true airspeed in knots.
  it.each([
    ['top speed', 0, 2700, 40, 139],
    ['75% at 10,000 ft', 10000, 2700, 20.5, 130],
    ['74% at 4,000 ft', 4000, 2400, 23, 123],
    ['61% at 4,000 ft', 4000, 2200, 21, 112],
    ['57% at 6,000 ft', 6000, 2100, 20, 109],
    ['71% at 8,000 ft', 8000, 2500, 21, 125],
  ] as const)('%s', (_, height, rpm, intake, book) => {
    const { ktas } = levelSpeed(height, rpm, intake);
    expect(Math.abs(ktas / book - 1)).toBeLessThan(0.05);
  });
});
