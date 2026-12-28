/** Kinds of buildings in the order of scripts/pipeline/city.py. */
export const HOUSE = 0;
export const ROW = 1;
export const FLATS = 2;
export const OFFICE = 3;
export const SHOP = 4;
export const SHED = 5;
export const CIVIC = 6;
export const TOWER = 7;

/** Each kind has two facades. */
export const LOOKS = 2;
/** Fields side by side in the picture of a facade, and floors above each other. */
export const FIELDS = 4;
export const FLOORS = 3;

/** What a field of a facade shows. Parts that stand out of the wall are put where they belong. */
export type Field = 'window' | 'bay' | 'balcony' | 'door' | 'garage' | 'shop' | 'plain';

export interface FacadePlan {
  /** Width of a field, height of the ground floor and of the floors above, m. */
  wide: number;
  first: number;
  floor: number;
  /** Fields of the ground floor and of the upper floors. */
  lower: [Field, Field, Field, Field];
  upper: [Field, Field, Field, Field];
}

const plan = (
  [wide, first, floor]: [number, number, number],
  lower: FacadePlan['lower'],
  upper: FacadePlan['upper'],
): FacadePlan => ({ wide, first, floor, lower, upper });

const WINDOWS: FacadePlan['upper'] = ['window', 'window', 'window', 'window'];

/** Both facades of each kind, one kind after the other. */
export const PLANS: FacadePlan[] = [
  // Houses: boards, or plain plaster.
  plan([3.3, 2.9, 2.8], ['window', 'door', 'window', 'garage'], WINDOWS),
  plan([3.6, 2.9, 2.8], ['window', 'door', 'garage', 'window'], WINDOWS),
  // Houses in a row: with bay windows, or flat.
  plan([3.7, 3.1, 3.1], ['garage', 'door', 'garage', 'door'], ['bay', 'window', 'bay', 'window']),
  plan([3.4, 2.9, 2.9], ['garage', 'door', 'garage', 'door'], WINDOWS),
  // Flats: with balconies, or old ones of brick.
  plan(
    [3.5, 3.1, 3.0],
    ['window', 'door', 'window', 'window'],
    ['window', 'balcony', 'window', 'balcony'],
  ),
  plan([3.0, 3.6, 3.2], ['window', 'door', 'window', 'window'], WINDOWS),
  // Offices: bands of windows, or single ones between pillars.
  plan([3.2, 4.2, 3.6], ['shop', 'door', 'shop', 'shop'], WINDOWS),
  plan([3.4, 4.6, 3.7], ['shop', 'door', 'shop', 'shop'], WINDOWS),
  // Shops: large panes, or small ones below signs.
  plan([5.2, 4.0, 3.6], ['shop', 'shop', 'door', 'shop'], ['plain', 'plain', 'plain', 'plain']),
  plan([4.2, 3.8, 3.2], ['shop', 'door', 'shop', 'shop'], WINDOWS),
  // Halls: ribbed metal, or slabs of concrete.
  plan([5.0, 4.4, 3.6], ['garage', 'plain', 'door', 'plain'], ['plain', 'plain', 'plain', 'plain']),
  plan(
    [6.0, 4.6, 3.6],
    ['garage', 'garage', 'plain', 'door'],
    ['plain', 'plain', 'plain', 'plain'],
  ),
  // Schools, churches, town halls.
  plan([3.8, 4.2, 4.0], ['window', 'window', 'door', 'window'], WINDOWS),
  plan([4.2, 3.8, 3.6], ['window', 'door', 'window', 'window'], WINDOWS),
  // Towers: all glass, or with ribs of stone.
  plan([3.0, 4.8, 3.9], ['shop', 'door', 'shop', 'shop'], WINDOWS),
  plan([3.0, 4.8, 3.8], ['shop', 'door', 'shop', 'shop'], WINDOWS),
];

/** Row of a building in PLANS. `mark` is the last byte of its look: kind, roof and a bit by chance. */
export const planOf = (mark: number): number => (mark & 7) * LOOKS + ((mark >> 5) & 1);
