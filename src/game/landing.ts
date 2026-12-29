import { DEG } from '../sim/math/geo.ts';
import { aimOf } from './runways.ts';
import type { HelpLevel } from '../sim/flight/help.ts';
import type { Rule } from './rules.ts';

/**
 * A landing as it was measured. This is what is kept: points and words are always worked out anew from
 * the rules of today. Meters, meters a second, degrees; speeds with `Kt` are those on the dial.
 */
export interface Landing {
  /** Seconds since the flight began. */
  t: number;
  /** Runway, or null for a landing beside one. */
  airport: string | null;
  runway: string | null;
  length: number;
  width: number;
  /** Hardest touch: sink rate, and force on the seat in units of weight. */
  sink: number;
  load: number;
  /** Where the wheels first touched: past the threshold, right of the line. */
  past: number;
  side: number;
  /** Nose against the way over the ground, right positive, and sideways speed. */
  crab: number;
  drift: number;
  pitch: number;
  /** Speeds at the threshold and at the touch, and the one to aim for at this weight and wind. */
  edgeKt: number;
  touchKt: number;
  aimKt: number;
  flaps: number;
  headwindKt: number;
  crosswindKt: number;
  bounces: number;
  /** Height of the highest one. */
  bounce: number;
  /** Farthest from the line while rolling, and whether it left the runway. */
  wander: number;
  left: boolean;
  /** Took off again without slowing down. */
  go: boolean;
  /** Shares of the time below 500 ft in which speed, path and set-up were right, 0 to 1. */
  steady: { speed: number; path: number; setup: number };
  help: string;
  /** The nearest level of that help, and whether it was dark; missing in the first landings that were kept. */
  level?: HelpLevel;
  night?: boolean;
}

/** Full points up to `good`, none from `bad` on, evenly between. */
export interface Limit {
  good: number;
  bad: number;
}

/** What counts as good for one type of aircraft. */
export interface LandingRules {
  /** Speed at the threshold with full flaps at the greatest weight, kt. */
  approachKt: number;
  /** Added without flaps. */
  cleanKt: number;
  sink: Limit;
  load: Limit;
  side: Limit;
  /** Beyond the zone where one should touch: too far and too short, m. */
  long: Limit;
  short: Limit;
  /** Faster and slower than the speed to aim for, kt. */
  fast: Limit;
  slow: Limit;
  crab: Limit;
  drift: Limit;
  /** Least pitch with which the main wheels touch first, degrees. */
  pitch: number;
  wander: Limit;
  /** Below 500 ft: measures `fast` (kt off), `high` (m off), `sink` (m/s), `flaps` (degrees). */
  steady: { speed: Rule; path: Rule; setup: Rule };
}

export type PartName =
  'firmness' | 'centerline' | 'point' | 'speed' | 'alignment' | 'bounce' | 'rollout';

export interface Part {
  id: PartName;
  name: string;
  points: number;
  most: number;
  /** What was measured, in words. */
  text: string;
}

export interface Score {
  total: number;
  parts: Part[];
  /** 0 to 1, and in a word. */
  approach: { share: number; word: 'steady' | 'fairly steady' | 'unsteady' };
}

const FT = 0.3048;
const grade = (v: number, { good, bad }: Limit) =>
  Math.max(0, Math.min(1, (bad - v) / (bad - good)));
const feet = (m: number) => Math.round(m / FT);
const nice = (v: number) => Math.round(v).toLocaleString('en-US');

/** The wheels should touch from a little before the aiming point to 500 ft behind it. */
export const zoneOf = (length: number): [from: number, to: number] => {
  const aim = aimOf(length);
  return [aim * 0.5, aim + 150];
};

/** How far a touch lies outside of the zone: beyond it positive, before it negative. */
export function offZone(l: Pick<Landing, 'past' | 'length'>): number {
  const [from, to] = zoneOf(l.length);
  return l.past > to ? l.past - to : l.past < from ? l.past - from : 0;
}

/** Points for a landing on a runway; null for one beside it. */
export function scoreLanding(l: Landing, r: LandingRules): Score | null {
  if (!l.runway) return null;
  const off = offZone(l);
  const fast = l.edgeKt - l.aimKt;
  const speed = fast >= 0 ? grade(fast, r.fast) : grade(-fast, r.slow);
  const flat = l.pitch < r.pitch;
  const side = Math.abs(l.side);
  const parts: [PartName, string, number, number, string][] = [
    [
      'firmness',
      'Firmness',
      Math.min(grade(l.sink, r.sink), grade(l.load, r.load)),
      30,
      `${nice((l.sink / FT) * 60)} ft/min, ${l.load.toFixed(1)} g`,
    ],
    [
      'centerline',
      'Centerline',
      grade(side, r.side),
      15,
      feet(side) < 2 ? 'on the line' : `${feet(side)} ft ${l.side > 0 ? 'right' : 'left'}`,
    ],
    [
      'point',
      'Touchdown point',
      l.past < 0 ? 0 : off >= 0 ? grade(off, r.long) : grade(-off, r.short),
      15,
      l.past < 0
        ? 'before the threshold'
        : off === 0
          ? 'in the zone'
          : `${nice(feet(Math.abs(off)))} ft ${off > 0 ? 'long' : 'short'}`,
    ],
    [
      'speed',
      'Speed and attitude',
      speed * (2 / 3) + (flat ? 0 : 1 / 3),
      15,
      `${Math.abs(fast) < 2 ? 'right speed' : `${Math.round(Math.abs(fast))} kt ${fast > 0 ? 'fast' : 'slow'}`}${flat ? ', nose low' : ''}`,
    ],
    [
      'alignment',
      'Alignment',
      Math.min(grade(Math.abs(l.crab), r.crab), grade(Math.abs(l.drift), r.drift)),
      10,
      Math.abs(l.crab) < 1
        ? 'straight'
        : `${Math.abs(l.crab).toFixed(0)}° to the ${l.crab > 0 ? 'right' : 'left'}`,
    ],
    [
      'bounce',
      'Bounce',
      Math.max(0, 1 - 0.3 * l.bounces - 0.35 * l.bounce),
      10,
      l.bounces
        ? `${l.bounces === 1 ? 'once' : `${l.bounces} times`}, ${Math.max(1, feet(l.bounce))} ft`
        : 'none',
    ],
    [
      'rollout',
      'Rollout',
      l.left ? 0 : grade(l.wander, r.wander),
      5,
      l.left
        ? 'left the runway'
        : l.go
          ? 'took off again'
          : grade(l.wander, r.wander) > 0.7
            ? 'straight'
            : `${feet(l.wander)} ft off the line`,
    ],
  ];
  const done = parts.map(([id, name, share, most, text]) => ({
    ...{ id, name, most, text },
    points: Math.round(share * most),
  }));
  const share = l.steady.speed * 0.4 + l.steady.path * 0.4 + l.steady.setup * 0.2;
  return {
    total: done.reduce((n, p) => n + p.points, 0),
    parts: done,
    approach: {
      share,
      word: share > 0.8 ? 'steady' : share > 0.5 ? 'fairly steady' : 'unsteady',
    },
  };
}

const WELL: Record<PartName, (l: Landing) => string> = {
  firmness: () => 'Softly done: you hardly felt the wheels.',
  centerline: () => 'Right on the centerline.',
  point: () => 'You touched down just where one should.',
  speed: () => 'You came over the runway at the right speed.',
  alignment: () => 'The nose pointed straight down the runway.',
  bounce: () => 'It stayed on the ground at the first touch.',
  rollout: () => 'You kept it straight while it slowed down.',
};

/** Below this a landing was firm, but not hard: 320 ft/min. */
const MILD = 1.63;

/** What to work on. The cause is named where the numbers show it. */
function advice(id: PartName, l: Landing, r: LandingRules): string {
  const fast = l.edgeKt - l.aimKt;
  const off = offZone(l);
  switch (id) {
    case 'firmness':
      if (l.sink < MILD) {
        return 'A little firm. Keep the nose just above the horizon, and give the speed time to go before the touch.';
      }
      if (l.touchKt < l.aimKt - 10) {
        return 'You leveled off too high, and it dropped. Wait with the nose until about 15 ft, raise it once, and let it settle.';
      }
      return l.pitch < 2
        ? 'It came down hard. Raise the nose a little before the wheels touch.'
        : 'It came down hard. Take the power away more slowly, and raise the nose as the runway comes closer.';
    case 'centerline':
      return `You touched down ${feet(Math.abs(l.side))} ft ${l.side > 0 ? 'right' : 'left'} of the line. Small corrections early save large ones late.`;
    case 'point':
      if (off < 0) return 'You came down too early. Keep the power until the runway is below you.';
      return fast > r.fast.good
        ? `You crossed the edge ${Math.round(fast)} knots fast and floated. Take the speed off earlier.`
        : 'You floated past the zone. Take the power away as soon as the runway is below you.';
    case 'speed':
      if (l.pitch < r.pitch && Math.abs(fast) < r.fast.good) {
        return 'The nose wheel came down too early. Raise the nose until it is just above the horizon.';
      }
      return fast > 0
        ? `You were ${Math.round(fast)} knots fast over the edge. Aim for ${Math.round(l.aimKt)}.`
        : `You were ${Math.round(-fast)} knots slow over the edge, close to the stall. Aim for ${Math.round(l.aimKt)}.`;
    case 'alignment':
      return l.crosswindKt > 4
        ? 'The wind came from the side. Bring the nose in line with the runway just before the touch.'
        : 'The nose did not point along the runway. Straighten it before the wheels touch.';
    case 'bounce':
      return 'It jumped off again. After the touch, hold the nose where it is and let the speed go.';
    case 'rollout':
      return 'It ran off the line while rolling. Steer with small steps, and brake gently.';
  }
}

/** One sentence on what went well and one on what to practice, or null when nothing is left to say. */
export function wordsFor(
  l: Landing,
  s: Score,
  r: LandingRules,
): { well: string; next: string | null } {
  const share = (p: Part) => p.points / p.most;
  // Of parts that are alike the one with more points matters more.
  const best = s.parts.toSorted((a, b) => share(b) - share(a) || b.most - a.most)[0]!;
  // Of parts that lost as many points the one that lost the larger share comes first.
  const lost = s.parts.toSorted(
    (a, b) => b.most - b.points - (a.most - a.points) || share(a) - share(b),
  )[0]!;
  return {
    well:
      share(best) > 0.6 ? WELL[best.id](l) : 'You brought it down, and that is what counts first.',
    next: lost.most - lost.points >= 2 ? advice(lost.id, l, r) : null,
  };
}

/** The speed to aim for over the threshold: less when the aircraft is light, more in wind. */
export function aimSpeed(
  r: LandingRules,
  massShare: number,
  flapShare: number,
  headwindKt: number,
): number {
  const full = r.approachKt * Math.sqrt(massShare);
  return full + (1 - flapShare) * r.cleanKt + Math.max(0, Math.min(8, (headwindKt - 8) * 0.5));
}

export const degrees = (rad: number): number => rad / DEG;
