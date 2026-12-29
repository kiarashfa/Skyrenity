/**
 * When the player last changed something that belongs into a save. Cloud save looks at it to see whether
 * there is anything new to write. The names must stay as they are in `lib/cloud/config.ts`.
 */
export const CHANGED = 'skyrenity-changed';
export const CHANGED_EVENT = 'skyrenity:changed';

/** While a flight goes on nobody is told: the network can wait until it is over. */
let held = false;
let waits = false;

export function noteChange(): void {
  try {
    localStorage.setItem(CHANGED, JSON.stringify(new Date().toISOString()));
  } catch {
    // Without storage there is nothing to save either.
  }
  if (held) waits = true;
  else dispatchEvent(new CustomEvent(CHANGED_EVENT));
}

export function holdChanges(on: boolean): void {
  held = on;
  if (on || !waits) return;
  waits = false;
  dispatchEvent(new CustomEvent(CHANGED_EVENT));
}
