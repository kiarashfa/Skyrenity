import { describe, expect, it } from 'vitest';
import { approachTo, STRIPS } from '../../src/app/flight-plan.ts';
import {
  type Entry,
  flightsOf,
  type Flight,
  join,
  newId,
  readEntry,
} from '../../src/game/logbook.ts';
import { type Rule, RuleRun, shareOf } from '../../src/game/rules.ts';
import { fromStrip, onStrip, pathAbove, stripAhead } from '../../src/game/runways.ts';
import { DEG } from '../../src/sim/math/geo.ts';

describe('rules', () => {
  const turn: Rule = {
    all: [
      { measure: 'heightFt', is: '>', value: 500 },
      { measure: 'bankDeg', is: 'between', value: [25, 35], holdSeconds: 10 },
    ],
  };

  it('want a measure held without a break', () => {
    const run = new RuleRun(turn);
    for (let t = 0; t < 9; t++) expect(run.step({ heightFt: 900, bankDeg: 30 }, 1)).toBe(false);
    expect(run.step({ heightFt: 900, bankDeg: 20 }, 1)).toBe(false);
    for (let t = 0; t < 9; t++) expect(run.step({ heightFt: 900, bankDeg: 28 }, 1)).toBe(false);
    expect(run.share).toBeGreaterThan(0.9);
    expect(run.step({ heightFt: 400, bankDeg: 28 }, 1)).toBe(false);
    expect(run.step({ heightFt: 600, bankDeg: 28 }, 1)).toBe(true);
  });

  it('can come in an order', () => {
    const run = new RuleRun({
      inOrder: [
        { measure: 'heightFt', is: '>', value: 1000 },
        {
          any: [
            { measure: 'gate', is: '>', value: 0 },
            { measure: 'ring', is: '>', value: 0 },
          ],
        },
      ],
    });
    expect(run.step({ heightFt: 900, ring: 1 }, 1)).toBe(false);
    expect(run.step({ heightFt: 1100, ring: 0 }, 1)).toBe(false);
    expect(run.share).toBe(0.5);
    // What does not exist now is no zero.
    expect(run.step({ heightFt: 100 }, 1)).toBe(false);
    expect(run.step({ heightFt: 100, ring: 1 }, 1)).toBe(true);
    expect(run.step({ heightFt: 0 }, 1)).toBe(true);
  });

  it('tell how much of a time was good', () => {
    const list = [1, 2, 3, 4].map((v) => ({ v }));
    expect(shareOf({ measure: 'v', is: '>', value: 1 }, list)).toBe(0.75);
    expect(shareOf({ measure: 'v', is: '>', value: 1 }, [])).toBe(0);
  });
});

describe('runways', () => {
  const strip = STRIPS.find((s) => s.airport === 'KHAF' && s.name === '30')!;

  it('begin at the threshold and end with the pavement', () => {
    expect(STRIPS).toHaveLength(54);
    for (const s of STRIPS) {
      expect(s.length).toBeGreaterThan(600);
      const other = STRIPS.filter((o) => o.airport === s.airport);
      // The far end of one direction is the near end of another, but for what is displaced.
      const end = fromStrip(s, { past: s.length, side: 0, above: 0 });
      expect(other.some((o) => Math.abs(onStrip(o, end).past) < 900)).toBe(true);
    }
  });

  it('turn places into way, side and height, and back', () => {
    const at = { past: -2500, side: 40, above: 130 };
    const back = onStrip(strip, fromStrip(strip, at));
    for (const k of ['past', 'side', 'above'] as const) expect(back[k]).toBeCloseTo(at[k], 2);
  });

  it('are found by whoever lands on them, and by nobody else', () => {
    for (const s of STRIPS) {
      const { at, heading } = approachTo(s);
      expect(stripAhead(STRIPS, at, heading), `${s.airport} ${s.name}`).toBe(s);
      expect(stripAhead(STRIPS, at, heading + 90 * DEG)).not.toBe(s);
      expect(onStrip(s, at).above).toBeCloseTo(pathAbove(-3400, s.length), 1);
    }
  });
});

describe('the logbook', () => {
  const flight = (id: string, written: number, more: Partial<Flight> = {}): Flight => ({
    ...{ id, version: 1, began: written - 1000, written, aircraft: 'x', from: 'KSFO' },
    ...{
      runway: null,
      air: false,
      to: null,
      hour: 0,
      sky: 'fair',
      help: 'real',
      seconds: 60,
      aloft: 50,
    },
    ...{ night: 0, meters: 1, highest: 1, fastest: 1, fuel: 1, landings: [], end: 'landed' },
    ...more,
  });

  it('joins two copies without losing a flight', () => {
    const a = [flight('a', 1), flight('b', 2, { seconds: 10 })];
    const b: Entry[] = [flight('b', 5, { seconds: 90 }), flight('c', 3)];
    const both = join(a, b);
    expect(both).toEqual(join(b, a));
    expect(join(both, a, b)).toEqual(both);
    expect(flightsOf(both).map((f) => f.id)).toEqual(['b', 'c', 'a']);
    expect(flightsOf(both)[0]!.seconds).toBe(90);
  });

  it('does not bring back what was removed', () => {
    const gone: Entry = { id: 'a', removed: 9 };
    // Even when the other copy has written the flight later.
    for (const c of [join([gone], [flight('a', 50)]), join([flight('a', 50)], [gone])]) {
      expect(c).toEqual([gone]);
      expect(flightsOf(c)).toEqual([]);
    }
  });

  it('reads only what is an entry', () => {
    const f = flight('a', 1);
    expect(readEntry(JSON.parse(JSON.stringify(f)))).toEqual(f);
    expect(readEntry({ id: 'a', removed: 3 })).toEqual({ id: 'a', removed: 3 });
    for (const wrong of [
      null,
      5,
      {},
      { ...f, id: '' },
      { ...f, version: 2 },
      { ...f, seconds: 'x' },
    ]) {
      expect(readEntry(wrong)).toBeNull();
    }
  });

  it('gives each flight a name of its own', () => {
    const ids = Array.from({ length: 500 }, () =>
      newId((n) => crypto.getRandomValues(new Uint8Array(n))),
    );
    expect(new Set(ids).size).toBe(500);
    expect(ids[0]).toMatch(/^[0-9a-z]{18}$/);
  });
});
