/** How the buttons of a controller are called that do what a key does. Keys without one keep their name. */
const STICK = {
  ...{ Up: 'Stick forward', Down: 'Stick back' },
  ...{ Left: 'Stick left', Right: 'Stick right' },
  ...{ F: 'Pad right', V: 'Pad left' },
};

export type PadMaker = 'sony' | 'other';

export const PAD_NAMES: Record<PadMaker, Readonly<Record<string, string>>> = {
  sony: {
    ...STICK,
    ...{ W: 'R2', S: 'L2', A: 'L1', D: 'R1' },
    ...{ Space: 'Cross', C: 'Triangle', X: 'Circle' },
  },
  other: {
    ...STICK,
    ...{ W: 'RT', S: 'LT', A: 'LB', D: 'RB' },
    ...{ Space: 'A', C: 'Y', X: 'B' },
  },
};

/** Browsers name a controller with its maker's number or its model. */
export const makerOf = (id: string): PadMaker =>
  /054c|dualsense|dualshock|playstation/i.test(id) ? 'sony' : 'other';
