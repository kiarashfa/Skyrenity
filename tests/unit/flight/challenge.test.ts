import { describe, expect, it } from 'vitest';
import { CHALLENGES } from '../../../src/data/challenges.ts';
import { medalOf } from '../../../src/game/challenge.ts';
import { varied } from '../../../src/game/daily.ts';
import { compete } from './rival.ts';
import { RIVALS } from './rivals.ts';

describe('the challenges', () => {
  it.each(CHALLENGES.map((c) => [c.name, c] as const))('%s: can be done', (_n, c) => {
    const r = compete(c, RIVALS[c.id]!);
    const words = `${r.struck ?? ''} ${r.time.toFixed(0)} s, ${JSON.stringify(r.result ?? r.view)}`;
    if (process.env['SHOW']) throw new Error(`${c.id}: ${words}`);
    expect(r.struck, words).toBeNull();
    expect(r.result?.lost, words).toBeNull();
    // A careful pilot earns silver at least, and gold is no matter of luck.
    expect(medalOf(c, r.result!.points), words).toMatch(/silver|gold/);
    expect(r.time / 60, words).toBeLessThan(c.minutes);
  });

  // What a day or a week may draw must be possible too.
  it.each(CHALLENGES.map((c) => [c.name, c] as const))('%s: with the hardest numbers', (_n, c) => {
    const r = compete(
      varied(c, () => 0.999),
      RIVALS[c.id]!,
    );
    const words = `${r.struck ?? ''} ${r.time.toFixed(0)} s, ${JSON.stringify(r.result ?? r.view)}`;
    if (process.env['SHOW']) throw new Error(`${c.id}, hard: ${words}`);
    expect(r.struck, words).toBeNull();
    expect(r.result?.lost, words).toBeNull();
    expect(medalOf(c, r.result!.points), words).not.toBeNull();
  });
});
