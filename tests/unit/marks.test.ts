import { describe, expect, it } from 'vitest';
import { CARDINAL_LANDING as RULES } from '../../src/data/aircraft/cessna-177b-landing.ts';
import { marksOf } from '../../src/game/marks.ts';
import { beginner } from './flight/beginner.ts';

describe('marks on the way of an approach', () => {
  const { landed } = beginner('KHAF', '30');
  const good = landed[0]!;

  it('tell a good one in three words', () => {
    const marks = marksOf(good, RULES);
    expect(marks.map((m) => m.title)).toEqual(['On the path', 'Over the threshold', 'Touchdown']);
    expect(marks.some((m) => m.warn)).toBe(false);
    for (const m of marks) expect(good.way[m.at]).toBeDefined();
  });

  it('warn of a way that was too high and too fast', () => {
    // First too high, then too fast on the way down to the path.
    const way = good.way.map((w) => {
      if (w.past < -1000) return { ...w, above: w.above + 25 };
      return w.past < -500 ? { ...w, kt: w.kt + 18 } : w;
    });
    const marks = marksOf({ ...good, way }, RULES);
    expect(marks[0]).toMatchObject({ title: 'High', warn: true });
    expect(marks[1]).toMatchObject({ title: 'Fast', warn: true });
    expect(marks[0]!.text).toMatch(/^\d+ ft above the path/);
    expect(marks.length).toBeLessThanOrEqual(4);
    for (let k = 1; k < marks.length; k++) {
      expect(marks[k]!.at - marks[k - 1]!.at).toBeGreaterThanOrEqual(14);
    }
  });

  it('are left out where no runway is', () => {
    const landing = { ...good.landing, runway: null };
    expect(marksOf({ ...good, landing }, RULES)).toEqual([]);
  });
});
