import { load, save } from '../platform/store.ts';
import { type Help, HELP } from '../sim/flight/help.ts';

/** How much the display shows, from nothing to everything. */
export const STEPS = ['Nothing', 'Numbers', 'Compass and changes', 'Scales', 'Everything'] as const;

/** What a player likes, apart from one flight. */
export interface Prefs {
  /** Steps of the display: outside, and in the cockpit, where the instruments do the work. */
  outside: number;
  inside: number;
  units: 'aviation' | 'metric';
  text: 'normal' | 'large' | 'larger';
  /** The camera flies between the pages, or the pictures only change over. */
  moves: 'full' | 'less';
  help: Help;
  /** Fly with the mouse. */
  mouse: boolean;
  /** Keys pull the yoke half way first, and all the way when they are held or pressed twice. */
  half: boolean;
  /** Begin in the seat. */
  seat: boolean;
  rich: boolean;
}

export const TEXT_SIZE = { normal: 1, large: 1.14, larger: 1.3 } as const;

export function readPrefs(stored: unknown, calm: boolean): Prefs {
  const p = (typeof stored === 'object' && stored ? stored : {}) as Record<string, unknown>;
  const step = (v: unknown, usual: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < STEPS.length ? v : usual;
  const one = <T extends string>(v: unknown, list: readonly T[]): T =>
    list.find((x) => x === v) ?? list[0]!;
  const usual = HELP.assisted;
  const given = (typeof p['help'] === 'object' && p['help'] ? p['help'] : {}) as Partial<Help>;
  const yes = (k: 'rudder' | 'hold' | 'limits' | 'engine' | 'calm') =>
    typeof given[k] === 'boolean' ? given[k] : usual[k];
  return {
    outside: step(p['outside'], 2),
    inside: step(p['inside'], 0),
    units: one(p['units'], ['aviation', 'metric']),
    text: one(p['text'], ['normal', 'large', 'larger']),
    moves: calm && !p['moves'] ? 'less' : one(p['moves'], ['full', 'less']),
    help: {
      ...{ rudder: yes('rudder'), hold: yes('hold'), limits: yes('limits') },
      ...{ engine: yes('engine'), calm: yes('calm') },
      level: (['always', 'keys', 'never'] as const).find((v) => v === given.level) ?? usual.level,
      guard: (['firm', 'soft', 'off'] as const).find((v) => v === given.guard) ?? usual.guard,
    },
    mouse: p['mouse'] === true,
    half: p['half'] === true,
    seat: p['seat'] === true,
    rich: p['rich'] === true,
  };
}

export const loadPrefs = (calm: boolean): Prefs => readPrefs(load('interface'), calm);
export const savePrefs = (p: Prefs): boolean => save('interface', p);
