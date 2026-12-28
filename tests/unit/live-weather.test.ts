import { afterEach, describe, expect, it, vi } from 'vitest';
import { windFrom } from '../../src/world/air-flow.ts';
import { askLive, readLive } from '../../src/world/live-weather.ts';
import {
  fromOwn,
  type OwnWeather,
  RANGES,
  readChoice,
  toOwn,
} from '../../src/world/own-weather.ts';
import { KNOT, SKIES, SKY_KINDS } from '../../src/world/weather.ts';

/** A wet winter day at San Francisco airport, as the service told it. */
const WET = {
  elevation: 1,
  current: {
    time: '2026-12-28T20:15',
    interval: 900,
    ...{ temperature_2m: 11.9, dew_point_2m: 8.9, rain: 0.8, showers: 0, snowfall: 0 },
    ...{ weather_code: 63, cloud_cover_low: 100, cloud_cover_mid: 100, cloud_cover_high: 100 },
    ...{ pressure_msl: 1008.5, visibility: 3300, cape: 10, boundary_layer_height: 780 },
    ...{ wind_speed_10m: 5.79, wind_direction_10m: 236, wind_gusts_10m: 13.4 },
    ...{ wind_speed_925hPa: 13.7, wind_direction_925hPa: 243 },
    ...{ wind_speed_700hPa: 25.38, wind_direction_700hPa: 172 },
  },
};
const day = (change: Record<string, unknown>) =>
  readLive({ ...WET, current: { ...WET.current, ...change } });

describe('live weather', () => {
  it('reads a rainy day', () => {
    const w = readLive(WET);
    expect(w.cover).toBe(1);
    expect(w.rain).toBeGreaterThan(0.35);
    expect(w.rain).toBeLessThan(0.65);
    expect(w.seeKm).toBeCloseTo(3.3, 1);
    expect(w.showers + w.snow + w.storm + w.fog).toBe(0);
    const wind = windFrom(w.windE, w.windS);
    expect(wind.from).toBeCloseTo(236, 3);
    expect(wind.speed).toBeCloseTo(5.79, 3);
    expect(w.gust).toBeCloseTo(7.61, 2);
    expect(windFrom(w.highE, w.highS).from).toBeCloseTo(172, 3);
    expect(w.pressureHpa).toBe(1008.5);
    expect(15 + w.warmK).toBeCloseTo(11.9, 1);
  });

  it('knows sun, fog, snow, showers and thunder', () => {
    const clear = { cloud_cover_low: 0, cloud_cover_mid: 0, cloud_cover_high: 0, rain: 0 };
    const sunny = day({ ...clear, weather_code: 0, visibility: 24140, dew_point_2m: -2 });
    expect(sunny.cover + sunny.rain + sunny.fog + sunny.middle).toBe(0);
    expect(sunny.seeKm).toBeGreaterThan(100);
    expect(day({ weather_code: 45, visibility: 300, rain: 0 }).fog).toBe(1);
    const snow = day({ weather_code: 73, snowfall: 0.4, rain: 0 });
    expect(snow.snow).toBeGreaterThan(0.4);
    expect(snow.rain).toBe(0);
    const shower = day({ weather_code: 81, showers: 1, rain: 0, cloud_cover_low: 60 });
    expect(shower.showers).toBeGreaterThan(0.4);
    expect(shower.rain).toBe(0);
    expect(day({ weather_code: 95, cape: 1500 }).storm).toBeGreaterThan(0.5);
  });

  it('keeps its layers in order and all numbers sane, whatever is missing', () => {
    const least = { temperature_2m: 20, wind_speed_10m: 3, wind_direction_10m: 90 };
    for (const w of [readLive({ current: least }), day({ dew_point_2m: -30 }), readLive(WET)]) {
      for (const v of Object.values(w)) expect(Number.isFinite(v)).toBe(true);
      expect(w.middleM).toBeGreaterThan(w.baseM + 2000);
      expect(w.highM).toBeGreaterThan(w.middleM + 2000);
    }
  });

  it('refuses an answer without the main numbers', () => {
    for (const bad of [null, {}, { current: {} }, { current: { temperature_2m: 'warm' } }]) {
      expect(() => readLive(bad)).toThrow();
    }
  });
});

describe('asking for it', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the place of the flight, rounded, and nothing else', async () => {
    const asked = vi.fn(async (_url: string, _init: RequestInit) => Response.json(WET));
    vi.stubGlobal('fetch', asked);
    expect((await askLive(37.614038, -122.358343)).cover).toBe(1);
    const [url, init] = asked.mock.calls[0]!;
    const q = new URL(url);
    expect(q.host).toBe('api.open-meteo.com');
    expect(q.searchParams.get('latitude')).toBe('37.61');
    expect(q.searchParams.get('longitude')).toBe('-122.36');
    expect([...q.searchParams.keys()].toSorted()).toEqual(
      ['current', 'latitude', 'longitude', 'timezone', 'wind_speed_unit'].toSorted(),
    );
    expect(init.credentials).toBe('omit');
  });

  it('tells when the service does not answer', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
    await expect(askLive(37, -122)).rejects.toThrow('503');
  });
});

describe('a sky of one’s own', () => {
  it('begins as the sky it is copied from', () => {
    for (const k of SKY_KINDS) {
      const [w, back] = [SKIES[k], fromOwn(toOwn(SKIES[k]))];
      expect(Math.abs(back.cover - w.cover)).toBeLessThan(0.03);
      expect(Math.abs(back.baseM - w.baseM)).toBeLessThan(20);
      expect(Math.abs(back.gust - w.gust)).toBeLessThan(0.3);
      expect(Math.hypot(back.windE - w.windE, back.windS - w.windS)).toBeLessThan(0.9);
      expect(Math.abs(back.warmK - w.warmK)).toBeLessThan(0.6);
      expect(back.middleM).toBeGreaterThan(back.baseM + 2000);
      expect(back.highM).toBeGreaterThan(back.middleM + 2000);
    }
  });

  it('stays on its sliders at both ends', () => {
    for (const end of [0, 1] as const) {
      const o = Object.fromEntries(
        Object.entries(RANGES).map(([k, r]) => [k, r[end]]),
      ) as unknown as OwnWeather;
      const w = fromOwn(o);
      for (const v of Object.values(w)) expect(Number.isFinite(v)).toBe(true);
      expect(Math.hypot(w.windE, w.windS) / KNOT).toBeCloseTo(RANGES.windKt[end], 3);
    }
  });

  it('reads what was stored and mends what makes no sense', () => {
    expect(readChoice(null)).toMatchObject({ source: 'preset', id: 'fair' });
    expect(readChoice({ source: 'live', id: 'toString' })).toMatchObject({
      source: 'live',
      id: 'fair',
    });
    const c = readChoice({
      source: 'own',
      id: 'rain',
      own: { windKt: 999, low: 'much', fog: 0.5 },
    });
    expect(c.own.windKt).toBe(40);
    expect(c.own.low).toBe(1);
    expect(c.own.fog).toBe(0.5);
    expect(readChoice(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });
});
