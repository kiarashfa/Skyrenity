import type { Landed, Moment } from './flight-watch.ts';
import { type LandingRules, offZone } from './landing.ts';
import { pathAbove } from './runways.ts';

/** The one thing that spoiled a landing. */
export type FaultId =
  | 'beside'
  | 'slow'
  | 'balloon'
  | 'never'
  | 'high'
  | 'cut'
  | 'late'
  | 'letGo'
  | 'little'
  | 'fast'
  | 'power'
  | 'over'
  | 'float'
  | 'short'
  | 'flat'
  | 'left'
  | 'right'
  | 'crooked'
  | 'bounce'
  | 'rollout';

export interface Fault {
  id: FaultId;
  /** What happened, and what to do on the next try. Keys stand in brackets. */
  say: string;
  fix: string;
}

const WORDS: Record<FaultId, readonly [say: string, fix: string]> = {
  beside: [
    'You touched down beside the runway.',
    'bring it over the middle early, with short presses on [Left] or [Right].',
  ],
  slow: [
    'You were slow, so the wing had nothing left to soften the touch.',
    'keep about 70 knots until the runway is below you.',
  ],
  balloon: [
    'You raised the nose too much at once. It climbed again, and then it dropped.',
    'raise the nose in small taps, and wait a moment after each.',
  ],
  never: [
    'You did not raise the nose, so it came down hard.',
    'at about 15 ft tap [Down], until the nose is just above the horizon.',
  ],
  high: [
    'You raised the nose too high above the runway, and it dropped from there.',
    'wait with the nose until about 15 ft.',
  ],
  cut: [
    'The power was gone too early, so it sank faster and faster.',
    'keep the power until about 15 ft.',
  ],
  late: [
    'You raised the nose, but too late to soften the touch.',
    'begin with the nose a little earlier, at about 15 ft.',
  ],
  letGo: [
    'You let the nose sink again before the wheels touched.',
    'leave the nose up until you feel the wheels.',
  ],
  little: [
    'You raised the nose at the right moment, but not far enough.',
    'one or two taps more, until the nose is just above the horizon.',
  ],
  fast: [
    'You came over the edge too fast, so it floated on and on.',
    'take the speed off earlier, to about 70 knots.',
  ],
  power: [
    'Some power was still on, so it floated.',
    'hold [S] at about 15 ft, until the power is gone.',
  ],
  over: [
    'You came over the edge too high, and the runway went by below you.',
    'take some power away as soon as you see that you are high.',
  ],
  float: [
    'You held it off for too long, and it floated past the place to touch.',
    'raise the nose only so far that it still sinks slowly.',
  ],
  short: [
    'You touched down too early, before the place to touch.',
    'keep the power until the runway is below you.',
  ],
  flat: [
    'The nose wheel touched first or at the same time.',
    'hold the nose just above the horizon until the main wheels touch.',
  ],
  left: [
    'A good touch, but well left of the middle.',
    'bring it over the middle before 50 ft, and leave it there.',
  ],
  right: [
    'A good touch, but well right of the middle.',
    'bring it over the middle before 50 ft, and leave it there.',
  ],
  crooked: [
    'The nose did not point along the runway when the wheels touched.',
    'straighten the nose with [A] or [D] just before the touch.',
  ],
  bounce: [
    'It jumped off the runway again.',
    'after the touch hold the nose where it is, and let the speed go.',
  ],
  rollout: [
    'It ran far off the middle after the touch.',
    'steer with short taps on [A] and [D], and brake gently.',
  ],
};

/** Harder than this is a hard landing: 375 ft/min. */
const HARD = 1.9;
/** The nose counts as raised from this many degrees on. */
const RAISED = 0.7;
/** Heights above the runway, m: where the nose should begin to rise, too high and too late for it. */
const TOO_HIGH = 9;
const TOO_LATE = 2;
/** Less than this share of the power is none. */
const NONE = 0.12;

const middle = (list: number[]): number =>
  list.length ? list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]! : 0;

/** What the hands did on the last meters. */
function handsOf(way: readonly Moment[]) {
  const touch = way.findIndex((w) => w.down);
  const air = touch < 0 ? way : way.slice(0, touch);
  const floor = (touch < 0 ? way.at(-1) : way[touch])?.above ?? 0;
  const over = (w: Moment) => w.above - floor;
  const steady = air.filter((w) => over(w) > 11 && over(w) < 45);
  const base = middle((steady.length > 3 ? steady : air.slice(0, 8)).map((w) => w.nose));
  // The last time it began to rise counts: a correction on the way down is no flare.
  const before = air.findLastIndex((w) => w.nose - base <= RAISED);
  const first = air[before + 1];
  const low = air.filter((w) => over(w) < 14);
  const most = Math.max(0, ...low.map((w) => w.nose - base));
  // Raised once and let down again: the first time counts for the height.
  const raised = low.find((w) => w.nose - base > RAISED);
  const on = air.findLast((w) => w.power > NONE);
  return {
    most,
    end: (air.at(-1)?.nose ?? base) - base,
    /** Height at which the nose began to rise, or null. */
    from: raised ? Math.max(over(raised), first ? over(first) : 0) : null,
    /** Height at which the power was gone. */
    cut: on ? over(on) : Infinity,
    late: low.some((w) => over(w) < 2.5 && w.power > NONE + 0.05),
    climb: Math.max(-9, ...low.map((w) => w.climb)),
    edge: air.findLast((w) => w.past < 0),
  };
}

/**
 * Names the one cause of a landing that was not good, or null. `among` leaves out what somebody else
 * was in charge of. Hard comes first, then too far, then the rest.
 */
export function faultOf(
  { landing: l, way }: Pick<Landed, 'landing' | 'way'>,
  r: LandingRules,
  among?: readonly FaultId[],
): Fault | null {
  const h = handsOf(way);
  const off = offZone(l);
  const fast = l.edgeKt - l.aimKt;
  const hard = l.sink > HARD;
  const far = off > 90;
  const list: [FaultId, boolean][] = [
    ['beside', !l.runway],
    ['slow', hard && fast < -8],
    ['balloon', hard && h.climb > 0.3],
    ['never', hard && h.most < RAISED],
    ['high', hard && (h.from ?? 0) > TOO_HIGH],
    ['cut', hard && h.cut > 11],
    ['late', hard && h.from !== null && h.from < TOO_LATE],
    ['letGo', hard && h.most - h.end > 2],
    ['little', hard],
    ['fast', far && fast > 8],
    ['over', far && !!h.edge && h.edge.above > pathAbove(h.edge.past, l.length) + 6],
    ['power', far && h.late],
    ['float', far],
    ['short', l.past < 0 || off < -45],
    ['flat', l.pitch < r.pitch],
    ['left', l.side < -8],
    ['right', l.side > 8],
    ['crooked', Math.abs(l.crab) > 6],
    ['bounce', l.bounces > 0 && l.bounce > 0.3],
    ['rollout', l.left || l.wander > 15],
  ];
  const found = list.find(([id, is]) => is && (!among || among.includes(id)));
  if (!found) return null;
  const [say, fix] = WORDS[found[0]];
  return { id: found[0], say, fix };
}
