import type { PaintScheme, SeamLine, SheetLines } from '../../render/aircraft/paint.ts';

/** Three letters after the digits: a mark like this is never given out, so it belongs to nobody. */
export const MARK = 'N77SKY';

/** White with a wide blue belly that rises into the tail. */
const pacific: PaintScheme = {
  id: 'pacific',
  name: 'Pacific',
  colors: { base: '#dfe2e1', second: '#12305c', third: '#5fa8cf' },
  side: [
    {
      ink: 'second',
      path: 'M0 -0.16 L1.2 -0.17 C2.6 -0.19 3.7 -0.27 4.7 -0.3 C5.7 -0.33 6.35 -0.12 6.95 0.3 L8.02 1.4 L9 1.4 L9 -1.5 L0 -1.5 Z',
    },
    {
      ink: 'third',
      width: 0.055,
      path: 'M0 -0.09 L1.2 -0.1 C2.6 -0.12 3.7 -0.2 4.7 -0.23 C5.65 -0.26 6.27 -0.06 6.86 0.35 L7.93 1.45',
    },
    { ink: 'base', text: MARK, at: [6.12, -0.42], height: 0.27, lean: 0.16 },
  ],
  wing: [
    { ink: 'second', path: 'M5.02 2.3 L5.6 2.3 L5.6 4.5 L4.86 4.5 Z' },
    { ink: 'third', width: 0.05, path: 'M4.95 2.3 L4.79 4.5' },
  ],
  tail: [
    { ink: 'second', path: 'M1.5 7 L1.9 7 L1.9 8.1 L1.42 8.1 Z' },
    { ink: 'third', width: 0.04, path: 'M1.45 7 L1.37 8.1' },
  ],
};

/** Cream with warm ribbons along the windows, as aircraft of its time left the factory. */
const sunset: PaintScheme = {
  id: 'sunset',
  name: 'Sunset',
  colors: { base: '#f1eadb', second: '#c9561b', third: '#5a2c1a' },
  side: [
    {
      ink: 'second',
      path: 'M0.3 -0.07 L1.2 -0.08 C2.6 -0.1 3.7 -0.14 4.7 -0.14 C5.7 -0.14 6.3 0 6.85 0.38 L7.8 1.4 L8.16 1.4 L7.1 0.24 C6.45 -0.26 5.8 -0.36 4.7 -0.36 C3.6 -0.36 2.4 -0.3 1.2 -0.24 L0.3 -0.2 Z',
    },
    {
      ink: 'third',
      width: 0.05,
      path: 'M0.3 -0.26 L1.2 -0.3 C2.4 -0.36 3.6 -0.42 4.7 -0.42 C5.9 -0.42 6.6 -0.28 7.2 0.21 L8.28 1.4',
    },
    {
      ink: 'second',
      width: 0.05,
      path: 'M0.3 -0.33 L1.2 -0.38 C2.4 -0.44 3.6 -0.5 4.7 -0.5 C5.98 -0.5 6.72 -0.35 7.32 0.15 L8.44 1.4',
    },
    { ink: 'base', text: MARK, at: [5.15, -0.25], height: 0.155 },
    { ink: 'second', width: 0.09, path: 'M0.7 -1 L2 -1.02 M2.7 -0.97 L4.2 -1' },
    { ink: 'third', width: 0.03, path: 'M0.7 -1.08 L2 -1.1 M2.7 -1.05 L4.2 -1.08' },
  ],
  wing: [
    { ink: 'second', path: 'M4.98 2.3 L5.2 2.3 L5.2 4.5 L4.98 4.5 Z' },
    { ink: 'third', width: 0.05, path: 'M4.91 2.3 L4.91 4.5' },
  ],
  tail: [
    { ink: 'second', path: 'M1.42 7 L1.58 7 L1.58 8.1 L1.42 8.1 Z' },
    { ink: 'third', width: 0.04, path: 'M1.36 7 L1.36 8.1' },
  ],
};

/** Light gray with the orange of the bridge on nose, tail and wing tips: easy to see from afar. */
const goldenGate: PaintScheme = {
  id: 'golden-gate',
  name: 'Golden Gate',
  colors: { base: '#c3c8cb', second: '#c23a1e', third: '#23282d' },
  side: [
    { ink: 'second', path: 'M0 1.4 L2.02 1.4 L1.36 -0.8 L0 -0.8 Z' },
    { ink: 'third', width: 0.09, path: 'M2.13 1.4 L1.47 -0.8' },
    { ink: 'second', width: 0.05, path: 'M2.27 1.4 L1.61 -0.8' },
    { ink: 'second', path: 'M7.62 1.5 L6.02 -0.8 L9 -0.8 L9 1.5 Z' },
    { ink: 'third', width: 0.09, path: 'M7.52 1.5 L5.92 -0.8' },
    { ink: 'second', width: 0.05, path: 'M7.38 1.5 L5.78 -0.8' },
    { ink: 'third', text: MARK, at: [5.2, -0.34], height: 0.3 },
    { ink: 'second', path: 'M0.6 -0.86 L2 -0.86 L2 -1.3 L0.6 -1.3 Z' },
    { ink: 'second', path: 'M2.7 -0.84 L3.62 -0.84 L3.48 -1.3 L2.7 -1.3 Z' },
    { ink: 'third', width: 0.06, path: 'M3.67 -0.84 L3.53 -1.3' },
  ],
  wing: [
    { ink: 'second', path: 'M4.08 2.3 L5.6 2.3 L5.6 4.5 L3.72 4.5 Z' },
    { ink: 'third', width: 0.1, path: 'M3.98 2.3 L3.62 4.5' },
    { ink: 'second', width: 0.05, path: 'M3.84 2.3 L3.48 4.5' },
  ],
  tail: [
    { ink: 'second', path: 'M1.08 7 L1.9 7 L1.9 8.1 L0.9 8.1 Z' },
    { ink: 'third', width: 0.07, path: 'M1.01 7 L0.83 8.1' },
  ],
};

export const CARDINAL_PAINT: PaintScheme[] = [pacific, sunset, goldenGate];

/** Straight rows across the wing where the skin is riveted to a rib. */
const ribs = (from: number, to: number, count: number, front: number, rear: number): SeamLine[] =>
  Array.from({ length: count }, (_, k) => {
    const x = (from + ((to - from) * k) / (count - 1)).toFixed(3);
    return { path: `M${x} ${front} L${x} ${rear}`, rivets: 0.045 };
  });

/** Joints of the metal skin. The doors, the hatches and the cowling have theirs in the shape. */
export const CARDINAL_LINES: SheetLines = {
  side: [
    { path: 'M1.55 0.26 L1.55 -0.2 L1.36 -0.72', rivets: 0.055 },
    { path: 'M4.62 0.2 L4.62 -0.9', rivets: 0.035, gap: true },
    { path: 'M5.3 0.1 L5.3 -0.9', rivets: 0.035 },
    { path: 'M5.95 0.02 L5.95 -0.9', rivets: 0.035, gap: true },
    { path: 'M6.55 -0.04 L6.55 -0.9', rivets: 0.035 },
    { path: 'M7.08 -0.1 L7.08 -0.9', rivets: 0.035, gap: true },
    { path: 'M4.62 -0.13 L7.5 -0.33', rivets: 0.04, gap: true },
    { path: 'M4.62 -0.52 L7.5 -0.5', rivets: 0.04 },
    { path: 'M3.24 -0.12 L3.24 -0.8', rivets: 0.035 },
    { path: 'M1.6 -0.62 L4.62 -0.7', rivets: 0.04 },
    { path: 'M6.7 0.12 L7.7 1.18', rivets: 0.035 },
    { path: 'M6.95 0.12 L7.62 0.12', rivets: 0.04 },
    { path: 'M7.2 0.42 L7.8 0.42', rivets: 0.04 },
    { path: 'M7.47 0.72 L7.97 0.72', rivets: 0.04 },
    { path: 'M7.74 1 L8.13 1', rivets: 0.04 },
  ],
  wing: [
    ...ribs(0.68, 5.16, 13, 2.6, 4.3),
    { path: 'M0.6 2.86 L5.18 2.8', rivets: 0.03, gap: true },
    { path: 'M0.6 3.42 L5.18 3.24', rivets: 0.03 },
    { path: 'M5.18 2.4 L5.18 4.4', gap: true },
  ],
  tail: [
    ...ribs(0.2, 1.6, 6, 7.2, 7.84),
    { path: 'M0.1 7.36 L1.6 7.36', rivets: 0.03 },
    { path: 'M1.62 7 L1.62 8.1', gap: true },
  ],
};
