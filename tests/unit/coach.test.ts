import { describe, expect, it } from 'vitest';
import { type Advice, Coach } from '../../src/game/coach.ts';

const RULES: Advice[] = [
  { urgent: true, when: { measure: 'kt', is: '<', value: 60 }, say: 'slow' },
  { when: { measure: 'side', is: '>', value: 90 }, say: 'right of it' },
  { when: { measure: 'high', is: '>', value: 100 }, say: 'high' },
];
const fine = { kt: 70, side: 0, high: 0 };
function listen() {
  const c = new Coach(RULES);
  return (
    m: Partial<typeof fine>,
    seconds: number,
    change?: (t: number) => Partial<typeof fine>,
  ) => {
    let said: string | null = null;
    for (let t = 0; t < seconds - 0.01; t += 0.1) {
      said = c.step({ ...fine, ...m, ...change?.(t) }, 0.1);
    }
    return said;
  };
}

describe('the coach', () => {
  it('waits a moment, and then stays long enough to be read', () => {
    const say = listen();
    expect(say({ side: 100 }, 0.3)).toBeNull();
    expect(say({ side: 100 }, 0.5)).toBe('right of it');
    expect(say({}, 1)).toBe('right of it');
    expect(say({}, 2)).toBeNull();
  });
  it('does not flicker at the limit', () => {
    const say = listen();
    const words = new Set<string | null>();
    say({ side: 100 }, 1);
    for (let k = 0; k < 20; k++) words.add(say({ side: k % 2 ? 89 : 91 }, 0.3));
    expect([...words]).toEqual(['right of it']);
  });
  it('keeps the lighter thing back, and lets the heavier one cut in', () => {
    const say = listen();
    expect(say({ side: 100 }, 1)).toBe('right of it');
    expect(say({ side: 100, high: 200 }, 5)).toBe('right of it');
    expect(say({ side: 100, high: 200, kt: 55 }, 0.1)).toBe('slow');
    expect(say({ high: 200 }, 5)).toBe('high');
  });
  it('leaves somebody alone who is putting it right, unless it is urgent', () => {
    const say = listen();
    say({ side: 150 }, 0.1);
    expect(say({}, 1.5, (t) => ({ side: 150 - 45 * t }))).toBeNull();
    expect(say({}, 1.5, (t) => ({ side: 100, kt: 50 + 3 * t }))).toBe('slow');
  });
});
