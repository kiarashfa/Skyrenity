import type { Fittings } from '../../render/aircraft/fittings.ts';

/** One thing on the outside that can be chosen. Names of groups and choices are those of the model file. */
export interface FittingGroup {
  id: string;
  name: string;
  choices: { id: string; name: string }[];
}

/** As on real aircraft of this type; the first choice of each group is in use. */
export const CARDINAL_FITTINGS: readonly FittingGroup[] = [
  {
    id: 'com',
    name: 'Radio antennas',
    choices: [
      { id: 'whips', name: 'Long whips over the wings' },
      { id: 'bent', name: 'Bent whips over the wings' },
      { id: 'blades', name: 'Two blades on the roof' },
    ],
  },
  {
    id: 'nav',
    name: 'VOR antenna on the fin',
    choices: [
      { id: 'whiskers', name: 'Whiskers on top' },
      { id: 'bars', name: 'A bar on each side' },
    ],
  },
  {
    id: 'tail',
    name: 'Antenna behind the cabin',
    choices: [
      { id: 'blade', name: 'Blade' },
      { id: 'whip', name: 'Thin whip' },
      { id: 'none', name: 'None' },
    ],
  },
  {
    id: 'belly',
    name: 'Antennas below',
    choices: [
      { id: 'blades', name: 'Small blades' },
      { id: 'stubs', name: 'Rods with a ball' },
    ],
  },
  {
    id: 'gps',
    name: 'GPS antenna on the roof',
    choices: [
      { id: 'dome', name: 'Flat dome' },
      { id: 'none', name: 'None' },
    ],
  },
  {
    id: 'wicks',
    name: 'Static wicks',
    choices: [
      { id: 'on', name: 'At the rear edges' },
      { id: 'none', name: 'None' },
    ],
  },
  {
    id: 'wheels',
    name: 'Wheel fairings',
    choices: [
      { id: 'fairings', name: 'On' },
      { id: 'none', name: 'Off' },
    ],
  },
];

/** The first choice of each group, with some of them changed; what makes no sense is left out. */
export function chosenFittings(changes: Fittings = {}): Fittings {
  return Object.fromEntries(
    CARDINAL_FITTINGS.map(({ id, choices }) => [
      id,
      (choices.find((c) => c.id === changes[id]) ?? choices[0]!).id,
    ]),
  );
}
