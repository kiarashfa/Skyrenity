/** Somebody on board: a face, clothes, and dark glasses or none. */
export interface Person {
  head: string;
  outfit: string;
  glasses: boolean;
}

interface Choice {
  /** Names the file. Its first letter tells what fits together: heads and outfits of one letter do. */
  id: string;
  name: string;
}

export const HEADS: readonly Choice[] = [
  { id: 'w1', name: 'Blond, ponytail' },
  { id: 'w2', name: 'Dark skin, short hair' },
  { id: 'w3', name: 'Long red hair' },
  { id: 'w4', name: 'Blond, hair tied back' },
  { id: 'w5', name: 'Brown hair, tied back' },
  { id: 'w6', name: 'Black hair, tied back' },
  { id: 'm1', name: 'Short brown hair' },
  { id: 'm2', name: 'Dark skin, very short hair' },
  { id: 'm3', name: 'Older, thin hair' },
  { id: 'm4', name: 'Gray beard' },
  { id: 'm5', name: 'Older, gray hair' },
  { id: 'm6', name: 'Brown skin, short hair' },
];

export const OUTFITS: readonly Choice[] = [
  { id: 'w-pilot', name: 'Pilot shirt' },
  { id: 'w-pilot-long', name: 'Pilot shirt, long sleeves' },
  { id: 'w-leather', name: 'Leather jacket' },
  { id: 'w-shirt', name: 'Blue shirt' },
  { id: 'w-suit', name: 'Suit' },
  { id: 'm-pilot', name: 'Pilot shirt' },
  { id: 'm-captain', name: 'Captain' },
  { id: 'm-shirt', name: 'Light blue shirt' },
  { id: 'm-denim', name: 'Denim jacket' },
  { id: 'm-vest', name: 'Vest' },
  { id: 'm-pullover', name: 'Pullover' },
  { id: 'm-jacket', name: 'Tweed jacket' },
];

/** Left and right seat, as they come. */
export const CREW: readonly [Person, Person] = [
  { head: 'w6', outfit: 'w-pilot', glasses: true },
  { head: 'm1', outfit: 'm-denim', glasses: false },
];

/** Somebody that can be: an outfit that does not fit the head gives way to the first one that does. */
export function personOf(wish: Partial<Person>, usual: Person): Person {
  const head = HEADS.find((h) => h.id === wish.head)?.id ?? usual.head;
  const fits = OUTFITS.filter((o) => o.id[0] === head[0]);
  const outfit = [wish.outfit, usual.outfit].find((id) => fits.some((o) => o.id === id));
  return { head, outfit: outfit ?? fits[0]!.id, glasses: wish.glasses ?? usual.glasses };
}
