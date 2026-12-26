import { expect, it } from 'vitest';
import { climbRate } from './measure.ts';

/** Within a share of the handbook figure. */
const near = (value: number, book: number, share: number, what: string) => {
  expect(value, what).toBeGreaterThan(book * (1 - share));
  expect(value, what).toBeLessThan(book * (1 + share));
};

it('climbs like the handbook', () => {
  near(climbRate(0, 79), 840, 0.1, 'sea level');
  near(climbRate(4000, 76), 635, 0.1, '4,000 ft');
  near(climbRate(8000, 72), 430, 0.1, '8,000 ft');
});

it('reaches its service ceiling', () => {
  // The height where 100 ft/min are left, from two heights around it.
  const [a, b] = [13500, 15500];
  const [low, high] = [climbRate(a, 66), climbRate(b, 64)];
  near(a + ((low - 100) / (low - high)) * (b - a), 14600, 0.1, 'ceiling');
});
