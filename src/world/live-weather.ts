import { type Weather, blow, KNOT, SKIES } from './weather.ts';

/** Forecasts and present weather for any place, free for non-commercial use: https://open-meteo.com */
const SERVICE = 'https://api.open-meteo.com/v1/forecast';
/** Seconds until the service counts as out of reach. */
const PATIENCE = 8;

const ASKED = [
  ...['temperature_2m', 'dew_point_2m', 'pressure_msl', 'visibility', 'weather_code'],
  ...['cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'cape', 'boundary_layer_height'],
  ...['rain', 'showers', 'snowfall', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'],
  ...['wind_speed_925hPa', 'wind_direction_925hPa', 'wind_speed_700hPa', 'wind_direction_700hPa'],
];

const share = (v: number) => Math.max(0, Math.min(1, v));

/** Rain in mm an hour to the scale of the sky: 0.5 is light, 3 is plain rain, 25 a downpour. */
const hard = (rate: number) => (rate < 0.05 ? 0 : share(0.15 + 0.22 * Math.log(1 + rate)));

/** What the service says, turned into a sky. Throws when the most important numbers are missing. */
export function readLive(reply: unknown): Weather {
  const { current, elevation } = (reply ?? {}) as {
    current?: Record<string, unknown>;
    elevation?: unknown;
  };
  const maybe = (key: string): number | null => {
    const v = current?.[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const must = (key: string): number => {
    const v = maybe(key);
    if (v === null) throw new Error(`The weather has no ${key}`);
    return v;
  };
  const temperature = must('temperature_2m');
  const speed = must('wind_speed_10m');
  const from = must('wind_direction_10m');
  const ground = typeof elevation === 'number' ? Math.max(0, elevation) : 0;
  const spread = Math.max(0, temperature - (maybe('dew_point_2m') ?? temperature - 8));
  const code = maybe('weather_code') ?? 0;
  const perHour = 3600 / (maybe('interval') ?? 900);

  const low = share((maybe('cloud_cover_low') ?? 0) / 100);
  const thunder = code >= 95;
  const cape = maybe('cape') ?? 0;
  const closed = low > 0.92;
  const cover = low < 0.06 ? 0 : closed ? 1 : 0.34 + 0.52 * low;

  const showery = thunder || (code >= 80 && code <= 82);
  const wet = Math.max(maybe('rain') ?? 0, 0) * perHour;
  const showers = Math.max(maybe('showers') ?? 0, 0) * perHour;
  const flakes = Math.max(maybe('snowfall') ?? 0, 0) * perHour;
  const snow = flakes > 0.02 ? share(0.3 + 0.25 * Math.log(1 + 3 * flakes)) : 0;

  const seen = (maybe('visibility') ?? 24_000) / 1000;
  const foggy = code === 45 || code === 48 || seen < 1;
  // The service does not look farther than about 24 km; beyond that dry air is clearer.
  const seeKm = seen > 16 ? 45 + 95 * share(spread / 14) : Math.max(1.5, seen);

  const wind = (key: string): [number, number] | null => {
    const [v, d] = [maybe(`wind_speed_${key}`), maybe(`wind_direction_${key}`)];
    return v === null || v < 0 || d === null ? null : blow(d, v / KNOT);
  };
  const near = blow(from, speed / KNOT);
  const aloft = wind('925hPa') ?? ([near[0] * 1.5, near[1] * 1.5] as const);
  const far = wind('700hPa') ?? aloft;
  // Cloud begins where rising air has cooled down to its dew point.
  const base = ground + Math.max(330, Math.min(2600, 125 * spread + 40));
  return {
    ...SKIES.clear,
    cover,
    baseM: base,
    rim: closed ? 0.28 : 0.2,
    wear: closed ? 0.45 : 0.62,
    tall: Math.min(1.25, (closed && !thunder ? 0.3 : 0.5) + cape / 1800),
    middle: share((maybe('cloud_cover_mid') ?? 0) / 100),
    middleM: Math.max(4300, base + 2800),
    high: share((maybe('cloud_cover_high') ?? 0) / 100) * 0.85,
    highM: 9200,
    fog: foggy ? 1 : 0,
    seeKm: foggy ? Math.max(seeKm, 6) : seeKm,
    rain:
      snow > 0
        ? 0
        : Math.max(showery ? 0 : hard(wet + showers), code >= 51 && code < 60 ? 0.16 : 0),
    snow,
    showers: showery ? Math.max(0.5, hard(wet + showers) * 1.4) : 0,
    storm: thunder ? (code > 95 ? 0.9 : 0.6) : 0,
    windE: near[0],
    windS: near[1],
    aloftE: aloft[0],
    aloftS: aloft[1],
    highE: far[0],
    highS: far[1],
    gust: Math.max(0, Math.min(14, (maybe('wind_gusts_10m') ?? speed * 1.3) - speed)),
    thermals: Math.min(1.3, (maybe('boundary_layer_height') ?? 500) / 1500) * (closed ? 0.2 : 1),
    warmK: temperature - 15 + 0.0065 * ground,
    pressureHpa: Math.max(940, Math.min(1060, maybe('pressure_msl') ?? 1013.25)),
  };
}

/** Asks for the present weather at a place of the flight. Only that place is sent, to about a kilometer. */
export async function askLive(latDeg: number, lonDeg: number): Promise<Weather> {
  const q = new URLSearchParams({
    latitude: latDeg.toFixed(2),
    longitude: lonDeg.toFixed(2),
    current: ASKED.join(','),
    wind_speed_unit: 'ms',
    timezone: 'GMT',
  });
  const reply = await fetch(`${SERVICE}?${q}`, {
    signal: AbortSignal.timeout(PATIENCE * 1000),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!reply.ok) throw new Error(`${reply.status} from the weather service`);
  return readLive(await reply.json());
}
