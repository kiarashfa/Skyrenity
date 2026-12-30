import {
  airliner,
  altitude,
  type Callsign,
  clipOf,
  clockOf,
  codeOf,
  frequency,
  handOf,
  letterOf,
  line,
  miles,
  pressure,
  queueOf,
  runway,
  sideOf,
  small,
  taxiways,
  typeName,
  type Value,
  windOf,
  word,
} from './line.ts';
import { type Company, MAKERS, TAILS } from './callsigns.ts';
import { COMMON, PILOT, TOWER, WEATHER, WORDS } from './phrases.ts';
import type { StationFacts } from './place.ts';

export interface Places {
  facts: readonly StationFacts[];
  /** Names of all runway ends and taxiways. */
  runways: readonly string[];
  taxiways: readonly string[];
  companies: readonly Company[];
  /** Mark of the own aircraft. */
  mark: string;
}

const upTo = (n: number, from = 1) => Array.from({ length: n - from + 1 }, (_, k) => from + k);
const unique = <T>(list: readonly T[]) => [...new Set(list)];

/** All numbers of flights, alone and with "heavy" after them. */
const numbers = (name: string): Value[] =>
  [true, false].flatMap((heavy) => [
    ...upTo(99, 0).map((n) => airliner(name, 100 * (1 + (n % 27)) + n, heavy).short),
    ...upTo(9).map((n) => airliner(name, 100 + n, heavy).short),
  ]);

/** Values that often end a sentence: they are recorded with a falling voice as well. */
const FALLING = new Set([
  'me',
  'runway',
  'khz',
  'way',
  'letter',
  'plan',
  'why',
  'sky',
  'hand',
  'place',
  'station',
]);

/** Everything that can be said, piece by piece: what has to be recorded for a voice. */
export function vocabulary(p: Places, europe: boolean): string[] {
  const names = unique(p.companies.filter((c) => !europe || c.european).map((c) => c.callsign));
  const calls: Value[] = [...names.map((n) => airliner(n, 100, true).short), ...numbers(names[0]!)];
  const both = (c: Callsign) => [c.full, c.short];
  if (!europe) {
    calls.push(...both(small('Cessna', p.mark)));
    calls.push(
      ...unique(Object.values(MAKERS).flat()).flatMap((m) => both(small(m, '10' + TAILS[0]!))),
    );
    calls.push(...upTo(99, 10).map((n) => small('Cessna', `${n}${TAILS[0]}`).full));
    calls.push(...TAILS.map((t) => small('Cessna', t).short));
  }
  const stations = p.facts.flatMap((f) => [
    ...(f.towered ? [`${f.call} Ground`, `${f.call} Tower`] : []),
    f.area.call,
  ]);
  const places = p.facts.map((f) => f.name);
  // Lanes between the gates have numbers; hardly anybody taxies there by radio.
  const named = p.taxiways.filter((t) => /^[A-Z]\d{0,2}$/.test(t));
  const words = (o: Record<string, string>) => Object.values(o).map((w) => word(w));
  const heights = [...upTo(9).map((n) => n * 100), ...upTo(17).map((n) => n * 1000)];
  const range: Record<string, Value[]> = {
    me: calls,
    station: unique(stations).map((s) => word(s)),
    next: unique(stations).map((s) => word(s)),
    place: unique(places).map((s) => word(s)),
    goal: unique(places).map((s) => word(s)),
    runway: p.runways.map(runway),
    cross: p.runways.map(runway),
    // The first one is spoken together with "via", the others alone.
    way: [...named.map((t) => taxiways([t, t])), word('Turning off')],
    miles: upTo(25).map(miles),
    side: [
      'north',
      'northeast',
      'east',
      'southeast',
      'south',
      'southwest',
      'west',
      'northwest',
    ].map(sideOf),
    height: [...heights, 1100].map(altitude),
    letter: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letterOf),
    number: upTo(9, 2).map(queueOf),
    khz: unique(
      p.facts.flatMap((f) => [...Object.values(f.ground), ...Object.values(f.tower), f.area.khz]),
    ).map(frequency),
    // The first two digits are always the same few, the last two can be any.
    code: upTo(63, 0).map((n) => codeOf(`4${n % 7}${n >> 3}${n & 7}`)),
    inches: [28, 29, 30, 31].flatMap((n) => upTo(99, 0).map((h) => pressure(n + h / 100))),
    wind: [
      windOf(0, 0),
      ...upTo(36).map((d) => windOf(d * 10, 10)),
      ...upTo(45, 3).map((kt) => windOf(360, kt)),
    ],
    hand: ['left', 'right'].map(handOf),
    clock: upTo(12).map(clockOf),
    type: Object.values(WORDS.type).map(typeName),
    plan: words(WORDS.plan),
    where: words(WORDS.where),
    why: words(WORDS.why),
    what: words(WORDS.what),
    sky: words(WORDS.sky),
  };
  const said = europe
    ? [PILOT.goRead, PILOT.landRead, PILOT.exitRead, PILOT.parkReadShort, PILOT.taxiReadShort]
    : [PILOT, TOWER, COMMON, WEATHER].flatMap((group): string[] => Object.values(group));
  const out = new Set<string>();
  for (const phrase of said) {
    const used = unique([...phrase.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!));
    const first = Object.fromEntries(used.map((u) => [u, range[u]![0]!]));
    const pieces = (values: Record<string, Value>) => line(phrase, values).pieces;
    const known = new Set(pieces(first).map(clipOf));
    for (const k of known) out.add(k);
    for (const u of used) {
      for (const v of range[u]!) {
        // Nobody reports a final from far away.
        if (u === 'miles' && phrase.includes('{miles} final') && parseInt(v.text) > 10) continue;
        for (const p of pieces({ ...first, [u]: v })) {
          if (!known.has(clipOf(p))) out.add(FALLING.has(u) ? clipOf(p) : p.say);
        }
      }
    }
  }
  return [...out].toSorted();
}
