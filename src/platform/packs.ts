import table from './packs.json';

/** One set of world data or models that is published on its own, see scripts/pipeline/publish.py. */
export interface PackEntry {
  title: string;
  /** Regions may be thrown out of the store for others, shared files stay. */
  kind: 'region' | 'shared';
  address: string;
  /** Name of its table of contents. Every file has a mark of its content in its name. */
  index: string;
  /** Size of all files, and of those that every flight needs. */
  bytes: number;
  first: number;
}

/** Where each pack lives. A new pack is one more entry in packs.json. */
export const PACKS = table as Record<string, PackEntry>;

/** During development packs come from a folder on this computer and have plain names. */
const LOCAL = import.meta.env.DEV;

/** Folder and table of contents of a pack. */
export function packPlace(name: string): { address: string; index: string } {
  const pack = PACKS[name];
  if (LOCAL || !pack) return { address: `/world-data/${name}/`, index: 'index.json' };
  return { address: pack.address, index: pack.index };
}

/** Name of the pack that an address belongs to, if it is a published one. */
export function packOf(url: string): string | null {
  const path = new URL(url, self.location.href).pathname;
  return Object.keys(PACKS).find((n) => path.startsWith(PACKS[n]!.address)) ?? null;
}
