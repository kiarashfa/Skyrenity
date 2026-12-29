import { describe, expect, it } from 'vitest';
import { LESSONS } from '../../src/data/lessons.ts';
import { makerOf, PAD_NAMES } from '../../src/data/pad-names.ts';
import { KeyStick } from '../../src/input/key-stick.ts';

const press = (s: KeyStick, way: number, seconds: number, half = true) => {
  for (let t = 0; t < seconds - 1e-6; t += 0.01) s.update(way, 0.01, half);
  return s.value;
};

describe('a yoke moved by keys', () => {
  it('goes all the way at once, as it always did', () => {
    const s = new KeyStick(4);
    expect(press(s, 1, 0.9, false)).toBeGreaterThan(0.95);
    expect(press(s, 0, 0.6, false)).toBeLessThan(0.02);
  });
  it('stops half way first, and goes on when the key is held', () => {
    const s = new KeyStick(4);
    expect(press(s, -1, 0.95)).toBeCloseTo(-0.49, 1);
    expect(press(s, -1, 1)).toBeLessThan(-0.95);
  });
  it('goes all the way when it is pressed twice, but not for the other direction', () => {
    const s = new KeyStick(4);
    press(s, 1, 0.1);
    press(s, 0, 0.1);
    expect(press(s, 1, 0.8)).toBeGreaterThan(0.9);
    press(s, 0, 0.1);
    expect(press(s, -1, 0.9)).toBeGreaterThan(-0.52);
  });
});

describe('names of the buttons', () => {
  it('knows whose controller it is', () => {
    expect(makerOf('DualSense Wireless Controller (Vendor: 054c Product: 0ce6)')).toBe('sony');
    expect(makerOf('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('other');
  });
  it('has a name for every key that flies the aircraft in a lesson', () => {
    const words = LESSONS.flatMap((l) => l.steps).flatMap((s) => [s.say, s.tip ?? '']);
    const keys = new Set(words.flatMap((w) => [...w.matchAll(/\[(.+?)\]/g)].map((m) => m[1]!)));
    // These have no button; a player with a controller reaches for the keyboard.
    for (const k of ['+', '5', '6', 'E', 'H', 'Q']) keys.delete(k);
    for (const k of keys) {
      expect(PAD_NAMES.sony[k], k).toBeDefined();
      expect(PAD_NAMES.other[k], k).toBeDefined();
    }
  });
});
