import { FORMAT, joinSaves, newIn, readSave, type Save, VERSION } from '../game/save.ts';
import { type Entry, readEntry } from '../game/logbook.ts';
import { allFlights, keepAll } from '../platform/records.ts';
import { load, save, timesOf } from '../platform/store.ts';

/** Settings that belong to the player. Those of one computer, such as stored maps, stay there. */
export const SETTINGS = [
  ...['interface', 'view', 'sound', 'sound-tone', 'controls', 'flight', 'weather', 'resume'],
] as const;

export async function allEntries(): Promise<Entry[]> {
  return (await allFlights()).flatMap((r) => readEntry(r) ?? []);
}

/** Everything the player has made in this browser. */
export async function collect(): Promise<Save> {
  const times = timesOf();
  const settings: Save['settings'] = {};
  for (const name of SETTINGS) {
    const value = load(name);
    // What was set before times were kept is older than everything else.
    if (value !== null || times[name]) settings[name] = { at: times[name] ?? 0, value };
  }
  return {
    ...{ format: FORMAT, version: VERSION, made: Date.now() },
    flights: await allEntries(),
    settings,
  };
}

export interface Taken {
  /** Flights that are new here, and those that were here already. */
  flights: number;
  known: number;
  /** Settings that were newer in the file. */
  settings: number;
}

/** Joins a save with what is here. Nothing that is here gets lost. */
export async function takeIn(text: string): Promise<Taken | 'newer' | null> {
  const given = readSave(text);
  if (!given || given === 'newer') return given;
  const own = await collect();
  const both = joinSaves(own, given);
  const before = new Map(own.flights.map((f) => [f.id, JSON.stringify(f)]));
  await keepAll(both.flights.filter((f) => before.get(f.id) !== JSON.stringify(f)));
  let settings = 0;
  for (const name of SETTINGS) {
    const s = both.settings[name];
    if (!s || s === own.settings[name]) continue;
    if (JSON.stringify(s.value) !== JSON.stringify(own.settings[name]?.value ?? null)) settings++;
    save(name, s.value, s.at);
  }
  return { ...newIn(given, own), settings };
}
