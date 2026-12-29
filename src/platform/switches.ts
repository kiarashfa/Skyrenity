const SKY_NAMES = [
  ...(['clear', 'fair', 'broken', 'overcast', 'towers', 'high'] as const),
  ...(['fog', 'showers', 'rain', 'storm', 'snow', 'crosswind'] as const),
];
type SkyName = (typeof SKY_NAMES)[number];

/** Settings given in the address, for tests and measurements. */
export interface Switches {
  bench: string | null;
  mode: 'smooth' | 'rich';
  /** Fixes the quality level and turns the automatic control off. */
  quality: number | null;
  /** Drawn pixels, in millions. */
  pixels: number | null;
  order: 'cockpit' | 'world';
  aa: 'none' | 'msaa2' | 'msaa4' | 'temporal' | null;
  /** Size of the cloud picture against the screen; 0 turns clouds off. */
  clouds: number | null;
  steps: number | null;
  tiles: 'bc1' | 'rgba';
  stats: boolean;
  /** Length of a measured flight. */
  seconds: number;
  /** Holds the aircraft still: latitude, longitude, height in meters, heading, pitch. */
  at: number[] | null;
  /** Hour of the day in UTC. */
  hour: number | null;
  /** How fast the time of day runs, 1 without it. */
  rate: number | null;
  sky: SkyName | null;
  /** Color format of the scene: 32 or 64 bits per pixel. */
  color: 'small' | 'wide';
  view: 'cockpit' | 'outside' | null;
  look: 'natural' | 'cinematic' | null;
  /** Parts of the weather that are left out, to compare: names with commas. */
  off: ReadonlySet<string>;
  pack: string;
  /** Name of a paint scheme of the aircraft. */
  paint: string | null;
  /** Name of a cabin trim, and how much the cabin has been used, 0 to 1. */
  trim: string | null;
  wear: number | null;
  /** Which moving map is in the cabin. */
  gps: 'dash' | 'yoke' | null;
  /** Parts on the outside, as `com:bent,wheels:none`. */
  fit: Record<string, string>;
  /** Those on board, left then right: `w6/w-pilot/glasses,m1/m-denim`. */
  crew: { head?: string; outfit?: string; glasses?: boolean }[];
}

function numbers(text: string | null): number[] | null {
  const v = text?.split(',').map(Number) ?? [];
  return v.length >= 4 && v.every(Number.isFinite) ? v : null;
}

export function readSwitches(search: string): Switches {
  const q = new URLSearchParams(search);
  const num = (k: string): number | null => {
    const v = q.get(k);
    return v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v);
  };
  const one = <T extends string>(k: string, options: readonly T[]): T | null =>
    options.find((o) => o === q.get(k)) ?? null;
  return {
    bench: q.get('bench'),
    mode: one('mode', ['smooth', 'rich']) ?? 'smooth',
    quality: num('quality'),
    pixels: num('pixels'),
    order: one('order', ['cockpit', 'world']) ?? 'cockpit',
    aa: one('aa', ['none', 'msaa2', 'msaa4', 'temporal']),
    clouds: q.get('clouds') === 'off' ? 0 : num('clouds'),
    steps: num('steps'),
    tiles: one('tiles', ['bc1', 'rgba']) ?? 'bc1',
    stats: q.get('stats') === '1',
    seconds: num('seconds') ?? 20,
    at: numbers(q.get('at')),
    hour: num('hour'),
    rate: num('rate'),
    sky: one('sky', SKY_NAMES),
    color: one('color', ['small', 'wide']) ?? 'small',
    view: one('view', ['cockpit', 'outside']),
    look: one('look', ['natural', 'cinematic']),
    off: new Set(q.get('off')?.split(',') ?? []),
    pack: q.get('pack') ?? 'bay',
    paint: q.get('paint'),
    trim: q.get('trim'),
    wear: num('wear'),
    gps: one('gps', ['dash', 'yoke']),
    fit: Object.fromEntries(
      (q.get('fit') ?? '').split(',').flatMap((p) => (p.includes(':') ? [p.split(':')] : [])),
    ),
    crew: (q.get('crew') ?? '').split(',').flatMap((one) => {
      const [head, outfit, more] = one.split('/');
      return head ? [{ head, outfit, glasses: more === 'glasses' }] : [];
    }),
  };
}
