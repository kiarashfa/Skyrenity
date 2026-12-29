import { describe, expect, it } from 'vitest';
import { CARDINAL_LANDING as RULES } from '../../../src/data/aircraft/cessna-177b-landing.ts';
import { type PartName, scoreLanding, wordsFor } from '../../../src/game/landing.ts';
import { beginner, type Habits } from './beginner.ts';

function judge(habits: Partial<Habits> = {}, airport = 'KHAF', runway = '30') {
  const { landed, model } = beginner(airport, runway, habits);
  expect(model.struck).toBeNull();
  expect(landed).toHaveLength(1);
  const { landing } = landed[0]!;
  const score = scoreLanding(landing, RULES)!;
  const share = (id: PartName) => {
    const p = score.parts.find((x) => x.id === id)!;
    return p.points / p.most;
  };
  return { landing, score, share, words: wordsFor(landing, score, RULES), landed: landed[0]! };
}

describe('the score of a landing', () => {
  it('is high for whoever does what the handbook says, on long and on short runways', () => {
    for (const [a, r] of [
      ['KHAF', '30'],
      ['KSFO', '28L'],
      ['KSQL', '30'],
    ] as const) {
      const { score } = judge({}, a, r);
      expect(score.total, a).toBeGreaterThan(84);
      expect(score.total, a).toBeLessThanOrEqual(100);
      expect(score.approach.word).toBe('steady');
      expect(score.parts.reduce((n, p) => n + p.most, 0)).toBe(100);
    }
  });

  it('names a nose that was not raised', () => {
    const { score, share, words } = judge({ nose: -9 });
    expect(share('firmness')).toBeLessThan(0.7);
    expect(share('speed')).toBeLessThan(0.7);
    expect(score.total).toBeLessThan(judge().score.total - 12);
    expect(words.next).toContain('Raise the nose');
  });

  it('names a nose that was raised too high above the runway', () => {
    const { landing, score, share, words } = judge({ flareFt: 45 });
    expect(share('firmness')).toBeLessThan(0.6);
    expect(words.next).toContain('leveled off too high');
    // Also when the nose has come down again until the touch.
    expect(wordsFor({ ...landing, pitch: 0.5 }, score, RULES).next).toContain('leveled off');
  });

  it('stays mild with a landing that was nearly right', () => {
    const { landing, score } = judge();
    const small = scoreLanding({ ...landing, sink: 1.2, past: 545 }, RULES)!;
    expect(small.total).toBeGreaterThan(85);
    const { next } = wordsFor({ ...landing, sink: 1.2, past: 545 }, small, RULES);
    expect(next).toContain('floated');
    const firm = scoreLanding({ ...landing, sink: 1.5 }, RULES)!;
    expect(wordsFor({ ...landing, sink: 1.5 }, firm, RULES).next).toContain('A little firm');
    expect(score.total).toBeGreaterThan(firm.total);
  });

  it('takes points for a touch beside the line and before the threshold', () => {
    const beside = judge({ beside: 14 });
    expect(beside.share('centerline')).toBe(0);
    expect(beside.words.next).toMatch(/\d\d ft right of the line/);
    const early = judge({ power: -0.08 });
    expect(early.share('point')).toBe(0);
    expect(early.words.next).toContain('too early');
  });

  it('sees a nose that does not point along the runway in a wind from the side', () => {
    const { landing, share, words } = judge({ wind: { x: 4.9, z: -4.6 } });
    expect(landing.crosswindKt).toBeGreaterThan(11);
    expect(Math.abs(landing.headwindKt)).toBeLessThan(2);
    expect(share('alignment')).toBeLessThan(0.3);
    expect(words.next).toContain('from the side');
  });

  it('gives none beside a runway', () => {
    const { landed } = beginner('KHAF', '30', { beside: 45 });
    expect(landed[0]!.landing.runway).toBeNull();
    expect(scoreLanding(landed[0]!.landing, RULES)).toBeNull();
  });

  it('counts a landing with takeoff right after it, and the takeoff is no bounce', () => {
    const { landing, share } = judge({ again: true });
    expect(landing.go).toBe(true);
    expect(landing.bounces).toBe(0);
    expect(share('rollout')).toBeGreaterThan(0.8);
  });

  it('keeps the way to the runway, from far out to the end of the rollout', () => {
    const { landed, landing } = judge();
    const { way } = landed;
    expect(way[0]!.past).toBeLessThan(-1400);
    expect(way.at(-1)!.down).toBe(true);
    for (let k = 1; k < way.length; k++) expect(way[k]!.t).toBeGreaterThan(way[k - 1]!.t);
    const touch = way.find((w) => w.down)!;
    expect(Math.abs(touch.past - landing.past)).toBeLessThan(12);
  });
});

describe('sums of a flight', () => {
  it('add up time, way, height and speed', () => {
    const { watch } = beginner('KHAF', '30');
    const { seconds, aloft, meters, highest, fastest } = watch.sums;
    expect(aloft).toBeGreaterThan(40);
    expect(seconds).toBeGreaterThan(aloft + 5);
    expect(meters).toBeGreaterThan(1700);
    expect(meters).toBeLessThan(2600);
    expect(highest).toBeGreaterThan(90);
    expect(fastest).toBeGreaterThan(33);
  });
});
