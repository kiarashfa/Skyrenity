import { describe, expect, it } from 'vitest';
import { loadWays, TRAFFIC } from '../../src/data/traffic.ts';
import { audit, runField } from './traffic-audit.ts';

const files = await loadWays();

describe('airliners', () => {
  const scenes = [
    ['KSFO', 290, 60],
    ['KSFO', 160, 40],
    ['KOAK', 300, 45],
    ['KSJC', 320, 45],
  ] as const;
  let movements = 0;
  it.each(scenes)('at %s with wind from %i run without a conflict', (ident, from, minutes) => {
    const file = files.find((f) => f.ident === ident)!;
    const run = runField(file, TRAFFIC[ident]!, { from, speed: 6 }, minutes);
    expect(run.schedule.flights.length).toBeGreaterThan(5);
    movements += run.schedule.flights.length;
    expect(audit(run)).toEqual([]);
  });

  it('were looked at for 110 movements', () => expect(movements).toBeGreaterThanOrEqual(110));
});
