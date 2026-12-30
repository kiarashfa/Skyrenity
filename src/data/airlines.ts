import type { Airline, Livery, LiveryShape } from '../render/aircraft/livery.ts';

/**
 * Airlines that are seen on the airports and in the sky. Each one is a single entry: to take one out,
 * set `on` to false or remove the entry. All drawings are simplified and made for this project.
 * Skyrenity is not connected with any of these companies; their names belong to them.
 */

type Point = readonly [number, number];
type Words = Partial<Extract<LiveryShape, { text: unknown }>>;

const say = (
  text: Extract<LiveryShape, { text: unknown }>['text'],
  ink: string,
  at: Point,
  size: number,
  more: Words = {},
): LiveryShape => ({ text, ink, at, size, ...more }) as LiveryShape;
const fill = (ink: string): LiveryShape => ({ ink, path: 'M-2 -2 L22 -2 L22 2 L-2 2 Z' });
const shape = (
  ink: string,
  path: string,
  at?: Point,
  size?: number,
  turn?: number,
): LiveryShape => ({
  ink,
  path,
  ...(at && { at }),
  ...(size !== undefined && { size }),
  ...(turn !== undefined && { turn }),
});
const line = (ink: string, width: number, path: string): LiveryShape => ({ ink, width, path });
const DISK = 'M0.5 0 A0.5 0.5 0 1 1 -0.5 0 A0.5 0.5 0 1 1 0.5 0 Z';
const ring = (wide: number) => {
  const r = 0.5 - wide;
  return `${DISK} M${r} 0 A${r} ${r} 0 1 0 ${-r} 0 A${r} ${r} 0 1 0 ${r} 0 Z`;
};
/** The hull below a height, from the nose to the tail. */
const below = (ink: string, y: number): LiveryShape =>
  shape(ink, `M-1 -2 L22 -2 L22 ${y} L-1 ${y} Z`);
/** The rear of the hull, its front edge leaning back by `lean` for each half height. */
const rear = (ink: string, x: number, lean = 0.6): LiveryShape =>
  shape(ink, `M${x - 1.3 * lean} -1.3 L${x + 1.3 * lean} 1.3 L22 1.3 L22 -1.3 Z`);

const CROSS =
  'M-0.16 -0.5 L0.16 -0.5 L0.16 -0.16 L0.5 -0.16 L0.5 0.16 L0.16 0.16 L0.16 0.5 L-0.16 0.5 L-0.16 0.16 L-0.5 0.16 L-0.5 -0.16 L-0.16 -0.16 Z';
const MAPLE =
  'M0 0.5 L0.09 0.32 L0.19 0.37 L0.14 0.12 L0.27 0.25 L0.31 0.17 L0.46 0.2 L0.4 0.05 L0.47 0 L0.21 -0.2 L0.24 -0.3 L0.02 -0.26 L0.03 -0.5 L-0.03 -0.5 L-0.02 -0.26 L-0.24 -0.3 L-0.21 -0.2 L-0.47 0 L-0.4 0.05 L-0.46 0.2 L-0.31 0.17 L-0.27 0.25 L-0.14 0.12 L-0.19 0.37 L-0.09 0.32 Z';
/** A long-necked bird that climbs, its wings spread. */
const CRANE =
  'M-0.5 0.3 C-0.34 0.34 -0.22 0.24 -0.12 0.06 C-0.06 0.2 0 0.36 0.16 0.5 C0.14 0.36 0.16 0.24 0.22 0.12 C0.3 0.2 0.4 0.24 0.5 0.24 C0.4 0.08 0.26 -0.04 0.12 -0.1 C0.2 -0.22 0.32 -0.34 0.46 -0.4 C0.26 -0.42 0.08 -0.34 -0.04 -0.2 C-0.18 -0.16 -0.26 0.02 -0.34 0.16 C-0.38 0.24 -0.44 0.28 -0.5 0.3 Z';
const LONG_BIRD =
  'M-0.5 0.02 C-0.3 0.12 -0.12 0.1 0.02 0.04 C0.08 0.2 0.22 0.4 0.5 0.5 C0.4 0.32 0.34 0.16 0.3 0 C0.38 -0.04 0.44 -0.1 0.5 -0.18 C0.36 -0.12 0.24 -0.1 0.14 -0.1 C0 -0.12 -0.06 -0.24 -0.08 -0.4 C-0.18 -0.26 -0.2 -0.12 -0.16 -0.02 C-0.28 0.04 -0.4 0.04 -0.5 0.02 Z';
const BRUSH_WING =
  'M-0.5 -0.22 C-0.3 0.06 0.04 0.3 0.5 0.4 C0.3 0.24 0.16 0.12 0.06 0 C0.2 0.06 0.32 0.08 0.44 0.08 C0.22 -0.04 0.04 -0.16 -0.06 -0.3 C-0.16 -0.14 -0.32 -0.14 -0.5 -0.22 Z';
const KANGAROO =
  'M-0.5 0.16 C-0.42 0.26 -0.34 0.26 -0.28 0.18 C-0.18 0.2 -0.1 0.18 -0.02 0.2 C0.12 0.24 0.22 0.14 0.26 0 C0.34 -0.08 0.42 -0.1 0.5 -0.08 C0.42 -0.2 0.32 -0.2 0.22 -0.12 C0.2 -0.24 0.1 -0.3 -0.02 -0.36 C0.02 -0.26 0.08 -0.2 0.06 -0.1 C-0.04 -0.06 -0.12 -0.02 -0.18 0.04 C-0.22 -0.04 -0.3 -0.08 -0.36 -0.08 C-0.3 0 -0.28 0.06 -0.3 0.1 C-0.38 0.1 -0.44 0.12 -0.5 0.16 Z';
const KORU =
  'M-0.5 -0.4 C-0.5 0.1 -0.3 0.5 0.08 0.5 C0.36 0.5 0.5 0.28 0.46 0.06 C0.42 -0.16 0.2 -0.24 0.06 -0.12 C-0.06 0 0.04 0.18 0.18 0.14 C0.08 0.28 -0.12 0.2 -0.14 0 C-0.16 -0.24 0.1 -0.42 0.34 -0.34 C0.1 -0.5 -0.2 -0.36 -0.26 -0.08 C-0.36 -0.16 -0.46 -0.26 -0.5 -0.4 Z';
const CROWN =
  'M-0.5 -0.24 L0.5 -0.24 L0.5 -0.12 L-0.5 -0.12 Z M-0.46 0.02 A0.09 0.09 0 1 1 -0.28 0.02 A0.09 0.09 0 1 1 -0.46 0.02 Z M-0.22 0.1 A0.09 0.09 0 1 1 -0.04 0.1 A0.09 0.09 0 1 1 -0.22 0.1 Z M0.04 0.1 A0.09 0.09 0 1 1 0.22 0.1 A0.09 0.09 0 1 1 0.04 0.1 Z M0.28 0.02 A0.09 0.09 0 1 1 0.46 0.02 A0.09 0.09 0 1 1 0.28 0.02 Z M-0.06 0.2 L0.06 0.2 L0.06 0.42 L-0.06 0.42 Z';
const FLOWER = [0, 72, 144, 216, 288];

const paint = (
  [base, engines, tips]: readonly [string, string, string],
  hull: readonly LiveryShape[],
  fin: readonly LiveryShape[],
): Livery => ({ base, engines, tips, hull, fin });

const WHITE = '#f1f2f1';

// ---- Liveries that more than one entry wears ----

const UNITED_BLUE = '#0a4da2';
const unitedFin = [
  fill('#0b3f91'),
  shape('#1262b8', 'M-1.4 -0.2 L-0.55 -0.2 C-0.62 0.35 -0.46 0.75 -0.1 1.15 L-1.4 1.15 Z'),
  shape('#3a8ddb', 'M-1.4 -0.2 L-0.82 -0.2 C-0.8 0.2 -0.68 0.6 -0.42 0.98 L-1.4 1.15 Z'),
  ...[-0.86, -0.66, -0.46, -0.26, -0.06].map((x) =>
    line('#cfe3f7', 0.013, `M${x - 0.1} -0.2 C${x - 0.12} 0.3 ${x + 0.02} 0.75 ${x + 0.36} 1.2`),
  ),
  ...[0.1, 0.34, 0.56, 0.76, 0.93].map((y) =>
    line('#cfe3f7', 0.013, `M-1.3 ${y - 0.14} C-0.9 ${y + 0.02} -0.4 ${y + 0.05} 0.1 ${y - 0.07}`),
  ),
];
const united = (title: string, wide = 1): Livery =>
  paint(
    [WHITE, UNITED_BLUE, UNITED_BLUE],
    [
      shape(
        '#c9ced4',
        'M-1 -2 L22 -2 L22 0.75 C19 0.6 17.4 -0.05 15 -0.42 C11 -0.98 5 -0.5 -1 -0.5 Z',
      ),
      line('#10131a', 0.06, 'M-1 -0.47 C5 -0.47 11 -0.95 15 -0.39 C17.4 -0.02 19 0.63 22 0.78'),
      line('#1c6fc4', 0.1, 'M-1 -0.4 C5 -0.4 11 -0.86 15 -0.31 C17.4 0.06 19 0.71 22 0.86'),
      say(title, '#0b3f91', [3.35, 0.64], 0.44, { weight: 800, wide }),
    ],
    unitedFin,
  );

const americanFin = [
  fill('#e9ebec'),
  ...Array.from({ length: 9 }, (_, k) => {
    const y = -0.32 + k * 0.17;
    const ink = k % 2 ? '#e9ebec' : k > 4 ? '#0b61a8' : '#c0202c';
    return shape(
      ink,
      `M-1.4 ${y + 0.16} C-0.9 ${y + 0.06} -0.6 ${y + 0.3} 0.1 ${y + 0.22} L0.1 ${y + 0.4} C-0.6 ${y + 0.48} -0.9 ${y + 0.24} -1.4 ${y + 0.34} Z`,
    );
  }),
  shape('#0b61a8', 'M-0.12 -0.2 L0.1 -0.2 L0.1 1.2 L-0.05 1.2 C-0.02 0.8 -0.05 0.3 -0.12 -0.2 Z'),
];
const american = (title: string): Livery =>
  paint(
    ['#cdd2d6', '#cdd2d6', '#cdd2d6'],
    [
      say(title, '#3a4752', [3.65, 0.64], 0.46, { weight: 600 }),
      shape('#c0202c', 'M-0.5 -0.1 L0.1 0.3 L0.3 0.02 Z', [3.33, 0.67], 0.46),
      shape('#0b61a8', 'M-0.4 -0.3 L0.02 -0.04 L0.42 0.34 L0.2 -0.2 Z', [3.33, 0.61], 0.46),
    ],
    americanFin,
  );

const DELTA_NAVY = '#0b2341';
const delta = (title: string, wide = 1): Livery =>
  paint(
    [WHITE, DELTA_NAVY, DELTA_NAVY],
    [
      shape(DELTA_NAVY, 'M-1 -2 L22 -2 L22 -0.72 L-1 -0.72 Z'),
      say(title, DELTA_NAVY, [3.75, 0.64], 0.46, { weight: 800, wide }),
      shape('#c8102e', 'M-0.5 -0.34 L0 0.5 L0.5 -0.34 L0 -0.08 Z', [3.45, 0.64], 0.42),
    ],
    [
      fill(DELTA_NAVY),
      shape('#c8102e', 'M-1.4 -0.2 L-0.72 -0.2 L-0.2 0.52 L-0.62 0.5 L-1.4 0.34 Z'),
      shape('#8e0f24', 'M-0.72 -0.2 L-0.16 -0.2 L-0.2 0.52 Z'),
      shape('#e0243c', 'M-0.62 0.5 L-0.2 0.52 L-0.24 0.76 L-0.5 0.72 Z'),
    ],
  );

const ALASKA_NAVY = '#01426a';
const alaska = (title: string, size: number): Livery =>
  paint(
    [WHITE, ALASKA_NAVY, ALASKA_NAVY],
    [
      shape('#8fd3e0', 'M12.6 -1.3 C14.6 -0.7 16.2 0.2 17.4 1.3 L22 1.3 L22 -1.3 Z'),
      shape('#2a9bbd', 'M13.6 -1.3 C15.4 -0.7 16.8 0.2 18 1.3 L22 1.3 L22 -1.3 Z'),
      shape(ALASKA_NAVY, 'M14.6 -1.3 C16.2 -0.7 17.5 0.2 18.6 1.3 L22 1.3 L22 -1.3 Z'),
      say(title, ALASKA_NAVY, [3.35, 0.64], size, { weight: 800, lean: 0.24 }),
    ],
    [
      fill(ALASKA_NAVY),
      // A face in a hood of fur.
      shape('#e8f0f4', DISK, [-0.37, 0.52], 0.52),
      shape('#7fb2cb', ring(0.09), [-0.37, 0.52], 0.52),
      shape(ALASKA_NAVY, DISK, [-0.37, 0.5], 0.34),
      shape('#e8f0f4', DISK, [-0.38, 0.47], 0.29),
      shape(
        ALASKA_NAVY,
        'M-0.5 0.1 C-0.2 0.3 0.2 0.3 0.5 0.1 L0.42 0.02 C0.2 0.16 -0.2 0.16 -0.42 0.02 Z',
        [-0.38, 0.52],
        0.2,
      ),
      shape(
        ALASKA_NAVY,
        'M-0.4 0.1 C-0.1 -0.14 0.2 -0.14 0.4 0.06 C0.2 -0.04 -0.1 -0.04 -0.4 0.1 Z',
        [-0.38, 0.4],
        0.24,
      ),
    ],
  );

const SFO = 'KSFO';
const OAK = 'KOAK';
const SJC = 'KSJC';

const ALL: readonly Airline[] = [
  {
    id: 'ual',
    name: 'United Airlines',
    callsign: 'United',
    european: false,
    on: true,
    livery: united('UNITED'),
    fleet: { b738: 60, a320: 26, a321: 14, b789: 30, b77w: 14, b763: 8 },
    at: { [SFO]: 44, [OAK]: 1, [SJC]: 8, other: 4 },
  },
  {
    id: 'uax',
    name: 'United Express',
    callsign: 'SkyWest',
    european: false,
    on: true,
    livery: united('UNITED EXPRESS', 0.86),
    fleet: { e175: 80, crj9: 20 },
    at: { [SFO]: 13, [OAK]: 0, [SJC]: 2, other: 4 },
  },
  {
    id: 'aal',
    name: 'American Airlines',
    callsign: 'American',
    european: false,
    on: true,
    livery: american('American'),
    fleet: { b738: 46, a321: 40, a320: 14, b789: 16, b77w: 6 },
    at: { [SFO]: 8, [OAK]: 2, [SJC]: 8, other: 2 },
  },
  {
    id: 'aae',
    name: 'American Eagle',
    callsign: 'SkyWest',
    european: false,
    on: true,
    livery: american('American Eagle'),
    fleet: { e175: 70, crj9: 30 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 3, other: 2 },
  },
  {
    id: 'dal',
    name: 'Delta Air Lines',
    callsign: 'Delta',
    european: false,
    on: true,
    livery: delta('DELTA'),
    fleet: { b738: 40, a320: 18, a321: 42, b763: 14, a359: 12 },
    at: { [SFO]: 8, [OAK]: 3, [SJC]: 6, other: 2 },
  },
  {
    id: 'dlc',
    name: 'Delta Connection',
    callsign: 'SkyWest',
    european: false,
    on: true,
    livery: delta('DELTA CONNECTION', 0.82),
    fleet: { e175: 60, crj9: 40 },
    at: { [SFO]: 2, [OAK]: 1, [SJC]: 4, other: 2 },
  },
  {
    id: 'swa',
    name: 'Southwest Airlines',
    callsign: 'Southwest',
    european: false,
    on: true,
    livery: paint(
      ['#2b47b0', '#2b47b0', '#2b47b0'],
      [
        shape('#f9b612', 'M13.2 -1.3 C15 -0.8 16.2 0.1 17 1.3 L22 1.3 L22 -1.3 Z'),
        shape('#d5152e', 'M14.3 -1.3 C16 -0.8 17.1 0.1 17.9 1.3 L22 1.3 L22 -1.3 Z'),
        shape(
          '#c3c7cb',
          'M15.4 -1.3 C16.9 -0.8 17.9 0.1 18.6 1.3 L19.0 1.3 C18.3 0.1 17.4 -0.8 15.9 -1.3 Z',
        ),
        shape('#2b47b0', 'M15.9 -1.3 C17.4 -0.8 18.3 0.1 19.0 1.3 L22 1.3 L22 -1.3 Z'),
        say('Southwest', '#f4f5f6', [3.35, 0.64], 0.55, { weight: 800 }),
      ],
      [
        fill('#2b47b0'),
        shape('#f9b612', 'M-1.4 0.05 C-0.95 0.12 -0.62 0.46 -0.45 1.2 L-1.4 1.2 Z'),
        shape(
          '#d5152e',
          'M-1.4 -0.2 L-0.95 -0.2 C-0.55 0.1 -0.32 0.5 -0.2 1.2 L-0.45 1.2 C-0.62 0.46 -0.95 0.12 -1.4 0.05 Z',
        ),
        shape(
          '#c3c7cb',
          'M-0.95 -0.2 L-0.84 -0.2 C-0.46 0.1 -0.25 0.5 -0.14 1.2 L-0.2 1.2 C-0.32 0.5 -0.55 0.1 -0.95 -0.2 Z',
        ),
      ],
    ),
    fleet: { b738: 100 },
    at: { [SFO]: 7, [OAK]: 74, [SJC]: 52, other: 10 },
  },
  {
    id: 'asa',
    name: 'Alaska Airlines',
    callsign: 'Alaska',
    european: false,
    on: true,
    livery: alaska('Alaska', 0.82),
    fleet: { b738: 100, b789: 6 },
    at: { [SFO]: 11, [OAK]: 5, [SJC]: 12, other: 6 },
  },
  {
    id: 'asx',
    name: 'Alaska SkyWest',
    callsign: 'SkyWest',
    european: false,
    on: true,
    livery: alaska('Alaska', 0.74),
    fleet: { e175: 100 },
    at: { [SFO]: 3, [OAK]: 1, [SJC]: 4, other: 6 },
  },
  {
    id: 'hal',
    name: 'Hawaiian Airlines',
    callsign: 'Hawaiian',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#5a2d82'],
      [
        shape(
          '#d9dce0',
          'M-1 -0.62 C6 -0.42 11 -0.85 15.6 0.1 L15.2 -0.35 C11 -1.1 6 -0.85 -1 -0.9 Z',
        ),
        shape('#c8258c', 'M14.0 -1.3 C15.6 -0.7 17 0.2 18 1.3 L22 1.3 L22 -1.3 Z'),
        shape('#5a2d82', 'M14.8 -1.3 C16.3 -0.7 17.6 0.2 18.5 1.3 L22 1.3 L22 -1.3 Z'),
        say('HAWAIIAN', '#4b2a78', [3.35, 0.64], 0.44, { weight: 700 }),
      ],
      [
        fill('#5a2d82'),
        shape('#c8258c', 'M-1.4 -0.2 L-0.2 -0.2 C-0.5 0.3 -0.5 0.8 -0.3 1.2 L-1.4 1.2 Z'),
        shape(
          '#f3c9b4',
          'M0.1 0.5 C-0.2 0.42 -0.34 0.18 -0.3 0 C-0.4 -0.06 -0.4 -0.1 -0.32 -0.14 C-0.36 -0.3 -0.26 -0.36 -0.12 -0.34 L-0.04 -0.5 L0.34 -0.5 C0.2 -0.2 0.36 0.2 0.1 0.5 Z',
          [-0.42, 0.48],
          0.62,
        ),
        shape(
          '#3b1c5c',
          'M0.1 0.56 C-0.16 0.5 -0.32 0.34 -0.3 0.14 C-0.1 0.24 0 0.08 0 -0.1 C0.08 -0.3 0.1 -0.42 0.14 -0.56 L0.6 -0.56 C0.44 0 0.5 0.4 0.1 0.56 Z',
          [-0.4, 0.48],
          0.62,
        ),
        ...FLOWER.map((turn) =>
          shape(
            '#f04e98',
            'M0 0 C-0.3 0.2 -0.24 0.5 0 0.5 C0.24 0.5 0.3 0.2 0 0 Z',
            [-0.3, 0.6],
            0.24,
            turn,
          ),
        ),
        shape('#fbd13e', DISK, [-0.3, 0.6], 0.06),
      ],
    ),
    fleet: { a321: 60, b789: 20 },
    at: { [SFO]: 1, [OAK]: 4, [SJC]: 4, other: 0 },
  },
  {
    id: 'jbu',
    name: 'JetBlue',
    callsign: 'JetBlue',
    european: false,
    on: true,
    livery: paint(
      [WHITE, '#0033a0', '#0033a0'],
      [
        below('#0033a0', -0.62),
        say('jetBlue', '#0033a0', [3.35, 0.64], 0.58, { weight: 700 }),
        rear('#0033a0', 17.4),
      ],
      [
        fill('#0033a0'),
        ...Array.from({ length: 30 }, (_, k) => {
          const [i, j] = [k % 5, Math.floor(k / 5)];
          const ink = ['#2f7de1', '#7fb8f5', '#1450c8'][(i + 2 * j) % 3]!;
          return shape(
            ink,
            DISK,
            [-1.02 + i * 0.22 + (j % 2) * 0.11, 0.02 + j * 0.19],
            0.1 + 0.05 * ((i + j) % 3),
          );
        }),
      ],
    ),
    fleet: { a320: 50, a321: 50 },
    at: { [SFO]: 3, [OAK]: 0, [SJC]: 1, other: 0 },
  },
  {
    id: 'fft',
    name: 'Frontier Airlines',
    callsign: 'Frontier Flight',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#00663a'],
      [
        shape('#00663a', 'M15.6 -1.3 L22 -1.3 L22 1.3 L18.2 1.3 C17.6 0.4 16.8 -0.5 15.6 -1.3 Z'),
        say('FRONTIER', '#00663a', [3.35, 0.64], 0.55, { weight: 800, lean: 0.12 }),
      ],
      [
        fill('#7cbf6b'),
        shape('#c9e6b8', 'M-1.4 0.72 L0.1 0.92 L0.1 1.2 L-1.4 1.2 Z'),
        shape(
          '#3f8f4f',
          'M-1.4 0.3 L-0.86 0.62 L-0.66 0.5 L-0.34 0.82 L-0.1 0.6 L0.1 0.72 L0.1 -0.2 L-1.4 -0.2 Z',
        ),
        shape(
          '#f4f8f2',
          'M-0.42 0.74 L-0.34 0.82 L-0.24 0.725 L-0.3 0.68 L-0.35 0.72 Z M-0.92 0.585 L-0.86 0.62 L-0.79 0.58 L-0.86 0.55 Z',
        ),
        shape('#00663a', 'M-1.4 0.06 L-0.9 0.24 L-0.5 0.16 L0.1 0.4 L0.1 -0.2 L-1.4 -0.2 Z'),
      ],
    ),
    fleet: { a320: 70, a321: 30 },
    at: { [SFO]: 4, [OAK]: 1, [SJC]: 3, other: 0 },
  },
  {
    id: 'fdx',
    name: 'FedEx Express',
    callsign: 'FedEx',
    european: false,
    on: true,
    cargo: true,
    livery: paint(
      [WHITE, WHITE, WHITE],
      [
        shape('#4d148c', 'M15.9 -1.3 C16.7 -0.5 17.3 0.4 17.7 1.3 L22 1.3 L22 -1.3 Z'),
        say(
          [
            ['Fed', '#4d148c'],
            ['Ex', '#ff6200'],
          ],
          '#4d148c',
          [3.4, 0.1],
          1.25,
          { weight: 800 },
        ),
      ],
      [
        fill('#4d148c'),
        say(
          [
            ['Fed', '#f4f4f4'],
            ['Ex', '#ff6200'],
          ],
          '#fff',
          [-0.44, 0.4],
          0.14,
          { weight: 800, middle: true },
        ),
      ],
    ),
    fleet: { b763: 70, md11: 20, b77w: 10 },
    at: { [SFO]: 2, [OAK]: 40, [SJC]: 6, other: 0 },
  },
  {
    id: 'ups',
    name: 'UPS Airlines',
    callsign: 'UPS',
    european: false,
    on: true,
    cargo: true,
    livery: paint(
      [WHITE, WHITE, WHITE],
      [
        shape('#ffb500', 'M12.4 -1.3 C14.6 -0.9 16.6 0 17.6 1.3 L22 1.3 L22 -1.3 Z'),
        shape('#4b2a17', 'M13.1 -1.3 C15.2 -0.9 17.1 0 18.0 1.3 L22 1.3 L22 -1.3 Z'),
        say('Worldwide Services', '#4b2a17', [3.35, 0.64], 0.44, { weight: 600 }),
      ],
      [
        fill('#4b2a17'),
        shape(
          '#ffb500',
          'M-0.42 0.42 C-0.14 0.5 0.14 0.5 0.42 0.42 L0.42 -0.06 C0.42 -0.3 0.2 -0.42 0 -0.52 C-0.2 -0.42 -0.42 -0.3 -0.42 -0.06 Z',
          [-0.36, 0.52],
          0.46,
        ),
        say('ups', '#4b2a17', [-0.36, 0.5], 0.14, { weight: 800, middle: true }),
      ],
    ),
    fleet: { b763: 60, b748: 40 },
    at: { [SFO]: 2, [OAK]: 10, [SJC]: 5, other: 0 },
  },
  {
    id: 'aca',
    name: 'Air Canada',
    callsign: 'Air Canada',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#14161a'],
      [
        below('#14161a', -0.66),
        rear('#14161a', 17.6),
        say('AIR CANADA', '#14161a', [3.85, 0.64], 0.46, { weight: 800 }),
        shape('#d81e2c', ring(0.09), [3.5, 0.64], 0.5),
        shape('#d81e2c', MAPLE, [3.5, 0.64], 0.32),
      ],
      [
        fill('#14161a'),
        shape('#d81e2c', ring(0.07), [-0.36, 0.52], 0.52),
        shape('#d81e2c', MAPLE, [-0.36, 0.52], 0.36),
      ],
    ),
    fleet: { a320: 40, a321: 20, b738: 30, e175: 10, b789: 20, b77w: 10 },
    at: { [SFO]: 3, [OAK]: 0, [SJC]: 1, other: 0 },
  },
  {
    id: 'amx',
    name: 'Aeromexico',
    callsign: 'Aeromexico',
    european: false,
    on: true,
    livery: paint(
      [WHITE, '#0b2343', '#0b2343'],
      [
        shape('#c8102e', 'M14.2 -1.3 C15.8 -0.6 16.8 0.3 17.5 1.3 L22 1.3 L22 -1.3 Z'),
        shape('#0b2343', 'M14.6 -1.3 C16.1 -0.6 17.1 0.3 17.8 1.3 L22 1.3 L22 -1.3 Z'),
        say('AEROMEXICO', '#0b2343', [3.35, 0.64], 0.46, { weight: 800 }),
      ],
      [
        fill('#0b2343'),
        shape(
          '#f2f3f4',
          'M-0.4 0.1 L-0.12 0.16 C-0.1 0.36 0.1 0.5 0.36 0.46 C0.2 0.4 0.16 0.3 0.2 0.2 C0.36 0.3 0.46 0.24 0.5 0.12 C0.36 0.14 0.26 0.06 0.24 -0.04 C0.34 -0.02 0.42 -0.06 0.46 -0.14 C0.3 -0.12 0.2 -0.22 0.12 -0.4 C0.02 -0.3 -0.08 -0.24 -0.2 -0.24 C-0.14 -0.14 -0.18 -0.04 -0.4 0.1 Z',
          [-0.37, 0.52],
          0.52,
        ),
      ],
    ),
    fleet: { b738: 70, e175: 10, b789: 20 },
    at: { [SFO]: 2, [OAK]: 1, [SJC]: 2, other: 0 },
  },
  {
    id: 'baw',
    name: 'British Airways',
    callsign: 'Speedbird',
    european: true,
    on: true,
    livery: paint(
      [WHITE, '#0a2350', '#0a2350'],
      [
        below('#0a2350', -0.42),
        say('BRITISH AIRWAYS', '#0a2350', [3.85, 0.64], 0.37, { serif: true, weight: 700 }),
        shape(
          '#d0202e',
          'M-0.5 0 C-0.2 0.16 0.2 0.12 0.5 -0.06 C0.2 -0.02 -0.1 0 -0.3 -0.12 Z',
          [3.45, 0.64],
          0.67,
        ),
      ],
      [
        fill('#f1f2f3'),
        shape('#0a2c6b', 'M-1.4 -0.2 L0.1 -0.2 L0.1 0.12 C-0.4 0.02 -0.8 0.12 -1.4 0.24 Z'),
        shape('#0a2c6b', 'M-0.5 1.2 C-0.42 0.94 -0.22 0.82 0.1 0.76 L0.1 1.2 Z'),
        shape(
          '#c8202e',
          'M-1.4 0.34 C-0.9 0.24 -0.4 0.12 0.1 0.24 L0.1 0.4 C-0.4 0.3 -0.86 0.4 -1.3 0.52 Z',
        ),
        shape(
          '#c8202e',
          'M-0.78 0.62 C-0.5 0.5 -0.2 0.5 0.1 0.6 L0.1 0.69 C-0.2 0.62 -0.46 0.66 -0.68 0.78 Z',
        ),
        shape(
          '#0a2c6b',
          'M-1.0 0.56 C-0.7 0.42 -0.3 0.4 0.1 0.48 L0.1 0.55 C-0.3 0.46 -0.66 0.5 -0.92 0.64 Z',
        ),
      ],
    ),
    fleet: { b789: 30, b77w: 40, a359: 30 },
    at: { [SFO]: 2, [OAK]: 0, [SJC]: 1, other: 0 },
  },
  {
    id: 'vir',
    name: 'Virgin Atlantic',
    callsign: 'Virgin',
    european: true,
    on: true,
    livery: paint(
      ['#eceaec', '#c8102e', '#c8102e'],
      [
        shape('#c8102e', 'M16.4 -1.3 C17.1 -0.5 17.6 0.4 18 1.3 L22 1.3 L22 -1.3 Z'),
        say('virgin atlantic', '#4a1266', [3.35, 0.08], 1.0, { weight: 600 }),
      ],
      [
        fill('#c8102e'),
        shape('#a00c26', 'M-1.4 -0.2 L-0.5 -0.2 C-0.6 0.3 -0.5 0.8 -0.2 1.2 L-1.4 1.2 Z'),
        say('virgin', '#f6f3f4', [-0.43, 0.42], 0.17, {
          weight: 600,
          lean: 0.2,
          middle: true,
          turn: 14,
        }),
      ],
    ),
    fleet: { b789: 60, a359: 40 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'afr',
    name: 'Air France',
    callsign: 'Air France',
    european: true,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#002157'],
      [
        say('AIRFRANCE', '#002157', [3.35, 0.64], 0.55, { weight: 700 }),
        shape('#e4002b', 'M-0.5 -0.5 L-0.2 -0.5 L0.4 0.5 L0.2 0.5 Z', [7.5, 0.64], 0.42),
      ],
      [
        fill(WHITE),
        shape('#002157', 'M-1.3 -0.2 L-0.92 -0.2 L-0.3 1.2 L-0.6 1.2 Z'),
        shape('#002157', 'M-0.8 -0.2 L-0.56 -0.2 L-0.06 1.2 L-0.22 1.2 Z'),
        shape('#002157', 'M-0.46 -0.2 L-0.32 -0.2 L0.08 1.0 L0.02 1.2 Z'),
        shape('#e4002b', 'M-0.23 -0.2 L-0.13 -0.2 L0.1 0.56 L0.1 0.9 Z'),
      ],
    ),
    fleet: { b77w: 50, a359: 30, b789: 20 },
    at: { [SFO]: 2, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'klm',
    name: 'KLM',
    callsign: 'KLM',
    european: true,
    on: true,
    livery: paint(
      ['#e9ecee', '#00a1de', '#00a1de'],
      [
        shape('#00a1de', 'M-1 -0.18 L22 -0.18 L22 2 L-1 2 Z'),
        shape('#0b2a5b', 'M-1 -0.28 L22 -0.28 L22 -0.18 L-1 -0.18 Z'),
        say('KLM', WHITE, [3.35, 0.64], 0.53, { weight: 900 }),
      ],
      [
        fill(WHITE),
        say('KLM', '#00a1de', [-0.45, 0.36], 0.17, { weight: 900, middle: true }),
        shape('#00a1de', CROWN, [-0.41, 0.58], 0.19),
      ],
    ),
    fleet: { b77w: 50, b789: 50 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'dlh',
    name: 'Lufthansa',
    callsign: 'Lufthansa',
    european: true,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#05164d'],
      [
        rear('#05164d', 17.0, 0.5),
        say('Lufthansa', '#05164d', [3.35, 0.64], 0.51, { weight: 700 }),
      ],
      [
        fill('#05164d'),
        shape(WHITE, ring(0.035), [-0.36, 0.52], 0.58),
        shape(WHITE, CRANE, [-0.36, 0.52], 0.42),
      ],
    ),
    fleet: { a359: 50, b789: 25, a320: 20, a321: 20 },
    at: { [SFO]: 2, [OAK]: 0, [SJC]: 1, other: 0 },
  },
  {
    id: 'swr',
    name: 'Swiss International Air Lines',
    callsign: 'Swiss',
    european: true,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#d8232a'],
      [
        say('SWISS', '#d8232a', [3.35, 0.56], 0.66, { weight: 800 }),
        shape('#d8232a', 'M-0.5 -0.5 L0.5 -0.5 L0.5 0.5 L-0.5 0.5 Z', [6.1, 0.56], 0.47),
        shape(WHITE, CROSS, [6.1, 0.56], 0.3),
      ],
      [fill('#d8232a'), shape(WHITE, CROSS, [-0.36, 0.5], 0.42)],
    ),
    fleet: { b77w: 60, a359: 20, a320: 40, a321: 20 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'ezy',
    name: 'easyJet',
    callsign: 'Easy',
    european: true,
    on: true,
    livery: paint(
      [WHITE, '#ff6600', '#ff6600'],
      [rear('#ff6600', 16.4, 0.8), say('easyJet', '#ff6600', [3.35, 0.16], 1.15, { weight: 800 })],
      [fill('#ff6600'), say('easyJet', WHITE, [-0.45, 0.4], 0.12, { weight: 800, middle: true })],
    ),
    fleet: { a320: 70, a321: 30 },
    at: { [SFO]: 0, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'uae',
    name: 'Emirates',
    callsign: 'Emirates',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#d71921'],
      [
        shape('#d71921', 'M15.6 -1.3 C16.5 -0.5 17 0.4 17.3 1.3 L22 1.3 L22 -1.3 Z'),
        say('Emirates', '#c08a2e', [3.35, 0.56], 0.72, { serif: true, weight: 700 }),
      ],
      [
        fill('#f3f4f3'),
        shape('#00843d', 'M-0.86 1.2 C-0.5 0.84 -0.2 0.94 0.1 0.8 L0.1 1.2 Z'),
        shape('#17191c', 'M-0.72 -0.2 C-0.44 0.1 -0.16 0.02 0.1 0.2 L0.1 -0.2 Z'),
        shape('#d71921', 'M-1.4 -0.2 L-0.72 -0.2 C-0.52 0.2 -0.56 0.64 -0.36 1.2 L-1.4 1.2 Z'),
      ],
    ),
    fleet: { b77w: 100 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'sia',
    name: 'Singapore Airlines',
    callsign: 'Singapore',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#0c1f4a'],
      [
        shape(
          '#0c1f4a',
          'M-1 -0.02 L14 -0.02 C16.6 0 17.6 0.5 18.4 1.3 L22 1.3 L22 0.1 L14 -0.18 L-1 -0.18 Z',
        ),
        shape('#c99a3b', 'M-1 -0.24 L14 -0.24 L22 0.04 L22 -0.1 L14 -0.36 L-1 -0.36 Z'),
        say('SINGAPORE AIRLINES', '#0c1f4a', [3.35, 0.64], 0.39, { serif: true, weight: 700 }),
      ],
      [fill('#0c1f4a'), shape('#d9a93f', LONG_BIRD, [-0.36, 0.54], 0.6)],
    ),
    fleet: { a359: 70, b77w: 30 },
    at: { [SFO]: 2, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'cpa',
    name: 'Cathay Pacific',
    callsign: 'Cathay',
    european: false,
    on: true,
    livery: paint(
      ['#eef1ef', '#eef1ef', '#006564'],
      [
        rear('#006564', 17.5, 0.7),
        say('CATHAY PACIFIC', '#006564', [4.35, 0.64], 0.42, { weight: 700 }),
        shape('#006564', BRUSH_WING, [3.75, 0.64], 0.9),
      ],
      [fill('#006564'), shape('#f0f4f2', BRUSH_WING, [-0.4, 0.5], 0.72)],
    ),
    fleet: { a359: 50, b77w: 50 },
    at: { [SFO]: 2, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'eva',
    name: 'EVA Air',
    callsign: 'EVA',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#00623b'],
      [
        shape('#f08300', 'M-1 -0.6 C8 -0.6 14 -0.4 18.2 1.3 L18.5 1.3 C14 -0.52 8 -0.7 -1 -0.7 Z'),
        shape('#00623b', 'M-1 -2 L22 -2 L22 1.3 L18.5 1.3 C14 -0.52 8 -0.7 -1 -0.7 Z'),
        say('EVA AIR', '#00623b', [3.35, 0.64], 0.58, { weight: 800 }),
      ],
      [
        fill('#00623b'),
        shape('#f08300', ring(0.05), [-0.36, 0.52], 0.54),
        shape(
          '#f08300',
          'M0 0.5 L0.09 0.09 L0.5 0 L0.09 -0.09 L0 -0.5 L-0.09 -0.09 L-0.5 0 L-0.09 0.09 Z',
          [-0.36, 0.52],
          0.5,
        ),
      ],
    ),
    fleet: { b77w: 70, b789: 30 },
    at: { [SFO]: 2, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'jal',
    name: 'Japan Airlines',
    callsign: 'Japan Air',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, WHITE],
      [say('JAPAN AIRLINES', '#15171a', [3.35, 0.64], 0.44, { weight: 700, lean: 0.14 })],
      [
        fill(WHITE),
        shape('#c8102e', DISK, [-0.38, 0.52], 0.6),
        // Feathers of the wings that close to a circle, and the head between them.
        ...[-64, -44, -24, 24, 44, 64].map((turn) =>
          shape(
            WHITE,
            'M-0.012 0.24 L0.012 0.24 L0.02 0.52 L-0.02 0.52 Z',
            [-0.38, 0.52],
            0.6,
            turn,
          ),
        ),
        shape(
          WHITE,
          'M-0.1 0.52 L0.1 0.52 L0.03 0.2 C0.1 0.1 0.12 0 0.06 -0.1 L0.3 -0.12 L0.02 -0.2 L-0.24 -0.12 L-0.06 -0.08 C-0.08 0.02 -0.02 0.1 -0.04 0.2 Z',
          [-0.38, 0.52],
          0.6,
        ),
      ],
    ),
    fleet: { b789: 60, b77w: 20, a359: 20 },
    at: { [SFO]: 2, [OAK]: 0, [SJC]: 1, other: 0 },
  },
  {
    id: 'ana',
    name: 'All Nippon Airways',
    callsign: 'All Nippon',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#13448f'],
      [
        shape(
          '#13448f',
          'M-1 0.02 L13 0.02 C15.8 0.1 17 0.6 17.8 1.3 L22 1.3 L22 -0.3 L13 -0.16 L-1 -0.16 Z',
        ),
        shape(
          '#2a9fd8',
          'M-1 -0.22 L13 -0.22 C17 -0.3 19 0.1 22 0.6 L22 0.0 C19 -0.3 17 -0.6 13 -0.38 L-1 -0.38 Z',
        ),
        say('ANA', '#13448f', [3.35, 0.64], 0.55, { weight: 900, lean: 0.24 }),
      ],
      [
        fill('#13448f'),
        shape('#2a9fd8', 'M-1.4 -0.2 L-0.3 -0.2 C-0.5 0.06 -0.86 0.2 -1.4 0.3 Z'),
        say('ANA', '#f4f6f8', [-0.41, 0.46], 0.17, { weight: 900, lean: 0.24, middle: true }),
      ],
    ),
    fleet: { b77w: 40, b789: 60 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 1, other: 0 },
  },
  {
    id: 'kal',
    name: 'Korean Air',
    callsign: 'Korean Air',
    european: false,
    on: true,
    livery: paint(
      ['#e8ecef', '#8cc3e0', '#8cc3e0'],
      [
        shape('#8cc3e0', 'M-1 -0.4 C6 -0.3 12 -0.62 16 -0.9 L22 -1.1 L22 2 L-1 2 Z'),
        say('KOREAN', '#0b2c56', [3.35, 0.34], 0.92, { weight: 700 }),
      ],
      [
        fill('#8cc3e0'),
        shape('#0b2c56', ring(0.07), [-0.37, 0.52], 0.52),
        line(
          '#0b2c56',
          0.05,
          'M-0.62 0.5 C-0.58 0.36 -0.42 0.36 -0.37 0.52 C-0.32 0.68 -0.16 0.68 -0.12 0.54',
        ),
      ],
    ),
    fleet: { b77w: 50, b789: 50 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'qfa',
    name: 'Qantas',
    callsign: 'Qantas',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#d9141e'],
      [
        shape(
          '#b5b9bd',
          'M14.2 -1.3 C16.1 -0.7 17.2 0.2 17.9 1.3 L18.15 1.3 C17.5 0.2 16.4 -0.7 14.6 -1.3 Z',
        ),
        shape('#d9141e', 'M14.6 -1.3 C16.4 -0.7 17.5 0.2 18.15 1.3 L22 1.3 L22 -1.3 Z'),
        say('QANTAS', '#3c3f43', [3.35, 0.64], 0.55, { weight: 600, wide: 1.1 }),
      ],
      [fill('#d9141e'), shape(WHITE, KANGAROO, [-0.42, 0.44], 0.76, -14)],
    ),
    fleet: { b789: 100 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 0, other: 0 },
  },
  {
    id: 'anz',
    name: 'Air New Zealand',
    callsign: 'New Zealand',
    european: false,
    on: true,
    livery: paint(
      [WHITE, WHITE, '#121417'],
      [
        shape(
          '#121417',
          'M14.4 -1.3 C15 -0.3 16.6 -0.5 17 0.3 C17.3 0.9 17.6 1.1 18 1.3 L22 1.3 L22 -1.3 Z',
        ),
        say('AIR NEW ZEALAND', '#121417', [3.35, 0.64], 0.42, { weight: 800 }),
      ],
      [fill('#121417'), shape(WHITE, KORU, [-0.38, 0.5], 0.56)],
    ),
    fleet: { b789: 60, b77w: 40 },
    at: { [SFO]: 1, [OAK]: 0, [SJC]: 0, other: 0 },
  },
];

export const AIRLINES = ALL.filter((a) => a.on);
