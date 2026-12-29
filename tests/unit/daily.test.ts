import { describe, expect, it } from 'vitest';
import { planOfTask, prepareTask, weatherOfTask } from '../../src/app/task.ts';
import { CHALLENGES, TASKS } from '../../src/data/challenges.ts';
import {
  type Challenge,
  ChallengeRun,
  clock,
  gatesOf,
  leaderPath,
  medalOf,
} from '../../src/game/challenge.ts';
import { dayKey, dayOf, leftOf, weekKey, weekOf } from '../../src/game/daily.ts';
import { bestOf, type Flight, triedOn } from '../../src/game/logbook.ts';
import { HELP, levelFor } from '../../src/sim/flight/help.ts';
import { DEG, EARTH_A, geoDeg } from '../../src/sim/math/geo.ts';

const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);

describe('the list of challenges', () => {
  it('has twelve in three groups, each put together well', () => {
    expect(CHALLENGES).toHaveLength(12);
    expect(TASKS).toHaveLength(3);
    expect(new Set(CHALLENGES.map((c) => c.id)).size).toBe(12);
    for (const c of CHALLENGES) {
      expect(
        c.score.reduce((n, s) => n + s.points, 0),
        c.id,
      ).toBe(100);
      const [b, s, g] = c.medals;
      expect(0 < b && b < s && s < g && g <= 95, c.id).toBe(true);
      const { start, places } = prepareTask(c);
      expect(Object.values(start.at).every(Number.isFinite), c.id).toBe(true);
      expect(places.gates).toHaveLength(c.gates?.length ?? 0);
      expect(planOfTask(c).from, c.id).toBe(c.from);
    }
  });
  it('allows only weather that the simulator knows', () => {
    for (const c of CHALLENGES) {
      const known = weatherOfTask(c).own;
      for (const key of [...Object.keys(c.own ?? {}), ...Object.keys(c.vary.own)])
        expect(known, `${c.id} ${key}`).toHaveProperty(key);
    }
  });
});

describe('the challenge of the day and of the week', () => {
  it('is the same all day, and another one tomorrow', () => {
    const [morning, night] = [day(2026, 12, 29, 1), day(2026, 12, 29, 23)];
    expect(dayOf(CHALLENGES, morning)).toEqual(dayOf(CHALLENGES, night));
    for (let k = 0; k < 400; k++) {
      const [a, b] = [day(2027, 1, 1 + k), day(2027, 1, 2 + k)];
      expect(dayOf(CHALLENGES, a).challenge.id).not.toBe(dayOf(CHALLENGES, b).challenge.id);
    }
  });
  it('brings every challenge within a few weeks', () => {
    const ids = Array.from({ length: 24 }, (_, k) => dayOf(CHALLENGES, day(2027, 3, 1 + k)));
    expect(new Set(ids.map((d) => d.challenge.id)).size).toBe(12);
  });
  it('counts weeks from Monday, as the calendar does', () => {
    expect(weekKey(day(2026, 12, 29))).toBe('2026-W53');
    expect(weekKey(day(2027, 1, 3))).toBe('2026-W53');
    expect(weekKey(day(2027, 1, 4))).toBe('2027-W01');
    expect(weekKey(day(2025, 12, 29))).toBe('2026-W01');
    const all = [28, 29, 30, 31].map((d) => weekOf(CHALLENGES, day(2026, 12, d)));
    expect(all.every((w) => JSON.stringify(w) === JSON.stringify(all[0]))).toBe(true);
    expect(dayKey(day(2026, 2, 3))).toBe('2026-02-03');
  });
  it('says how long it is still there', () => {
    expect(leftOf('day', day(2026, 12, 29, 15))).toBe('a new one in 9 hours');
    expect(leftOf('day', day(2026, 12, 29, 23))).toBe('a new one within the hour');
    expect(leftOf('week', day(2026, 12, 29))).toBe('until Sunday');
    expect(leftOf('week', day(2027, 1, 3))).toBe('until tonight');
  });
  it('changes only what the challenge allows', () => {
    for (let k = 0; k < 60; k++) {
      const { challenge: c } = dayOf(CHALLENGES, day(2027, 5, 1 + k));
      expect(c.vary.hours).toContain(c.hour);
      for (const [key, [from, to]] of Object.entries(c.vary.own)) {
        expect(c.own![key]).toBeGreaterThanOrEqual(from);
        expect(c.own![key]).toBeLessThanOrEqual(to);
      }
    }
  });
});

describe('a challenge', () => {
  const at = geoDeg(37.6, -122.4, 300);
  const north = (m: number, up = 0) => ({ ...at, lat: at.lat + m / EARTH_A, height: 300 + up });
  const task = {
    ...CHALLENGES.find((c) => c.id === 'rings')!,
    done: { measure: 'gates', is: '>', value: 1 },
    lost: [{ when: { measure: 'time', is: '>', value: 60 }, say: 'Too late' }],
    score: [
      { name: 'Rings', of: { measure: 'hit' }, good: 2, bad: 0, points: 50, unit: 'rings' },
      {
        name: 'Low',
        of: { share: { measure: 'ft', is: '<', value: 100 } },
        good: 100,
        bad: 0,
        points: 30,
        unit: '%',
      },
      {
        name: 'Off',
        of: { measure: 'side', take: 'mean', abs: true },
        good: 0,
        bad: 10,
        points: 20,
        unit: 'ft',
      },
    ],
  } as unknown as Challenge;
  const gates = gatesOf(
    [200, 500].map((m) => ({ lat: 37.6 + m / EARTH_A / DEG, lon: -122.4, heightFt: 984.25 })),
  );
  const fly = (up: number) => {
    const run = new ChallengeRun(task, { gates, sign: null });
    run.update({ ft: 50, side: 4 }, north(0), 0.1);
    run.go();
    for (let m = 0; m <= 600 && run.phase === 'fly'; m += 5)
      run.update(
        { ft: m < 250 ? 50 : 150, side: m % 10 ? -4 : 4 },
        north(m, m > 300 ? up : 0),
        0.1,
      );
    return run;
  };
  it('waits for the pilot, and then counts', () => {
    const run = new ChallengeRun(task, { gates, sign: null });
    run.update({ ft: 0 }, north(0), 5);
    expect(run.view).toMatchObject({ phase: 'ready', time: 0 });
    const { view } = fly(0);
    expect(view.phase).toBe('over');
    expect(view.result!.lost).toBeNull();
    expect(view.result!.parts.map((p) => p.points)).toEqual([50, 15, 12]);
    expect(view.result!.points).toBe(77);
  });
  it('goes on after a ring that was missed', () => {
    expect(fly(200).view).toMatchObject({ gate: 2, missed: 1 });
    expect(fly(200).result!.parts[0]!.points).toBe(25);
  });
  it('can be lost', () => {
    const run = new ChallengeRun(task, { gates, sign: null });
    run.go();
    for (let k = 0; k < 700; k++) run.update({ ft: 0, side: 0 }, north(0), 0.1);
    expect(run.result).toMatchObject({ points: 0, lost: 'Too late' });
  });
  it('gives medals and writes times', () => {
    const c = { medals: [60, 75, 90] as const };
    expect([59, 60, 80, 90].map((p) => medalOf(c, p))).toEqual([null, 'bronze', 'silver', 'gold']);
    expect(clock(125.9)).toBe('2:05');
  });
  it('has a partner who turns and climbs as planned', () => {
    const path = leaderPath({
      ...{ lat: 37.7, lon: -122.3, heightFt: 3000, course: 0, kt: 100 },
      legs: [
        [20, 0, 0],
        [40, 90, 0],
        [20, 0, 200],
      ],
    });
    const last = path.at(-1)!;
    expect(last.heading / DEG).toBeGreaterThan(78);
    expect(last.heading / DEG).toBeLessThan(96);
    expect(last.at.height / 0.3048).toBeGreaterThan(3140);
    expect(Math.max(...path.map((p) => Math.abs(p.bank))) / DEG).toBeLessThan(30);
  });
});

describe('results in the logbook', () => {
  const flight = (challenge: Flight['challenge']) => ({ challenge }) as Flight;
  const list = [
    flight({ id: 'spot', level: 'real', points: 70 }),
    flight({ id: 'spot', level: 'assisted', points: 90 }),
    flight({ id: 'spot', level: 'real', points: 82, run: 'x' }),
    flight({ id: 'spot', level: 'real', points: null }),
    flight({ id: 'spot', level: 'real', key: '2026-12-29', counts: true, points: null }),
    flight({ id: 'spot', level: 'real', key: '2026-12-29', points: 99 }),
  ];
  it('keeps the best for each level of help, and days apart', () => {
    expect(bestOf(list, { id: 'spot', level: 'real' })).toMatchObject({ points: 82, run: 'x' });
    expect(bestOf(list, { id: 'spot', level: 'assisted' })!.points).toBe(90);
    expect(bestOf(list, { id: 'spot', level: 'real', key: '2026-12-29' })!.points).toBe(99);
    expect(bestOf(list, { id: 'side', level: 'real' })).toBeNull();
  });
  it('knows the one try of the day, also when it was given up', () => {
    expect(triedOn(list, '2026-12-29')).toMatchObject({ counts: true, points: null });
    expect(triedOn(list, '2026-12-30')).toBeNull();
  });
  it('counts a mix of help for the easier level in it', () => {
    expect(levelFor(HELP.real)).toBe('real');
    expect(levelFor({ ...HELP.real, limits: true })).toBe('relaxed');
    expect(levelFor({ ...HELP.real, rudder: true })).toBe('assisted');
  });
});
