import { describe, expect, it } from 'vitest';
import { prepare } from '../../../src/app/school.ts';
import { LESSONS, SCHOOL } from '../../../src/data/lessons.ts';
import { checksOf } from '../../../src/game/rules.ts';
import { study } from './student.ts';
import { STUDENTS } from './students.ts';

describe('the flight school', () => {
  it('has twenty-one lessons in seven blocks, each with a name of its own', () => {
    expect(LESSONS).toHaveLength(21);
    expect(SCHOOL).toHaveLength(7);
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(21);
    expect(new Set(LESSONS.map((l) => l.name)).size).toBe(21);
  });

  it.each(LESSONS.map((l) => [l.name, l] as const))('%s: is put together well', (_n, l) => {
    const { places, start } = prepare(l);
    expect(Object.values(start.at).every(Number.isFinite)).toBe(true);
    l.steps.forEach((s, k) => {
      expect(s.talk || s.until || s.gates || s.judge, s.say).toBeTruthy();
      expect(s.say.length, s.say).toBeLessThan(330);
      // Nobody is sent back to before the lesson.
      for (const a of [...(s.again ?? []), ...(s.judge ? [s.judge] : [])])
        expect(k - (a.back ?? 0)).toBeGreaterThanOrEqual(0);
      const rules = [
        s.until,
        ...(s.wrong ?? []).map((w) => w.when),
        ...(s.again ?? []).map((w) => w.when),
      ];
      const asked = rules.flatMap((r) => (r ? checksOf(r) : [])).map((c) => c.measure);
      if (asked.includes('offDeg')) expect(s.heading).toBeDefined();
      if (asked.includes('targetNm') || asked.includes('seen'))
        expect(places.targets[k]).not.toBeNull();
    });
  });

  it.each(LESSONS.map((l) => [l.name, l] as const))('%s: can be passed', (_n, l) => {
    const r = study(l, STUDENTS[l.id]!);
    expect(r.over, r.log).toBeNull();
    expect(r.passed, `${r.log} | ${JSON.stringify(r.view)}`).toBe(true);
    // About as long as it says.
    expect(r.seconds / 60, r.log).toBeLessThan(l.minutes);
  });
});
