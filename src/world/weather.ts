/** The clouds of a sky, as numbers that every part of the simulator reads the same way. */
export interface CloudWeather {
  /** Low clouds: share of the sky, 0 to 1, and height of their foot above sea level. */
  cover: number;
  baseM: number;
  /** Width of the soft rim, how much fine structure wears it away, and the height of the towers. */
  rim: number;
  wear: number;
  tall: number;
  /** Fields of small clouds at middle height, and ice clouds far above: share of the sky. */
  middle: number;
  middleM: number;
  high: number;
  highM: number;
}

export const SKIES = {
  clear: {
    cover: 0,
    baseM: 1300,
    rim: 0.2,
    wear: 0.8,
    tall: 0.5,
    middle: 0,
    middleM: 4600,
    high: 0,
    highM: 9000,
  },
  fair: {
    cover: 0.48,
    baseM: 1150,
    rim: 0.2,
    wear: 0.62,
    tall: 0.8,
    middle: 0,
    middleM: 4600,
    high: 0.3,
    highM: 9000,
  },
  broken: {
    cover: 0.78,
    baseM: 1000,
    rim: 0.22,
    wear: 0.6,
    tall: 0.42,
    middle: 0.4,
    middleM: 4300,
    high: 0.35,
    highM: 9000,
  },
  overcast: {
    cover: 1,
    baseM: 850,
    rim: 0.28,
    wear: 0.45,
    tall: 0.3,
    middle: 1,
    middleM: 4000,
    high: 0.5,
    highM: 9000,
  },
  towers: {
    cover: 0.44,
    baseM: 950,
    rim: 0.17,
    wear: 0.68,
    tall: 1.25,
    middle: 0.22,
    middleM: 4600,
    high: 0.6,
    highM: 9500,
  },
  high: {
    cover: 0,
    baseM: 1300,
    rim: 0.2,
    wear: 0.8,
    tall: 0.5,
    middle: 0.5,
    middleM: 4600,
    high: 0.75,
    highM: 9000,
  },
} as const satisfies Record<string, CloudWeather>;

export type SkyKind = keyof typeof SKIES;
export const SKY_KINDS = Object.keys(SKIES) as SkyKind[];

/** Share of the light of the sky that the clouds keep away from the ground, 0 to 1. */
export const shut = (w: Pick<CloudWeather, 'cover' | 'middle'>): number =>
  1 - (1 - w.cover ** 1.5) * (1 - 0.6 * w.middle ** 1.5);

/** Moves the heights and shares of one sky toward another, so that weather comes and goes slowly. */
export function driftTo(now: CloudWeather, to: CloudWeather, share: number): boolean {
  let moved = false;
  for (const k of ['cover', 'baseM', 'middle', 'middleM', 'high', 'highM', 'wear'] as const) {
    const gap = to[k] - now[k];
    const least = k.endsWith('M') ? 0.5 : 0.001;
    if (gap === 0) continue;
    now[k] = Math.abs(gap) < least ? to[k] : now[k] + gap * share;
    moved = true;
  }
  return moved;
}
