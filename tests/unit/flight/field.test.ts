import { describe, expect, it } from 'vitest';
import { field, landing, takeoff } from './measure.ts';

const near = (value: number, book: number, what: string) =>
  expect(Math.abs(value / book - 1), `${what}: ${value.toFixed(0)} for ${book}`).toBeLessThan(0.1);

// Heights in ft, degrees above standard, ground roll and distance over 50 ft in ft.
describe('short field', () => {
  it.each([
    [0, 0, 750, 1400],
    [4000, 12.9, 1115, 2125],
  ] as const)('takeoff at %i ft', (height, warmer, roll, over50) => {
    const t = takeoff(field(height, warmer));
    near(t.roll, roll, 'ground roll');
    near(t.over50, over50, 'over 50 ft');
  });

  it.each([
    [0, 0, 600, 1220],
    [4000, 12.9, 705, 1375],
  ] as const)('landing at %i ft', (height, warmer, roll, over50) => {
    const l = landing(field(height, warmer));
    near(l.roll, roll, 'ground roll');
    near(l.over50, over50, 'over 50 ft');
    expect(l.sink).toBeLessThan(2);
    expect(l.struck).toBeNull();
  });
});
