/** The list of a kind of things in a pack, and the folder that its files are in. */
export interface Listed<T> {
  index: T;
  address: string;
}

/** Packs may lack a kind of things. */
export async function loadList<T>(
  address: string,
  list: string | undefined,
): Promise<Listed<T> | null> {
  if (!list) return null;
  const reply = await fetch(address + list);
  if (!reply.ok) throw new Error('A part of the map could not be loaded.');
  const folder = address + list.slice(0, list.lastIndexOf('/') + 1);
  return { index: (await reply.json()) as T, address: folder };
}
