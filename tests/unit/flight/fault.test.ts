import { describe, expect, it } from 'vitest';
import { CARDINAL_LANDING } from '../../../src/data/aircraft/cessna-177b-landing.ts';
import { LESSONS } from '../../../src/data/lessons.ts';
import { faultOf } from '../../../src/game/fault.ts';
import type { Moment } from '../../../src/game/flight-watch.ts';
import type { Landing } from '../../../src/game/landing.ts';
import type { Lesson } from '../../../src/game/lesson.ts';
import { study } from './student.ts';
import type { Aim } from './student-hands.ts';

const FT = 0.3048;

/** Somebody with keys: nose up for some seconds below a height, power away below another. */
interface Beginner {
  noseFt?: number;
  /** Seconds that the key is held, and seconds after which it is held again. */
  hold?: number;
  taps?: number;
  powerFt?: number | null;
  final?: number;
  more?: (m: Readonly<Record<string, number>>) => Aim;
}

function lands(b: Beginner) {
  const touch = LESSONS.find((l) => l.id === 'touch')!;
  const [, wait] = touch.steps;
  // One landing without a teacher.
  const lesson: Lesson = {
    ...touch,
    begin: { final: b.final ?? 420 },
    steps: [
      {
        ...{ say: 'Land', until: { measure: 'sinceTouch', is: '>', value: 2.5 } },
        read: wait!.read!,
      },
    ],
  };
  let since = 0;
  const r = study(
    lesson,
    (_n, m) => {
      const { noseFt = 16, hold = 0.35, taps = 4, powerFt = 16 } = b;
      if (m['aglFt']! < noseFt && !m['down']) since += 4 / 240;
      const every = hold + 0.35;
      const up = since > 0 && since < taps * every && since % every < hold && !m['down'];
      return {
        pitch: up ? 1 : 0,
        ...(powerFt !== null && m['aglFt']! < powerFt && { power: 0 }),
        ...b.more?.(m),
      };
    },
    90,
  );
  const l = r.landed!;
  if (process.env['SHOW']) {
    const { landing: x, way } = l;
    const at = way.findIndex((w) => w.down);
    console.log(
      `sink ${((x.sink / FT) * 60).toFixed(0)} past ${x.past.toFixed(0)} pitch ${x.pitch.toFixed(1)} edge ${x.edgeKt.toFixed(0)}/${x.aimKt.toFixed(0)} hop ${x.bounce.toFixed(2)}`,
      way
        .slice(Math.max(0, at - 28), at + 1)
        .filter((_, k) => k % 3 === 0)
        .map((w) => `${(w.above / FT).toFixed(0)}ft ${w.nose.toFixed(1)}`)
        .join(', '),
    );
  }
  return { ...l, fault: faultOf(l, CARDINAL_LANDING)?.id ?? null };
}

describe('the cause of a landing', () => {
  const CASES: [string, Beginner, string | null][] = [
    ['four taps at 16 ft', {}, null],
    ['nothing at all', { noseFt: -1 }, 'never'],
    ['the nose at 55 ft', { noseFt: 55, taps: 5, powerFt: 50 }, 'high'],
    ['power away at 70 ft', { powerFt: 70 }, 'cut'],
    ['the nose at 5 ft', { noseFt: 5 }, 'late'],
    ['one short tap', { taps: 1, hold: 0.2 }, 'flat'],
    ['the power stays on', { powerFt: null, taps: 6 }, 'power'],
    ['a long pull', { hold: 1.6, taps: 1 }, 'balloon'],
  ];
  it.each(CASES)('%s', (_name, b, id) => {
    expect(lands(b).fault).toBe(id);
  });

  /** A landing made up from a few numbers: the nose and the power at each height, ft. */
  function made(
    nose: (ft: number) => number,
    change: Partial<Landing> = {},
    power = (ft: number) => (ft > 15 ? 0.3 : 0),
  ) {
    const good = lands({}).landing;
    const way: Moment[] = Array.from({ length: 60 }, (_, k) => {
      const ft = 177 - 3 * k;
      const at = { t: k / 4, past: 150 - ft * 4, side: 0, above: ft * FT, kt: 67, climb: -1.2 };
      return { ...at, power: power(ft), turn: 317, nose: nose(ft), flaps: 15, down: false };
    });
    way.push({ ...way.at(-1)!, above: 0, down: true });
    return faultOf({ landing: { ...good, ...change }, way }, CARDINAL_LANDING)?.id ?? null;
  }
  const flare = (ft: number) => (ft > 16 ? -1.7 : 3);
  it('names what cannot be flown on order', () => {
    expect(made(flare)).toBeNull();
    expect(made((ft) => (ft > 16 ? -1.7 : 0), { sink: 2.4 })).toBe('little');
    expect(made((ft) => (ft > 16 ? -1.7 : ft > 7 ? 4 : 0), { sink: 2.4 })).toBe('letGo');
    expect(made(flare, { past: 700, edgeKt: 80 })).toBe('fast');
    expect(made(flare, { past: 700 })).toBe('float');
    expect(made(flare, { past: 40 })).toBe('short');
    expect(made(flare, { side: 11 })).toBe('right');
    expect(made(flare, { side: -11 })).toBe('left');
    expect(made(flare, { crab: 8 })).toBe('crooked');
    expect(made(flare, { bounces: 1, bounce: 0.6 })).toBe('bounce');
    expect(made(flare, { wander: 17 })).toBe('rollout');
    expect(made(flare, { runway: null })).toBe('beside');
  });
  it('leaves out what somebody else was in charge of', () => {
    const l = lands({ powerFt: 70 });
    expect(faultOf(l, CARDINAL_LANDING, ['cut', 'late'])?.id).toBe('cut');
    expect(faultOf(l, CARDINAL_LANDING, ['late'])).toBeNull();
  });
});
