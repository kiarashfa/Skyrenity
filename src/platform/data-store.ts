import { PACKS } from './packs.ts';

/**
 * Files of the world on this computer. They lie in the browser's cache storage, one cache for each pack;
 * a small database knows how large each one is and when it was used last.
 *
 * The projects on this address share their space, so the store stays well below what the browser allows,
 * and touches nothing that does not begin with its own name.
 */
const PREFIX = 'skyrenity-data/';
const DATABASE = 'skyrenity-data';
const TABLE = 'packs';
/** The most the store takes, and the most as a share of the space that the browser grants. */
const MOST = 1e9;
const SHARE = 0.25;
/** Sizes are written together after this pause, ms. */
const PAUSE = 800;
/** Share of the space left that one of about ten helpers may fill between two looks at the table. */
const PART = 0.1;
/** Files with a mark of their content in their name never change, so only they are kept. */
const MARKED = /\.[0-9a-f]{8,}\.\w+$/;

export interface StoredPack {
  name: string;
  bytes: number;
  files: number;
  /** Last flight that used it, ms since 1970. */
  used: number;
  /** Table of contents that its files belong to. */
  index: string;
}

const caches_ = new Map<string, Promise<Cache | null>>();
const added = new Map<string, { bytes: number; files: number }>();
let writing = 0;
/** Nothing more can be kept, because storage is refused or the disk is full. */
let closed = false;
/** Bytes that may be kept until the table is read again; null before it has been read. */
let budget: number | null = null;
let reading: Promise<void> | null = null;

function open(pack: string): Promise<Cache | null> {
  let c = caches_.get(pack);
  if (!c) {
    // Private windows and full disks may refuse; then everything simply comes over the network.
    c = 'caches' in self ? caches.open(PREFIX + pack).catch(() => null) : Promise.resolve(null);
    caches_.set(pack, c);
  }
  return c;
}

export async function storedFile(pack: string, url: string): Promise<Response | undefined> {
  if (!MARKED.test(url)) return undefined;
  try {
    return await (await open(pack))?.match(url);
  } catch {
    return undefined;
  }
}

/** Keeps a file, without anyone waiting for it. */
export function keepFile(pack: string, url: string, file: Blob): void {
  if (closed || !MARKED.test(url)) return;
  void (async () => {
    try {
      const cache = await open(pack);
      if (!cache) return;
      if (budget === null) await (reading ??= write());
      if (file.size > budget!) return;
      budget! -= file.size;
      await cache.put(url, new Response(file));
      const sum = added.get(pack) ?? { bytes: 0, files: 0 };
      sum.bytes += file.size;
      sum.files++;
      added.set(pack, sum);
      writing ||= self.setTimeout(() => void write(), PAUSE);
    } catch {
      // No space left on the disk: the flight goes on without the store.
      closed = true;
    }
  })();
}

function database(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DATABASE, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(TABLE, { keyPath: 'name' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error ?? new Error('No database'));
  });
}

/** One change of the table, all or nothing. */
async function change<T>(work: (table: IDBObjectStore, all: StoredPack[]) => T): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((ok, no) => {
      const t = db.transaction(TABLE, 'readwrite');
      const table = t.objectStore(TABLE);
      let out: T;
      const list = table.getAll();
      list.onsuccess = () => (out = work(table, list.result as StoredPack[]));
      t.oncomplete = () => ok(out);
      t.onerror = t.onabort = () => no(t.error ?? new Error('No change'));
    });
  } finally {
    db.close();
  }
}

/**
 * Adds the sizes of new files to the table, and works out how much more may be kept. Page and workers do
 * this on their own, so each of them only takes a part of what is left.
 */
async function write(): Promise<void> {
  writing = 0;
  const news = [...added];
  added.clear();
  try {
    const total = await change((table, all) => {
      for (const [name, sum] of news) {
        const old = all.find((p) => p.name === name) ?? empty(name);
        old.bytes += sum.bytes;
        old.files += sum.files;
        table.put(old);
        if (!all.includes(old)) all.push(old);
      }
      return all.reduce((s, p) => s + p.bytes, 0);
    });
    budget = ((await room()) - total) * PART;
  } catch {
    closed = true;
    budget = 0;
  }
}

const empty = (name: string): StoredPack => ({
  name,
  bytes: 0,
  files: 0,
  used: Date.now(),
  index: PACKS[name]?.index ?? '',
});

/** The most bytes that the store may hold here. */
export async function room(): Promise<number> {
  const quota = (await navigator.storage?.estimate?.().catch(() => null))?.quota;
  return allowance(quota);
}

export const allowance = (quota: number | undefined): number =>
  Math.min(MOST, quota === undefined ? MOST : quota * SHARE);

/**
 * Regions that must go so that all of `region` finds room, the longest unused first. Shared files and
 * the region itself always stay.
 */
export function leaving(
  all: readonly StoredPack[],
  region: string,
  size: number,
  most: number,
): string[] {
  const others = all
    .filter((p) => p.name !== region && PACKS[p.name]?.kind !== 'shared')
    .toSorted((a, b) => a.used - b.used);
  const shared = all.filter((p) => PACKS[p.name]?.kind === 'shared');
  let need = shared.reduce((s, p) => s + p.bytes, 0) + others.reduce((s, p) => s + p.bytes, 0);
  need += Math.max(size, all.find((p) => p.name === region)?.bytes ?? 0);
  const out: string[] = [];
  for (const p of others) {
    if (need <= most) break;
    out.push(p.name);
    need -= p.bytes;
  }
  return out;
}

/** Before a flight: makes room for its region and clears out files of older editions. */
export async function makeRoom(region: string, shared: string): Promise<void> {
  if (import.meta.env.DEV || !('caches' in self)) return;
  try {
    const all = await storedPacks();
    // Packs that no longer exist, and editions that nobody asks for any more.
    // Shared files are looked through one by one instead, see `sweep`.
    const old = all.filter((p) => {
      const now = PACKS[p.name];
      return !now || (now.kind === 'region' && p.index !== now.index);
    });
    for (const p of old) await removePack(p.name);
    const left = all.filter((p) => !old.includes(p));
    const most = await room();
    for (const name of leaving(left, region, PACKS[region]?.bytes ?? 0, most)) {
      await removePack(name);
    }
    await change((table, now) => {
      for (const name of [region, shared]) {
        if (!PACKS[name]) continue;
        table.put({ ...(now.find((p) => p.name === name) ?? empty(name)), used: Date.now() });
      }
    });
  } catch {
    // Without its table the store still works; it only cannot make room.
  }
}

/** Lets go of files of an older edition; `valid` are the addresses that the pack has now. */
export async function sweep(name: string, valid: ReadonlySet<string>): Promise<void> {
  const index = PACKS[name]!.index;
  if ((await storedPacks()).find((p) => p.name === name)?.index === index) return;
  const cache = await open(name);
  if (!cache) return;
  let [bytes, files] = [0, 0];
  for (const r of await cache.keys()) {
    if (!valid.has(new URL(r.url).pathname)) await cache.delete(r);
    else {
      bytes += (await (await cache.match(r))!.blob()).size;
      files++;
    }
  }
  await change((table) => table.put({ name, bytes, files, used: Date.now(), index }));
}

/** What lies on this computer, the last used first. */
export async function storedPacks(): Promise<StoredPack[]> {
  if (!('indexedDB' in self)) return [];
  return (await change((_, all) => all)).toSorted((a, b) => b.used - a.used);
}

export async function removePack(name: string): Promise<void> {
  caches_.delete(name);
  await caches.delete(PREFIX + name);
  await change((table) => table.delete(name));
  closed = false;
  budget = reading = null;
}
