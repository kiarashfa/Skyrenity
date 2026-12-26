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

/** Reports whether it worked: storage can be full or switched off. */
export function save(name: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(PREFIX + name);
    else localStorage.setItem(PREFIX + name, JSON.stringify(value));
    // Asks the browser not to clear what the player made. The answer does not matter here.
    void navigator.storage?.persist?.().catch(() => false);
    return true;
  } catch {
    return false;
  }
}
