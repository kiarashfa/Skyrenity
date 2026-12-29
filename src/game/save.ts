import { type Entry, isRemoved, join, readEntry } from './logbook.ts';

/** One thing the player has set, and when; null once it was taken back. */
export interface Setting {
  at: number;
  value: unknown;
}

/** Everything a player has made, as one file or as the copy in a cloud. */
export interface Save {
  format: typeof FORMAT;
  version: number;
  /** When it was written, ms. */
  made: number;
  flights: Entry[];
  settings: Record<string, Setting>;
}

export const FORMAT = 'skyrenity-save';
export const VERSION = 1;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads a save from text. What is damaged in it is left out; null when it is no save at all, `newer`
 * when a later version of the simulator wrote it. Older versions are changed into the present one here.
 */
export function readSave(text: string): Save | 'newer' | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(raw) || raw['format'] !== FORMAT) return null;
  const { version, made, flights, settings } = raw;
  if (typeof version !== 'number' || version < 1) return null;
  if (version > VERSION) return 'newer';
  const kept: Record<string, Setting> = {};
  for (const [name, s] of Object.entries(isObject(settings) ? settings : {})) {
    if (!/^[a-z-]{1,30}$/.test(name) || !isObject(s) || typeof s['at'] !== 'number') continue;
    kept[name] = { at: s['at'], value: s['value'] ?? null };
  }
  return {
    ...{ format: FORMAT, version: VERSION, made: typeof made === 'number' ? made : 0 },
    flights: Array.isArray(flights) ? flights.flatMap((f) => readEntry(f) ?? []) : [],
    settings: kept,
  };
}

/** Joins two saves. No flight is lost; of each setting the newest counts. The order does not matter. */
export function joinSaves(a: Save, b: Save): Save {
  const settings = { ...a.settings };
  for (const [name, s] of Object.entries(b.settings)) {
    const old = settings[name];
    const later = !old || s.at > old.at;
    // Written in the same moment: any rule will do, as long as both sides use the same one.
    const equal = old?.at === s.at && JSON.stringify(s.value) > JSON.stringify(old.value);
    if (later || equal) settings[name] = s;
  }
  const flights = join(a.flights, b.flights);
  return { ...a, made: Math.max(a.made, b.made), flights, settings };
}

/** A save for the cloud: without the ways of challenges, which only serve to fly against them here. */
export function smallSave(s: Save): Save {
  const flights = s.flights.map((e) => {
    if (isRemoved(e) || !e.challenge?.run) return e;
    const { run: _, ...challenge } = e.challenge;
    return { ...e, challenge };
  });
  return { ...s, flights };
}

/** The same text for the same content, however its keys are ordered. */
const plain = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    isObject(x)
      ? Object.fromEntries(Object.entries(x).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
/** Whether two saves hold the same. When they were written does not matter. */
export const sameSave = (a: Save, b: Save): boolean =>
  plain([join(a.flights), a.settings]) === plain([join(b.flights), b.settings]);

/** What a save would add to another one, for telling the player. */
export function newIn(save: Save, own: Save): { flights: number; known: number } {
  const known = new Set(own.flights.map((f) => f.id));
  const there = save.flights.filter((f) => !isRemoved(f));
  const flights = there.filter((f) => !known.has(f.id)).length;
  return { flights, known: there.length - flights };
}
