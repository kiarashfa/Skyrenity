import type { CabinTrim } from '../../render/cockpit/trim.ts';

/** Light gray vinyl with a dark blue middle. */
const harbor: CabinTrim = {
  id: 'harbor',
  name: 'Harbor',
  colors: {
    seat: '#a29d95',
    insert: '#354658',
    thread: '#cec8bc',
    belt: '#5b636c',
    band: '#5f5854',
    wall: '#b6afa0',
    lining: '#7e7466',
    carpet: '#55564c',
  },
  woven: false,
};

/** Charcoal with gray cloth and a blue band along the doors. */
const charcoal: CabinTrim = {
  id: 'charcoal',
  name: 'Charcoal',
  colors: {
    seat: '#383a3f',
    insert: '#717479',
    thread: '#99a2ad',
    belt: '#595b5f',
    band: '#273c5b',
    wall: '#b5b2a9',
    lining: '#7d756c',
    carpet: '#383d44',
  },
  woven: true,
};

/** Brown leather and yellowed walls. */
const saddle: CabinTrim = {
  id: 'saddle',
  name: 'Saddle',
  colors: {
    seat: '#80583a',
    insert: '#744e32',
    thread: '#b59e7c',
    belt: '#453d34',
    band: '#3f2f23',
    wall: '#b5a88f',
    lining: '#7d6f5a',
    carpet: '#453a30',
  },
  woven: false,
};

const burgundy: CabinTrim = {
  id: 'burgundy',
  name: 'Burgundy',
  colors: {
    seat: '#955959',
    insert: '#864d4f',
    thread: '#ad7c79',
    belt: '#6f3c42',
    band: '#5f2324',
    wall: '#b6b0a2',
    lining: '#7e7467',
    carpet: '#423b35',
  },
  woven: false,
};

/** Cabin trims; the first one is in use. */
export const CARDINAL_TRIM: readonly CabinTrim[] = [harbor, charcoal, saddle, burgundy];

/** How much a cabin has been used, 0 to 1: rubbed edges, faded shield, dust. */
export const CARDINAL_WEAR = 0.5;
