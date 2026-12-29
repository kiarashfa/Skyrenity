import { noteChange } from './changes.ts';

/** Small settings in the browser. Every name starts with "skyrenity", because sites share the space. */
const PREFIX = 'skyrenity-';

export function load(name: string): unknown {
  try {
    const text = localStorage.getItem(PREFIX + name);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** When each setting was changed last: of two copies the newest counts. */
const TIMES = 'times';
export function timesOf(): Record<string, number> {
  const t = load(TIMES);
  const all = typeof t === 'object' && t ? Object.entries(t) : [];
  return Object.fromEntries(all.filter((e): e is [string, number] => typeof e[1] === 'number'));
}

/**
 * Reports whether it worked: storage can be full or switched off. `at` is when it was set, ms, for a
 * setting that comes from another copy; without it the player has set it just now.
 */
export function save(name: string, value: unknown, at?: number): boolean {
  try {
    localStorage.setItem(
      PREFIX + TIMES,
      JSON.stringify({ ...timesOf(), [name]: at ?? Date.now() }),
    );
    if (value === null) localStorage.removeItem(PREFIX + name);
    else localStorage.setItem(PREFIX + name, JSON.stringify(value));
    // Asks the browser not to clear what the player made. The answer does not matter here.
    void navigator.storage?.persist?.().catch(() => false);
    if (at === undefined) noteChange();
    return true;
  } catch {
    return false;
  }
}
