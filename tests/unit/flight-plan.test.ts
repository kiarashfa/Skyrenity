import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  findSpots,
  minutesOf,
  readPlan,
  runwayOf,
  runwaysOf,
  SPOTS,
  spotOf,
  startOf,
  wayBetween,
  windOn,
} from '../../src/app/flight-plan.ts';
import { STARTS } from '../../src/app/start-places.ts';
import { REGION, REGION_FILES } from '../../src/data/map/index.ts';
import { DEG } from '../../src/sim/math/geo.ts';
import { latToV } from '../../src/sim/math/mercator.ts';

const WEST = { from: 300, kt: 12 };
const meters = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat)) * 6_371_000;

describe('the airports of the map', () => {
  it('lie inside the region, each with a sharper picture', () => {
    expect(REGION.airports).toHaveLength(12);
    for (const a of REGION.airports) {
      expect(a.lon * DEG).toBeGreaterThan(REGION.west);
      expect(a.lon * DEG).toBeLessThan(REGION.east);
      expect(latToV(a.lat * DEG)).toBeGreaterThan(REGION.south);
      expect(latToV(a.lat * DEG)).toBeLessThan(REGION.north);
      expect(existsSync(`public/${REGION_FILES}${a.ident.toLowerCase()}.avif`)).toBe(true);
    }
  });

  it('have runways whose directions fit their names and that are as long as published', () => {
    const north = 13.1;
    for (const e of REGION.airports.flatMap((a) => a.runways.flatMap((r) => r.ends))) {
      const off = (((e.course - north - parseInt(e.name) * 10) % 360) + 540) % 360;
      expect(Math.abs(off - 180), e.name).toBeLessThan(12);
    }
    const long = (id: string) => spotOf(id)!.airport!.runways[0]!.lengthFt;
    expect(long('KSFO')).toBe(11_870);
    expect(long('KSQL')).toBe(2620);
  });
});

describe('a start', () => {
  it('on a runway lies where the measured ones do', () => {
    for (const [from, runway, known] of [
      ['KSQL', '30', 'sanCarlos'],
      ['KHAF', '30', 'halfMoonBay'],
    ] as const) {
      const s = startOf({ from, runway, to: null, final: null }, WEST);
      expect(meters(s.at, STARTS[known].at)).toBeLessThan(40);
      expect(Math.abs(s.heading - STARTS[known].heading)).toBeLessThan(0.3 * DEG);
      expect(s.flying).toBeNull();
    }
  });

  it('takes the longest runway into the wind, unless one is chosen', () => {
    const plan = { from: 'KSQL', runway: null, to: null, final: null };
    expect(runwayOf(plan, WEST)!.name).toBe('30');
    expect(runwayOf(plan, { from: 130, kt: 12 })!.name).toBe('12');
    expect(runwayOf({ ...plan, runway: '12' }, WEST)!.name).toBe('12');
    const oakland = runwaysOf(spotOf('KOAK')!.airport!, WEST);
    expect(oakland[0]!.name).toBe('30');
    expect(oakland).toHaveLength(8);
  });

  it('in the air keeps its speed', () => {
    const s = startOf({ from: 'final', runway: null, to: null, final: null }, WEST);
    expect(s).toBe(STARTS.final);
    for (const p of SPOTS.filter((x) => !x.airport)) {
      expect(
        startOf({ from: p.id, runway: null, to: null, final: null }, WEST).flying,
      ).not.toBeNull();
    }
  });
});

describe('a flight plan', () => {
  it('knows way, wind and time', () => {
    const { nm, course } = wayBetween(spotOf('KSFO')!, spotOf('KOAK')!);
    expect(nm).toBeGreaterThan(9);
    expect(nm).toBeLessThan(11);
    expect(course).toBeGreaterThan(40);
    expect(course).toBeLessThan(55);
    expect(windOn(WEST, 300).ahead).toBeCloseTo(12);
    expect(windOn(WEST, 120).ahead).toBeCloseTo(-12);
    expect(windOn(WEST, 30).across).toBeCloseTo(12);
    const [a, b] = [spotOf('KSJC')!, spotOf('KAPC')!];
    expect(minutesOf(a, b, WEST)).toBeGreaterThan(minutesOf(b, a, WEST));
  });

  it('finds places by name and code', () => {
    expect(findSpots('sql')[0]!.name).toBe('San Carlos');
    expect(findSpots('KAPC')[0]!.name).toBe('Napa');
    expect(findSpots('oak')[0]!.id).toBe('KOAK');
    expect(findSpots('gate')[0]!.id).toBe('gate');
    expect(findSpots('zzz')).toEqual([]);
    expect(findSpots(' ')).toEqual([]);
  });

  it('is read from storage with care', () => {
    expect(readPlan(null)).toEqual({ from: 'gate', runway: null, to: null, final: null });
    expect(readPlan({ from: 'KSFO', runway: '28R', to: 'KOAK' })).toEqual({
      ...{ from: 'KSFO', runway: '28R', to: 'KOAK', final: null },
    });
    expect(readPlan({ from: 'KSFO', runway: '7', to: 'KSFO' })).toEqual({
      ...{ from: 'KSFO', runway: null, to: null, final: null },
    });
    expect(readPlan({ from: 5, to: 'gate' })).toEqual({
      from: 'gate',
      runway: null,
      to: null,
      final: null,
    });
  });
});
