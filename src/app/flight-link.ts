import { CARDINAL_PAINT } from '../data/aircraft/cessna-177b-paint.ts';
import { NOW } from '../data/hours.ts';
import { Ghost } from '../game/ghost.ts';
import { HELP, type Help, type HelpLevel, levelOf } from '../sim/flight/help.ts';
import { KEYS, type OwnWeather, readChoice, type WeatherChoice } from '../world/own-weather.ts';
import { type FlightPlan, readPlan } from './flight-plan.ts';

/** Everything a flight begins with. */
export interface FlightSetup {
  plan: FlightPlan;
  /** Of the summer day the pages show, or `NOW`. */
  hour: number;
  weather: WeatherChoice;
  help: Help;
  /** Engine off at the start. */
  cold: boolean;
  paint: string;
}

export interface SharedFlight {
  setup: FlightSetup;
  ghost: Ghost | null;
  /** Points of the landing at its end. */
  points: number | null;
  /** The ghost in it could not be read. */
  damaged: boolean;
}

const VERSION = 1;
/** Longer links are cut by programs they are sent with, or not opened. */
export const LONGEST = 8000;
/** No ghost is larger than this once it is unpacked, bytes. */
const LARGEST = 400_000;
/** A hundred years of hours: enough for every "now". */
const HOURS = 876_000;

const LEVELS = ['always', 'keys', 'never'] as const;
const GUARDS = ['firm', 'soft', 'off'] as const;
const FLAGS = ['rudder', 'hold', 'limits', 'engine', 'calm'] as const;

/** A level by its name, a mix of one's own as seven digits. */
function helpText(h: Help): string {
  const mix = [LEVELS.indexOf(h.level), GUARDS.indexOf(h.guard), ...FLAGS.map((k) => +h[k])];
  return levelOf(h) ?? mix.join('');
}
function readHelp(text: string | null): Help {
  if (text && Object.hasOwn(HELP, text)) return { ...HELP[text as HelpLevel] };
  if (!/^[0-2]{2}[01]{5}$/.test(text ?? '')) return { ...HELP.assisted };
  const n = [...text!].map(Number);
  const flags = Object.fromEntries(FLAGS.map((k, i) => [k, n[i + 2] === 1]));
  return {
    ...(flags as Pick<Help, (typeof FLAGS)[number]>),
    level: LEVELS[n[0]!]!,
    guard: GUARDS[n[1]!]!,
  };
}

const skyText = (w: WeatherChoice): string =>
  w.source === 'own' ? KEYS.map((k) => w.own[k]).join('_') : w.source === 'live' ? 'live' : w.id;
function readSky(text: string | null): WeatherChoice {
  if (text === 'live') return readChoice({ source: 'live' });
  if (!text?.includes('_')) return readChoice({ source: 'preset', id: text });
  const n = text.split('_').map(Number);
  const own = Object.fromEntries(KEYS.map((k, i) => [k, n[i]])) as Partial<OwnWeather>;
  return readChoice({ source: 'own', own });
}

/** Sends bytes through a stream of the browser. Stops when more comes out than anybody needs. */
async function through(bytes: Uint8Array, by: CompressionStream | DecompressionStream) {
  const out = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(by).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await out.read();
    if (done) break;
    parts.push(value);
    if ((size += value.length) > LARGEST) {
      await out.cancel();
      throw new RangeError('This is too large for a ghost');
    }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/** A ghost as text, for a link or the logbook, and back. */
export async function ghostText(g: Ghost): Promise<string> {
  const small = await through(g.bytes(), new CompressionStream('deflate-raw'));
  let text = '';
  for (const b of small) text += String.fromCharCode(b);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export async function readGhost(text: string): Promise<Ghost | null> {
  try {
    const plain = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
    const small = Uint8Array.from(plain, (c) => c.charCodeAt(0));
    return Ghost.read(await through(small, new DecompressionStream('deflate-raw')));
  } catch {
    return null;
  }
}

/** A flight as the part of an address after `#`, which a browser never sends to a server. */
export async function writeFlight(
  { plan, hour, weather, help, cold, paint }: FlightSetup,
  ghost: Ghost | null = null,
  points: number | null = null,
): Promise<string> {
  const q = new URLSearchParams({ v: String(VERSION), from: plan.from });
  if (plan.runway) q.set('runway', plan.runway);
  if (plan.final) q.set('final', String(Math.round(plan.final)));
  if (plan.to) q.set('to', plan.to);
  for (const v of plan.via ?? []) {
    const at = [v.lat, v.lon].map((d) => d.toFixed(5));
    q.append('via', [v.id, ...at, v.kind ?? '', v.name].join(','));
  }
  if (plan.cruiseFt) q.set('high', String(plan.cruiseFt));
  q.set('hour', hour === NOW ? 'now' : String(hour));
  q.set('sky', skyText(weather));
  q.set('help', helpText(help));
  if (cold) q.set('engine', 'off');
  q.set('paint', paint);
  if (points !== null) q.set('points', String(points));
  if (ghost) q.set('ghost', await ghostText(ghost));
  return q.toString();
}

/**
 * Reads what `writeFlight` has written. What is missing or makes no sense becomes what is usual.
 * Null when it is no flight at all, `newer` when a later version of the simulator wrote it.
 */
export async function readFlight(text: string): Promise<SharedFlight | 'newer' | null> {
  const q = new URLSearchParams(text.replace(/^#/, ''));
  const version = Number(q.get('v') ?? NaN);
  if (!Number.isInteger(version) || version < 1 || !q.has('from')) return null;
  if (version > VERSION) return 'newer';
  const number = (k: string, least: number, most: number): number | null => {
    const v = q.has(k) ? Number(q.get(k)) : NaN;
    return Number.isFinite(v) && v >= least && v <= most ? v : null;
  };
  const kept = q.get('ghost');
  const ghost = kept ? await readGhost(kept) : null;
  return {
    setup: {
      plan: readPlan({
        from: q.get('from') ?? '',
        runway: q.get('runway'),
        to: q.get('to'),
        final: number('final', 1, 1e6),
        via: q.getAll('via').map((t) => {
          const [id = '', lat, lon, kind, ...name] = t.split(',');
          const at = { lat: Number(lat), lon: Number(lon) };
          return { id, name: name.join(','), ...at, ...(kind === 'vor' && { kind }) };
        }),
        ...(q.has('high') && { cruiseFt: Number(q.get('high')) }),
      }),
      hour: q.get('hour') === 'now' ? NOW : (number('hour', 0, HOURS) ?? 26.2),
      weather: readSky(q.get('sky')),
      help: readHelp(q.get('help')),
      cold: q.get('engine') === 'off',
      paint: (CARDINAL_PAINT.find((p) => p.id === q.get('paint')) ?? CARDINAL_PAINT[0]!).id,
    },
    ghost,
    points: number('points', 0, 100),
    damaged: !!kept && !ghost,
  };
}

const FORMAT = 'skyrenity-shared-flight';

/** For flights that are too long for a link: the same words in a file. */
export const flightFile = (text: string): string =>
  JSON.stringify({ format: FORMAT, version: VERSION, flight: text });
export function readFlightFile(content: string): string | null {
  try {
    const f = JSON.parse(content) as Record<string, unknown>;
    return f['format'] === FORMAT && typeof f['flight'] === 'string' ? f['flight'] : null;
  } catch {
    return null;
  }
}
