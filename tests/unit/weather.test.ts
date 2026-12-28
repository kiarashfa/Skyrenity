import { expect, it } from 'vitest';
import { driftTo, shut, SKIES, SKY_KINDS } from '../../src/world/weather.ts';

it('every sky has sensible shares and layers in order', () => {
  for (const k of SKY_KINDS) {
    const w = SKIES[k];
    for (const share of [w.cover, w.middle, w.high]) {
      expect(share).toBeGreaterThanOrEqual(0);
      expect(share).toBeLessThanOrEqual(1);
    }
    expect(w.middleM).toBeGreaterThan(w.baseM + 2000);
    expect(w.highM).toBeGreaterThan(w.middleM + 2000);
  }
});

it('more cloud keeps more light away', () => {
  expect(shut(SKIES.clear)).toBe(0);
  expect(shut(SKIES.broken)).toBeGreaterThan(shut(SKIES.fair));
  expect(shut(SKIES.overcast)).toBe(1);
});

it('one sky turns into another without a leap, and arrives', () => {
  const now = { ...SKIES.fair };
  let last = now.baseM;
  let steps = 0;
  while (driftTo(now, SKIES.overcast, 1 - Math.exp(-(1 / 60) / 6))) {
    expect(Math.abs(now.baseM - last)).toBeLessThan(1.5);
    last = now.baseM;
    expect(++steps).toBeLessThan(60 * 60);
  }
  expect(now.cover).toBe(SKIES.overcast.cover);
  expect(now.baseM).toBe(SKIES.overcast.baseM);
});
