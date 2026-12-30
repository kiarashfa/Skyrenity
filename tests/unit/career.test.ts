import { expect, it } from 'vitest';
import {
  factsOf,
  licensesOf,
  lineOf,
  readBook,
  totalsOf,
  visitsOf,
  whenOf,
} from '../../src/app/book.ts';
import { readKept, startOfKept, wordsOfKept } from '../../src/app/kept.ts';
import { writeFlight } from '../../src/app/flight-link.ts';
import { CARDINAL_LANDING } from '../../src/data/aircraft/cessna-177b-landing.ts';
import { CHALLENGES } from '../../src/data/challenges.ts';
import { LESSONS } from '../../src/data/lessons.ts';
import { between, LICENSES } from '../../src/data/licenses.ts';
import { bookOf, earnedAt, holds, progressOf } from '../../src/game/career.ts';
import type { Landing } from '../../src/game/landing.ts';
import { type Entry, type Flight, join, readEntry } from '../../src/game/logbook.ts';
import { joinSaves, newIn, readSave, sameSave, type Save, smallSave } from '../../src/game/save.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { readChoice } from '../../src/world/own-weather.ts';

const landing = (airport: string, more: Partial<Landing> = {}): Landing => ({
  ...{ t: 600, airport, runway: '30', length: 1500, width: 30, sink: 0.7, load: 1.1, past: 330 },
  ...{ side: 0.5, crab: 0.5, drift: 0.2, pitch: 5, edgeKt: 65, touchKt: 58, aimKt: 65, flaps: 30 },
  ...{ headwindKt: 5, crosswindKt: 1, bounces: 0, bounce: 0, wander: 1, left: false, go: false },
  ...{ steady: { speed: 1, path: 1, setup: 1 }, help: 'Assisted' },
  ...more,
});
let count = 0;
const flight = (from: string, landings: Landing[], more: Partial<Flight> = {}): Flight => ({
  ...{ id: `f${++count}`, version: 1, began: count * 1000, written: count * 1000 + 500 },
  ...{ aircraft: 'x', from, runway: null, air: false, to: null, hour: 0, sky: 'fair' },
  ...{ help: 'Assisted', seconds: 700, aloft: 600, night: 0, meters: 40_000, highest: 900 },
  ...{ fastest: 60, fuel: 10, landings, end: 'landed' },
  ...more,
});
const lessons = (...ids: string[]) => ids.map((lesson) => flight('KHAF', [], { lesson }));
const license = (id: string) => LICENSES.find((l) => l.id === id)!;
const book = (flights: Flight[]) => bookOf(flights, CARDINAL_LANDING);

it('every skill points at a lesson or challenge that exists, and can be reached', () => {
  for (const { skills } of LICENSES) {
    for (const { go, need } of skills) {
      expect(need).toBeGreaterThan(0);
      if (go === 'map') continue;
      if ('lesson' in go) expect(LESSONS.some((l) => l.id === go.lesson)).toBe(true);
      else expect(CHALLENGES.some((c) => c.id === go.challenge)).toBe(true);
    }
  }
  // Nobody holds anything before the first flight.
  expect(LICENSES.filter((l) => holds(l, book([])))).toEqual([]);
  // The longest way that is asked for exists between two airports of the region.
  expect(between('KAPC', 'KSJC')).toBeGreaterThan(45);
  expect(between('KHAF', 'nowhere')).toBe(0);
});

it('a license is earned with the flight that brings the last skill', () => {
  const school = lessons('look', 'climb', 'turns', 'power', 'takeoff', 'pattern', 'landing');
  const more = [flight('KHAF', [landing('KHAF')]), flight('KHAF', [landing('KSQL')])];
  const last = flight('KSQL', [landing('KSQL')]);
  const student = license('student');
  expect(holds(student, book([...school, ...more]))).toBe(false);
  const all = [...school, ...more, last, flight('KSQL', [])];
  expect(earnedAt(student, all.toReversed(), CARDINAL_LANDING)).toBe(last.written);
  expect(earnedAt(student, all.slice(0, 8), CARDINAL_LANDING)).toBeNull();
});

it('counts only what was flown with little enough help, and in one go', () => {
  const [, points, wind, places, trip] = license('private').skills;
  const of = (f: Flight[], k: NonNullable<typeof points>) => k.reached(book(f));
  const far = flight('KHAF', [landing('KAPC', { crosswindKt: 9 })]);
  expect(of([far], points!)).toBe(1);
  expect(of([far], wind!)).toBe(1);
  expect(of([far], places!)).toBe(1);
  expect(of([far], trip!)).toBe(Math.floor(between('KHAF', 'KAPC')));
  const easy = flight('KHAF', [landing('KAPC', { help: 'Relaxed' })]);
  for (const k of [points, wind, places, trip]) expect(of([easy], k!)).toBe(0);
  // The level that was measured goes before the name of the help.
  expect(of([flight('KHAF', [landing('KAPC', { help: 'Own mix', level: 'real' })])], points!)).toBe(
    1,
  );
  expect(of([{ ...far, rewinds: 1 }], trip!)).toBe(0);
  expect(of([{ ...far, air: true }], trip!)).toBe(0);
  expect(of([far], license('commercial').skills[1]!)).toBe(0);
});

it('night, clouds and medals count for their licenses', () => {
  const [, dark, two] = license('night').skills;
  const night = [
    flight('KHAF', [landing('KSQL', { night: true }), landing('KSFO', { night: true })]),
  ];
  expect(dark!.reached(book(night))).toBe(2);
  expect(two!.reached(book(night))).toBe(2);
  const [, steady, gray, low] = license('instrument').skills;
  const rain = flight('KOAK', [landing('KOAK')], { sky: 'rain', final: 9260 });
  expect(steady!.reached(book([rain]))).toBe(1);
  expect(gray!.reached(book([rain]))).toBe(1);
  expect(steady!.reached(book([{ ...rain, final: 5556 }]))).toBe(0);
  const silver = CHALLENGES.find((c) => c.id === 'low')!.medals[1]!;
  const task = (points: number, level = 'assisted') =>
    book([flight('KOAK', [], { challenge: { id: 'low', level, points } })]);
  expect(low!.reached(task(silver))).toBe(1);
  expect(low!.reached(task(silver - 1))).toBe(0);
  expect(low!.reached(task(100, 'relaxed'))).toBe(0);
  expect(progressOf(license('instrument'), task(silver)).filter((s) => s.done)).toHaveLength(1);
});

it('the logbook names flights by what they were', () => {
  const title = (f: Flight) => lineOf(f, readBook([f])).title;
  expect(title(flight('KHAF', [landing('KAPC')]))).toBe('Half Moon Bay to Napa');
  expect(title(flight('KHAF', [landing('KHAF')]))).toBe('From Half Moon Bay');
  expect(title(flight('gate', [], { air: true }))).toBe('From Golden Gate');
  expect(title(flight('KSFO', [landing('KSFO')], { final: 5556 }))).toBe(
    'Approach to San Francisco',
  );
  expect(title(flight('KHAF', [], { lesson: 'look' }))).toBe('Look around');
  const task = flight('KSFO', [landing('KSFO')], {
    challenge: { id: 'spot', level: 'real', points: 41 },
  });
  expect(title(task)).toBe('On the spot');
  expect(lineOf(task, readBook([task])).points).toBe(41);
  expect(factsOf(flight('KHAF', [], { end: 'crashed', rewinds: 2 })).slice(-2)).toEqual([
    'Went back in time 2 times',
    'It ended in a crash',
  ]);
  const now = new Date(2027, 0, 5, 12);
  expect(whenOf(new Date(2027, 0, 5, 9, 5).getTime(), now)).toMatch(/^Today, 9:05/);
  expect(whenOf(new Date(2027, 0, 4, 9, 5).getTime(), now)).toMatch(/^Yesterday/);
  expect(whenOf(new Date(2026, 11, 26).getTime(), now)).toBe('Dec 26, 2026');
});

it('sums, airports and licenses come from the flights alone', () => {
  const b = readBook([flight('KHAF', [landing('KAPC'), landing('KAPC')]), flight('KSQL', [])]);
  expect(Object.fromEntries(totalsOf(b))).toMatchObject({ Flights: '2', Landings: '2' });
  const [first, ...others] = visitsOf(b);
  expect(first).toMatchObject({ id: 'KAPC', best: b.touches[0]!.points, started: false });
  expect(
    others
      .filter((v) => v.started)
      .map((v) => v.id)
      .toSorted(),
  ).toEqual(['KHAF', 'KSQL']);
  expect(licensesOf(b).every((l) => l.at === null)).toBe(true);
  expect(totalsOf(readBook([]))).toContainEqual(['Best landing', 'None yet']);
});

const save = (flights: Entry[], settings: Save['settings'] = {}): Save => ({
  ...{ format: 'skyrenity-save', version: 1, made: 5, flights, settings },
});

it('two saves join without losing a flight, whatever the order', () => {
  const [a, b, c] = [flight('KHAF', []), flight('KSQL', []), flight('KOAK', [])];
  const one = save([a, b], { view: { at: 5, value: 1 }, sound: { at: 9, value: 'x' } });
  const two = save([b, c], { view: { at: 7, value: 2 }, sound: { at: 2, value: 'y' } });
  const both = joinSaves(one, two);
  expect(both.flights).toHaveLength(3);
  expect(both).toEqual(joinSaves(two, one));
  expect(joinSaves(both, one)).toEqual(both);
  expect(both.settings).toEqual({ view: { at: 7, value: 2 }, sound: { at: 9, value: 'x' } });
  expect(newIn(two, one)).toEqual({ flights: 1, known: 1 });
  const same = { view: { at: 5, value: 9 } };
  expect(joinSaves(one, save([], same)).settings).toEqual(joinSaves(save([], same), one).settings);
  // A flight that was removed does not come back from an old file.
  const gone = save([{ id: a.id, removed: 99 }]);
  expect(joinSaves(gone, one).flights.find((f) => f.id === a.id)).toEqual({
    id: a.id,
    removed: 99,
  });
});

it('the way of a challenge survives a copy that has left it out', () => {
  const full = flight('KSFO', [], {
    challenge: { id: 'spot', level: 'real', points: 80, run: 'abc' },
  });
  const small = { ...full, challenge: { id: 'spot', level: 'real', points: 80 } };
  expect(join([full], [small])).toEqual([full]);
  expect(join([small], [full])).toEqual([full]);
});

it('the copy for the cloud is small, and equal copies are seen as equal', () => {
  const full = flight('KSFO', [], {
    challenge: { id: 'spot', level: 'real', points: 80, run: 'abc' },
  });
  const own = save([full, flight('KHAF', [])], { view: { at: 1, value: { a: 1, b: 2 } } });
  const small = smallSave(own);
  expect(JSON.stringify(small)).not.toContain('abc');
  // The save here still has the way.
  expect(full.challenge!.run).toBe('abc');
  const turned = { ...small, made: 99, flights: small.flights.toReversed() };
  turned.settings = { view: { value: { b: 2, a: 1 }, at: 1 } };
  expect(sameSave(small, turned)).toBe(true);
  expect(sameSave(small, own)).toBe(false);
  // Taking the small copy in changes nothing here, so nothing is written back.
  expect(sameSave(smallSave(joinSaves(own, small)), small)).toBe(true);
  expect(sameSave(small, { ...small, settings: {} })).toBe(false);
});

it('reads a save again, leaves out what is damaged, and refuses what is none', () => {
  const good = flight('KHAF', [landing('KHAF')]);
  const text = JSON.stringify(save([good], { view: { at: 3, value: { a: 1 } } }));
  expect(readSave(text)).toEqual(JSON.parse(text));
  const bad = {
    ...save([]),
    flights: [good, 5, { id: 'x' }],
    settings: { 'NO!': 1, view: { at: 'x' } },
  };
  expect(readSave(JSON.stringify(bad))).toMatchObject({ flights: [good], settings: {} });
  expect(readSave(JSON.stringify({ ...save([]), version: 2 }))).toBe('newer');
  for (const wrong of ['', '[]', '{"format":"x"}', 'null']) expect(readSave(wrong)).toBeNull();
  // One damaged landing does not take its flight along.
  const half = { ...good, landings: [landing('KHAF'), { t: 1 }, null] };
  expect((readEntry(half) as Flight).landings).toHaveLength(1);
});

it('a flight that was laid aside comes back as it was, or not at all', async () => {
  const setup = await writeFlight({
    plan: { from: 'KHAF', runway: '30', to: 'KDVO', final: null },
    ...{ hour: 19, weather: readChoice(null), help: HELP.real, cold: false, paint: 'x' },
  });
  const now = {
    ...{ lat: 37.8, lon: -122.42, height: 760, heading: 20 },
    flying: { calibrated: 55, climb: 0, flaps: 0 },
    ...{ utc: 1.78e12, fuel: [40, 38], running: true, inside: true, next: 0 },
    places: [{ id: 'KDVO', name: 'Novato', at: [38.14, -122.55, 0], kind: 'airport' }],
    line: flight('KHAF', []),
  };
  const kept = { version: 1, saved: 1, asked: true, now, setup };
  const back = await readKept(JSON.parse(JSON.stringify(kept)));
  expect(back!.kept).toEqual(kept);
  expect(back!.setup.plan.to).toBe('KDVO');
  expect(startOfKept(back!.kept.now).flying!.calibrated).toBe(55);
  expect(wordsOfKept(back!.kept.now)).toMatch(/at 2,500 ft, on the way to Novato$/);
  for (const wrong of [
    null,
    { ...kept, version: 2 },
    { ...kept, setup: 'nothing' },
    { ...kept, now: { ...now, height: 1e6 } },
    { ...kept, now: { ...now, fuel: [1] } },
    { ...kept, now: { ...now, flying: { calibrated: 2, climb: 0, flaps: 0 } } },
    { ...kept, now: { ...now, line: null } },
  ]) {
    expect(await readKept(wrong)).toBeNull();
  }
});

it('many copies of a logbook join to the same one, in whatever order they meet', () => {
  // Numbers by chance that are the same in every run.
  let seed = 7;
  const roll = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
  const all = Array.from({ length: 400 }, (_, k) => flight('KHAF', [], { id: `m${k}` }));
  const copy = (): Entry[] =>
    all.flatMap((f): Entry[] => {
      const luck = roll(10);
      if (luck < 4) return [];
      if (luck === 4) return [{ id: f.id, removed: 1000 + roll(50) }];
      return [{ ...f, written: f.written + roll(4), seconds: 700 + roll(3) }];
    });
  const copies = Array.from({ length: 5 }, copy);
  const whole = join(...copies);
  const known = new Set(copies.flat().map((e) => e.id));
  expect(whole).toHaveLength(known.size);
  for (let k = 0; k < 12; k++) {
    const turned = copies.toSorted(() => roll(3) - 1);
    // One after the other, as computers meet through a cloud, and some of them twice.
    const met = [...turned, turned[0]!].reduce((a, b) => join(a, b), [] as Entry[]);
    expect(met).toEqual(whole);
  }
});
