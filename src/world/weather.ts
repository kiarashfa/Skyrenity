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

/** Everything in the air that can be seen, heard and felt. */
export interface Weather extends CloudWeather {
  /** Fog from the ocean: how thick, 0 to 1, and height of its top over the sea at night. */
  fog: number;
  fogTopM: number;
  /** How far one sees through the air near the ground, km. */
  seeKm: number;
  /** Rain and snow, 0 to 1. One is a downpour. */
  rain: number;
  snow: number;
  /** Rain out of single thick clouds, 0 to 1. */
  showers: number;
  /** Thunderstorm, 0 to 1: one is a flash every six seconds. */
  storm: number;
  /** Where the air goes, m/s to the east and to the south: 10 m, 900 m and 3,000 m over the ground. */
  windE: number;
  windS: number;
  aloftE: number;
  aloftS: number;
  highE: number;
  highS: number;
  /** By how much gusts near the ground go beyond the wind, m/s. */
  gust: number;
  /** How strongly warm air rises on a sunny day: 0 not at all, 1 on a good day for gliders. */
  thermals: number;
  /** Warmer than the standard day, K, and the pressure at sea level, hPa. */
  warmK: number;
  pressureHpa: number;
}

export const KNOT = 0.514444;

/** Direction the wind comes from, degrees, and its speed in knots, to m/s east and south. */
export function blow(from: number, knots: number): [east: number, south: number] {
  const a = (from * Math.PI) / 180;
  return [-Math.sin(a) * knots * KNOT, Math.cos(a) * knots * KNOT];
}

type Wind = [from: number, knots: number];
/** Wind near the ground and gusts beyond it, wind at 3,000 and at 10,000 ft; all in knots. */
function winds(ground: Wind, gust: number, aloft: Wind, high: Wind) {
  const [windE, windS] = blow(...ground);
  const [aloftE, aloftS] = blow(...aloft);
  const [highE, highS] = blow(...high);
  return { windE, windS, aloftE, aloftS, highE, highS, gust: gust * KNOT };
}
const day = (thermals: number, warmK: number, pressureHpa: number) => ({
  thermals,
  warmK,
  pressureHpa,
});

const calm = { fog: 0, fogTopM: 208, seeKm: 140, rain: 0, snow: 0, showers: 0, storm: 0 };
const sky = (cover: number, baseM: number, rim: number, wear: number, tall: number) => ({
  cover,
  baseM,
  rim,
  wear,
  tall,
});
const sheets = (middle: number, middleM: number, high: number, highM = 9000) => ({
  middle,
  middleM,
  high,
  highM,
});

export const SKIES = {
  clear: {
    ...calm,
    ...sky(0, 1300, 0.2, 0.8, 0.5),
    ...sheets(0, 4600, 0),
    ...winds([320, 4], 0, [330, 7], [310, 14]),
    ...day(0.4, 2, 1019),
  },
  fair: {
    ...calm,
    ...sky(0.48, 1150, 0.2, 0.62, 0.8),
    ...sheets(0, 4600, 0.3),
    ...winds([297, 14.6], 4, [290, 17], [280, 24]),
    ...day(0.8, 1, 1016),
  },
  broken: {
    ...calm,
    ...sky(0.78, 1000, 0.22, 0.6, 0.42),
    ...sheets(0.4, 4300, 0.35),
    ...winds([290, 12], 5, [285, 21], [275, 30]),
    ...day(0.5, -1, 1012),
  },
  overcast: {
    ...calm,
    ...sky(1, 980, 0.28, 0.45, 0.3),
    ...sheets(1, 4000, 0.5),
    seeKm: 45,
    ...winds([240, 8], 3, [240, 18], [250, 30]),
    ...day(0, -3, 1009),
  },
  towers: {
    ...calm,
    ...sky(0.44, 950, 0.17, 0.68, 1.25),
    ...sheets(0.22, 4600, 0.6, 9500),
    showers: 0.5,
    ...winds([275, 10], 7, [265, 17], [255, 28]),
    ...day(1.3, 4, 1010),
  },
  showers: {
    ...calm,
    ...sky(0.62, 960, 0.19, 0.62, 0.95),
    ...sheets(0.15, 4500, 0.4),
    seeKm: 90,
    showers: 0.95,
    ...winds([285, 13], 8, [275, 24], [265, 34]),
    ...day(0.8, -2, 1006),
  },
  high: {
    ...calm,
    ...sky(0, 1300, 0.2, 0.8, 0.5),
    ...sheets(0.5, 4600, 0.75),
    ...winds([300, 7], 1, [285, 15], [265, 40]),
    ...day(0.6, 3, 1018),
  },
  fog: {
    ...calm,
    ...sky(0, 1300, 0.2, 0.8, 0.5),
    ...sheets(0, 4600, 0.3),
    fog: 1,
    seeKm: 70,
    ...winds([285, 9], 1.5, [290, 11], [300, 12]),
    ...day(0.2, 0, 1015),
  },
  rain: {
    ...calm,
    ...sky(1, 970, 0.28, 0.45, 0.34),
    ...sheets(1, 3900, 0.6),
    seeKm: 9,
    rain: 0.55,
    ...winds([245, 12], 6, [230, 28], [225, 42]),
    ...day(0, -3, 1002),
  },
  storm: {
    ...calm,
    ...sky(1, 960, 0.24, 0.55, 0.9),
    ...sheets(1, 3900, 0.8),
    seeKm: 9,
    rain: 0.5,
    showers: 0.42,
    storm: 0.8,
    ...winds([255, 17], 14, [245, 32], [240, 46]),
    ...day(0.5, 0, 1001),
  },
  snow: {
    ...calm,
    ...sky(1, 960, 0.3, 0.4, 0.3),
    ...sheets(1, 3900, 0.6),
    seeKm: 3.5,
    snow: 0.7,
    ...winds([325, 9], 4, [320, 19], [310, 30]),
    ...day(0, -14, 1008),
  },
  crosswind: {
    ...calm,
    ...sky(0.4, 1250, 0.2, 0.64, 0.7),
    ...sheets(0.1, 4600, 0.35),
    ...winds([222, 15], 8, [230, 27], [240, 36]),
    ...day(0.6, 0, 1011),
  },
} as const satisfies Record<string, Weather>;

export type SkyKind = keyof typeof SKIES;
export const SKY_KINDS = Object.keys(SKIES) as SkyKind[];

/** Share of the light of the sky that the clouds keep away from the ground, 0 to 1. */
export const shut = (w: Pick<CloudWeather, 'cover' | 'middle'>): number =>
  1 - (1 - w.cover ** 1.5) * (1 - 0.6 * w.middle ** 1.5);

const GLIDING = [
  ...(['cover', 'baseM', 'middle', 'middleM', 'high', 'highM', 'wear'] as const),
  ...(['fog', 'fogTopM', 'seeKm', 'rain', 'snow', 'showers', 'storm'] as const),
  ...(['windE', 'windS', 'aloftE', 'aloftS', 'highE', 'highS', 'gust'] as const),
  ...(['thermals', 'warmK', 'pressureHpa'] as const),
];

/**
 * Rain comes in waves: now denser, now thinner, over some seconds. Around 1, for a time in seconds. No
 * two waves are alike, because the beats never meet again.
 */
export function waveAt(t: number): number {
  const long = Math.sin(t * 0.61 + 1.3) * 0.6 + Math.sin(t * 0.233) * 0.55;
  const short = Math.sin(t * 1.73 + 0.4) * Math.sin(t * 0.41 + 2);
  return Math.max(0.35, Math.min(1.5, 0.95 + 0.34 * long + 0.22 * short));
}

/** What rain and snow leave on the ground, 0 to 1 each. */
export class Soak {
  wet = 0;
  white = 0;

  /** Ground is wet within a minute or two and needs much longer to dry. */
  step(dt: number, w: Pick<Weather, 'rain' | 'snow'>): void {
    const rain = Math.min(1, w.rain * 2.5);
    const to = Math.max(rain, w.snow * 0.4);
    this.wet += (to - this.wet) * (1 - Math.exp(-dt / (to > this.wet ? 40 : 400)));
    const snow = Math.min(1, w.snow * 1.6);
    this.white += (snow - this.white) * (1 - Math.exp(-dt / (snow > this.white ? 120 : 200)));
  }

  /** As if this weather had been there for hours. */
  settle(w: Pick<Weather, 'rain' | 'snow'>): void {
    this.wet = Math.max(Math.min(1, w.rain * 2.5), w.snow * 0.4);
    this.white = Math.min(1, w.snow * 1.6);
  }
}

/** Moves the heights and shares of one sky toward another, so that weather comes and goes slowly. */
export function driftTo(now: Weather, to: Weather, share: number): boolean {
  let moved = false;
  for (const k of GLIDING) {
    const gap = to[k] - now[k];
    const least = k.endsWith('M') ? 0.5 : k === 'seeKm' ? 0.05 : 0.001;
    if (gap === 0) continue;
    now[k] = Math.abs(gap) < least ? to[k] : now[k] + gap * share;
    moved = true;
  }
  return moved;
}
