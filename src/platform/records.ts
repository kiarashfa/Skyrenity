import { noteChange } from './changes.ts';

/** Things a player has made, kept one by one in the browser: a new one never touches the others. */
const NAME = 'skyrenity-save';

function open(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('flights', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.onblocked = () => no(new Error('The storage is in use'));
  });
}

async function work<T>(
  mode: IDBTransactionMode,
  use: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((ok, no) => {
      const t = db.transaction('flights', mode);
      const r = use(t.objectStore('flights'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  } finally {
    db.close();
  }
}

/** Leaves only the marks that say which flights were removed. */
export async function removeFlights(ids: readonly string[]): Promise<void> {
  const removed = Date.now();
  for (const id of ids) await work('readwrite', (s) => s.put({ id, removed }));
  noteChange();
}

export const allFlights = (): Promise<unknown[]> => work('readonly', (s) => s.getAll());

/**
 * Writes many entries from another copy at once: all of them, or none when something fails. This is no
 * change by the player.
 */
export async function keepAll(entries: readonly { id: string }[]): Promise<void> {
  if (!entries.length) return;
  await work('readwrite', (s) => {
    let last!: IDBRequest;
    for (const e of entries) last = s.put(e);
    return last;
  });
}

/** Adds a flight, or writes the line of the same flight anew. */
export async function keepFlight(entry: { id: string }): Promise<void> {
  await work('readwrite', (s) => s.put(entry));
  noteChange();
  // Asks the browser not to clear what the player made. The answer does not matter here.
  void navigator.storage?.persist?.().catch(() => false);
}
