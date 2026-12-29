import { windFrom } from './air-flow.ts';
import { blow, KNOT, SKIES, type SkyKind, type Weather } from './weather.ts';

const FT = 0.3048;
const HPA = 33.8639;
const MILE = 1.609344;

/** A sky as a person sets it: shares from 0 to 1, heights in feet, winds in knots. */
export interface OwnWeather {
  low: number;
  baseFt: number;
  towers: number;
  middle: number;
  high: number;
  fog: number;
  seeMi: number;
  rain: number;
  showers: number;
  snow: number;
  storm: number;
  /** Where the wind comes from, degrees, and its speed: near the ground, at 3,000 and at 10,000 ft. */
  windFrom: number;
  windKt: number;
  aloftFrom: number;
  aloftKt: number;
  highFrom: number;
  highKt: number;
  /** Gusts go this much beyond the wind. */
  gustKt: number;
  thermals: number;
  celsius: number;
  inHg: number;
}

/** Least, most and step of each number. */
export const RANGES: Record<keyof OwnWeather, readonly [number, number, number]> = {
  low: [0, 1, 0.05],
  baseFt: [1000, 9000, 100],
  towers: [0, 1, 0.05],
  middle: [0, 1, 0.05],
  high: [0, 1, 0.05],
  fog: [0, 1, 0.05],
  seeMi: [1, 90, 1],
  rain: [0, 1, 0.05],
  showers: [0, 1, 0.05],
  snow: [0, 1, 0.05],
  storm: [0, 1, 0.05],
  windFrom: [0, 350, 10],
  windKt: [0, 40, 1],
  aloftFrom: [0, 350, 10],
  aloftKt: [0, 60, 1],
  highFrom: [0, 350, 10],
  highKt: [0, 90, 1],
  gustKt: [0, 25, 1],
  thermals: [0, 1.5, 0.1],
  celsius: [-25, 42, 1],
  inHg: [28.5, 30.8, 0.01],
};

export const KEYS = Object.keys(RANGES) as (keyof OwnWeather)[];

/** Puts a number on the scale of its slider. */
function fit(key: keyof OwnWeather, v: number): number {
  const [least, most, step] = RANGES[key];
  const on = Math.round(v / step) * step;
  return +Math.max(least, Math.min(most, on)).toFixed(2);
}

/** A sky as the numbers of the editor, to begin from. */
export function toOwn(w: Weather): OwnWeather {
  const near = windFrom(w.windE, w.windS);
  const aloft = windFrom(w.aloftE, w.aloftS);
  const high = windFrom(w.highE, w.highS);
  const own: OwnWeather = {
    low: w.cover,
    baseFt: w.baseM / FT,
    towers: (w.tall - 0.25) / 1,
    middle: w.middle,
    high: w.high,
    fog: w.fog,
    seeMi: w.seeKm / MILE,
    rain: w.rain,
    showers: w.showers,
    snow: w.snow,
    storm: w.storm,
    windFrom: near.from,
    windKt: near.speed / KNOT,
    aloftFrom: aloft.from,
    aloftKt: aloft.speed / KNOT,
    highFrom: high.from,
    highKt: high.speed / KNOT,
    gustKt: w.gust / KNOT,
    thermals: w.thermals,
    celsius: 15 + w.warmK,
    inHg: w.pressureHpa / HPA,
  };
  for (const k of KEYS) own[k] = fit(k, k.endsWith('From') ? own[k] % 355 : own[k]);
  return own;
}

export function fromOwn(o: OwnWeather): Weather {
  const [windE, windS] = blow(o.windFrom, o.windKt);
  const [aloftE, aloftS] = blow(o.aloftFrom, o.aloftKt);
  const [highE, highS] = blow(o.highFrom, o.highKt);
  const closed = Math.max(0, Math.min(1, (o.low - 0.75) / 0.25));
  const baseM = o.baseFt * FT;
  return {
    cover: o.low < 0.03 ? 0 : o.low,
    baseM,
    // Closed skies are soft, single clouds have a clear edge.
    rim: 0.2 + 0.08 * closed,
    wear: 0.64 - 0.19 * closed,
    tall: 0.25 + o.towers,
    middle: o.middle,
    middleM: Math.max(4300, baseM + 2800),
    high: o.high,
    highM: Math.max(9200, baseM + 6000),
    fog: o.fog,
    fogTopM: SKIES.fog.fogTopM,
    seeKm: o.seeMi * MILE,
    rain: o.rain,
    snow: o.snow,
    showers: o.showers,
    storm: o.storm,
    ...{ windE, windS, aloftE, aloftS, highE, highS },
    gust: o.gustKt * KNOT,
    thermals: o.thermals,
    warmK: o.celsius - 15,
    pressureHpa: o.inHg * HPA,
  };
}

/** What a player has picked: a sky from the list, one of their own, or the weather outside. */
export interface WeatherChoice {
  source: 'preset' | 'own' | 'live';
  id: SkyKind;
  own: OwnWeather;
}

/** Reads a stored choice; what is missing or makes no sense becomes the usual sky. */
export function readChoice(stored: unknown): WeatherChoice {
  const s = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<
    string,
    unknown
  >;
  const id = typeof s['id'] === 'string' && Object.hasOwn(SKIES, s['id']) ? s['id'] : 'fair';
  const source = s['source'] === 'own' || s['source'] === 'live' ? s['source'] : 'preset';
  const own = toOwn(SKIES[id as SkyKind]);
  const given = (s['own'] ?? {}) as Record<string, unknown>;
  for (const k of KEYS) {
    const v = given[k];
    if (typeof v === 'number' && Number.isFinite(v)) own[k] = fit(k, v);
  }
  return { source, id: id as SkyKind, own };
}
