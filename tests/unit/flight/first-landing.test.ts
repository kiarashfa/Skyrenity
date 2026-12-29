import { expect, it } from 'vitest';
import { STARTS } from '../../../src/app/starts.ts';
import { beginner } from './beginner.ts';
import { FT } from './pilot.ts';

it.each([
  ['KSFO', '28R', 'final', 'assisted', 15],
  ['KSFO', '28R', 'final', 'assisted', 30],
  ['KSFO', '28R', 'final', 'relaxed', 25],
  ['KHAF', '30', 'coast', 'assisted', 12],
  ['KHAF', '30', 'coast', 'assisted', 20],
  ['KHAF', '30', 'coast', 'relaxed', 30],
] as const)(
  'a first landing at %s, runway %s, from "%s" with %s help, begun at %i ft',
  (airport, runway, place, help, flareFt) => {
    const { model, landed, stop, strip } = beginner(
      airport,
      runway,
      { help, flareFt },
      STARTS[place],
    );
    expect(model.struck).toBeNull();
    expect(landed).toHaveLength(1);
    const { landing } = landed[0]!;
    expect([landing.airport, landing.runway]).toEqual([airport, runway]);
    // 500 ft/min is firm; the legs take more.
    expect(landing.sink).toBeLessThan(2.54);
    expect(landing.past).toBeGreaterThan(50);
    expect(Math.abs(landing.side) / FT).toBeLessThan(20);
    expect(stop).toBeLessThan(strip.length);
  },
);
