import type { LandingRules } from '../../game/landing.ts';

const FT = 0.3048;
const FPM = FT / 60;

/** What a good landing of the Cardinal looks like. Its handbook asks for 60 to 70 knots with flaps. */
export const CARDINAL_LANDING: LandingRules = {
  approachKt: 68,
  cleanKt: 6,
  sink: { good: 170 * FPM, bad: 750 * FPM },
  // The steel legs give a hard peak even in a good landing.
  load: { good: 2.1, bad: 5.5 },
  side: { good: 6 * FT, bad: 45 * FT },
  long: { good: 60 * FT, bad: 1500 * FT },
  short: { good: 0, bad: 500 * FT },
  fast: { good: 7, bad: 24 },
  slow: { good: 5, bad: 16 },
  crab: { good: 2.5, bad: 12 },
  drift: { good: 0.5, bad: 3.5 },
  pitch: 1,
  wander: { good: 14 * FT, bad: 60 * FT },
  steady: {
    speed: { measure: 'fast', is: 'between', value: [-6, 9] },
    path: { measure: 'high', is: 'between', value: [-11, 14] },
    setup: {
      all: [
        { measure: 'flaps', is: '>', value: 8 },
        { measure: 'sink', is: '<', value: 1000 * FPM },
      ],
    },
  },
};
