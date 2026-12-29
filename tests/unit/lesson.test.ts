import { describe, expect, it } from 'vitest';
import type { Fault } from '../../src/game/fault.ts';
import { type Lesson, LessonRun, placesOf, type Step } from '../../src/game/lesson.ts';
import { RuleRun } from '../../src/game/rules.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { Memory } from '../../src/sim/memory.ts';
import { DEG, EARTH_A, type Geo, geoDeg } from '../../src/sim/math/geo.ts';

const home = geoDeg(37.6, -122.4, 300);
const north = (m: number, up = 0): Geo => ({
  ...home,
  lat: home.lat + m / EARTH_A,
  height: home.height + up,
});
function run(...steps: Step[]) {
  const lesson: Lesson = {
    ...{ id: 'x', name: 'X', minutes: 1, text: '', goals: [], from: 'bay', begin: 'runway' },
    ...{ hour: 14, sky: 'clear', help: HELP.assisted, steps },
  };
  const r = new LessonRun(
    lesson,
    placesOf(lesson, () => home, 0),
  );
  let t = 0;
  const go = (m: Record<string, number>, seconds = 0.1, at = home) => {
    for (let k = 0; k < Math.round(seconds * 10); k++) r.update(m, at, (t += 0.1), 0.1);
    return r.view;
  };
  return { r, go };
}

describe('a lesson', () => {
  it('waits for the reader, then for the effect, then praises and goes on', () => {
    const { r, go } = run(
      { say: 'Hello', talk: true },
      { say: 'Climb', until: { measure: 'heightFt+', is: '>', value: 100 } },
      { say: 'Hold', until: { measure: 'kt', is: 'between', value: [70, 80], holdSeconds: 3 } },
    );
    expect(go({ heightFt: 1000, kt: 90 }, 5)).toMatchObject({ phase: 'talk', say: 'Hello' });
    expect(r.waits).toBe(true);
    r.goOn();
    // Height counts from where the step begins.
    expect(go({ heightFt: 1000, kt: 90 }, 1)).toMatchObject({ phase: 'fly', step: 1 });
    expect(go({ heightFt: 1090, kt: 90 }, 1).phase).toBe('fly');
    expect(go({ heightFt: 1110, kt: 90 }).phase).toBe('good');
    expect(go({ heightFt: 1110, kt: 75 }, 2)).toMatchObject({ phase: 'fly', step: 2 });
    const v = go({ heightFt: 1110, kt: 75 }, 1.2);
    expect(v.share).toBeGreaterThan(0.3);
    expect(v.share).toBeLessThan(1);
    go({ heightFt: 1110, kt: 90 });
    expect(go({ heightFt: 1110, kt: 75 }, 2).phase).toBe('fly');
    expect(go({ heightFt: 1110, kt: 75 }, 3).phase).toBe('passed');
    expect(r.waits).toBe(true);
  });

  it('warns while something is wrong, and gives a tip after a while', () => {
    const { go } = run({
      ...{ say: 'Go', tip: 'Like this', tipAfter: 5 },
      ...{ until: { measure: 'done', is: '>', value: 0 }, read: ['kt', 'done'] },
      wrong: [{ when: { measure: 'kt', is: '<', value: 60 }, say: 'Too slow' }],
    });
    expect(go({ kt: 70, done: 0 }, 1)).toMatchObject({ more: null, warn: false });
    // Not at the first flicker, and then long enough to be read.
    expect(go({ kt: 50, done: 0 }, 0.3)).toMatchObject({ more: null });
    expect(go({ kt: 50, done: 0 }, 0.4)).toMatchObject({ more: 'Too slow', warn: true });
    expect(go({ kt: 70, done: 0 }, 1)).toMatchObject({ more: 'Too slow' });
    expect(go({ kt: 70, done: 0 }, 5)).toMatchObject({ more: 'Like this', warn: false });
    expect(go({ kt: 70, done: 0 }).read).toEqual([
      { name: 'kt', value: 70, good: null },
      { name: 'done', value: 0, good: false },
    ]);
  });

  it('leads through rings, and says when one was missed', () => {
    const gate = (m: number) => ({
      lat: 37.6 + m / EARTH_A / DEG,
      lon: -122.4,
      heightFt: 984,
      course: 0,
    });
    const { r, go } = run(
      { say: 'Start', until: { measure: 'kt', is: '>', value: 1 } },
      { say: 'Fly through', gates: [gate(500), gate(1000)] },
    );
    go({ kt: 5 }, 2);
    expect(r.rings).toHaveLength(2);
    const begun = r.backTo;
    for (let m = 0; m < 600; m += 5) go({ kt: 5 }, 0.1, north(m, 30));
    expect(r.view).toMatchObject({ phase: 'fly', gate: 1, gates: 2, share: 0.5 });
    for (let m = 600; m < 1100; m += 5) go({ kt: 5 }, 0.1, north(m, 200));
    expect(r.view).toMatchObject({ phase: 'missed', warn: true });
    expect(r.waits).toBe(true);
    expect(r.backTo).toBeCloseTo(begun, 5);
  });

  it('goes back some steps when only that helps', () => {
    const { r, go } = run(
      { say: 'Come down', until: { measure: 'ft', is: '<', value: 50 } },
      {
        ...{ say: 'Land', until: { measure: 'soft', is: '>', value: 0 } },
        again: [{ when: { measure: 'hard', is: '>', value: 0 }, say: 'Too hard', back: 1 }],
      },
    );
    go({ ft: 90, soft: 0, hard: 0 }, 1);
    go({ ft: 40, soft: 0, hard: 0 }, 2);
    expect(go({ ft: 10, soft: 0, hard: 1 })).toMatchObject({ phase: 'missed', more: 'Too hard' });
    expect(r.backTo).toBeCloseTo(0.1, 5);
  });

  it('looks at a landing once it is down for good, and keeps its cause for the next try', () => {
    const { r } = run(
      { say: 'Wait', quick: true, until: { measure: 'ft', is: '<', value: 18 } },
      { say: 'Nose up', judge: { faults: ['late'], back: 1 }, praise: 'Just right' },
    );
    let fault: Fault | null = { id: 'late', say: 'Too late', fix: 'begin earlier.' };
    let t = 0;
    const go = (m: Record<string, number>, seconds: number) => {
      for (let k = 0; k < seconds * 10; k++) r.update(m, home, (t += 0.1), 0.1, () => fault);
      return r.view;
    };
    go({ ft: 40, down: 0 }, 1);
    // No praise in between: the hands are needed at once.
    expect(go({ ft: 17, down: 0 }, 0.2)).toMatchObject({ phase: 'fly', step: 1 });
    expect(go({ ft: 0, down: 1, sinceTouch: 1 }, 1).phase).toBe('fly');
    // In the air again after a bounce nothing is decided.
    expect(go({ ft: 2, down: 0, sinceTouch: 3 }, 1).phase).toBe('fly');
    expect(go({ ft: 0, down: 1, sinceTouch: 3 }, 0.1)).toMatchObject({ more: 'Too late' });
    expect(r.backTo).toBeCloseTo(0.1, 5);
    const { fix } = r;
    Object.assign(r, { n: 0, phase: 'fly', fresh: true, fix });
    expect(go({ ft: 40, down: 0 }, 1).more).toBe('This time: begin earlier.');
    fault = null;
    go({ ft: 17, down: 0 }, 0.2);
    expect(go({ ft: 0, down: 1, sinceTouch: 3 }, 0.1)).toMatchObject({
      ...{ phase: 'good', say: 'Just right' },
    });
    expect(r.fix).toBeNull();
  });

  it('says when all is right, and nothing has to be done', () => {
    const { go } = run({
      ...{ say: 'Down', until: { measure: 'ft', is: '<', value: 0 } },
      right: { when: { measure: 'side', is: '<', value: 10 } },
      wrong: [{ when: { measure: 'kt', is: '<', value: 60 }, say: 'Too slow' }],
    });
    expect(go({ ft: 90, side: 50, kt: 70 }, 6).more).toBeNull();
    expect(go({ ft: 90, side: 5, kt: 70 }, 3).more).toBeNull();
    expect(go({ ft: 90, side: 5, kt: 70 }, 2).more).toContain('Leave it');
    expect(go({ ft: 90, side: 5, kt: 50 }, 1).more).toBe('Too slow');
  });

  it('goes back in time with the flight', () => {
    const { r, go } = run(
      { say: 'One', until: { measure: 'a', is: '>', value: 0, holdSeconds: 2 } },
      { say: 'Two', until: { measure: 'a', is: '>', value: 5 } },
    );
    go({ a: 1 }, 1.5);
    const then = structuredClone(r.view);
    const memory = new Memory([{ r }]);
    go({ a: 1 }, 5);
    expect(r.n).toBe(1);
    memory.restore();
    expect(r.view).toEqual(then);
    go({ a: 1 }, 0.4);
    expect(r.view.phase).toBe('fly');
    go({ a: 1 }, 0.3);
    expect(r.view.phase).toBe('good');
  });
});

it('rules can ask for each thing once', () => {
  const r = new RuleRun({
    each: [
      { measure: 'look', is: '>', value: 40 },
      { measure: 'look', is: '<', value: -40 },
    ],
  });
  expect(r.step({ look: -50 }, 0.1)).toBe(false);
  expect(r.step({ look: 0 }, 0.1)).toBe(false);
  expect(r.share).toBe(0.5);
  expect(r.step({ look: 50 }, 0.1)).toBe(true);
});
