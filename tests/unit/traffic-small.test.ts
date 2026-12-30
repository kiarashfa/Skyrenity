import { describe, expect, it } from 'vitest';
import { loadWays, TRAFFIC } from '../../src/data/traffic.ts';
import { audit, runField } from './traffic-audit.ts';

const files = await loadWays();

describe('small aircraft', () => {
  const scenes = [
    ['KSQL', 310, 60],
    ['KHAF', 130, 60],
    ['KLVK', 250, 60],
    ['KHWD', 290, 60],
    ['KAPC', 200, 60],
    ['KCCR', 20, 60],
    ['KPAO', 320, 60],
    ['KDVO', 140, 60],
  ] as const;
  let movements = 0;
  it.each(scenes)('at %s with wind from %i run without a conflict', (ident, from, minutes) => {
    const file = files.find((f) => f.ident === ident)!;
    const run = runField(file, TRAFFIC[ident]!, { from, speed: 6 }, minutes);
    expect(run.schedule.flights.length).toBeGreaterThan(5);
    movements += run.schedule.flights.length;
    expect(audit(run)).toEqual([]);
  });

  it('were looked at for 90 movements', () => expect(movements).toBeGreaterThanOrEqual(90));
});
