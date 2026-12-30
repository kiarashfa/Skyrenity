/** How a type of aircraft moves as traffic. Meters, seconds. */
export interface Craft {
  name: string;
  /** Class of place it needs: small, twin, business, jet, heavy. */
  place: number;
  long: number;
  span: number;
  /** Nose wheel and tip of the nose ahead of the middle of the wing. */
  wheel: number;
  nose: number;
  /** Speeds at liftoff, soon after it and before touchdown. */
  lift: number;
  climb: number;
  land: number;
  /** Speeding up on the runway and slowing down after landing, m/s2. */
  thrust: number;
  brake: number;
  /** Runway that it needs. */
  runway: number;
  /** Rise after takeoff, as a share of the way. */
  steep: number;
}

const small = (name: string, long: number, span: number, wheel: number, lift: number): Craft => ({
  ...{ name, place: 0, long, span, wheel, nose: long * 0.36, lift },
  ...{ climb: lift * 1.25, land: lift * 1.08, thrust: 1.7, brake: 1.3, runway: 600, steep: 0.09 },
});
const jet = (
  name: string,
  place: number,
  [long, span, wheel]: [number, number, number],
  [lift, land]: [number, number],
  runway: number,
): Craft => ({
  ...{ name, place, long, span, wheel, nose: long * 0.47, lift, climb: lift * 1.15, land },
  ...{ thrust: place > 3 ? 1.6 : 1.9, brake: 1.7, runway, steep: 0.11 },
});

/** Names as in the model file (scripts/pipeline/parked.py). */
export const CRAFT: Readonly<Record<string, Craft>> = Object.fromEntries(
  [
    small('high', 8.3, 11, 1.75, 29),
    small('low', 8.3, 11, 1.75, 31),
    small('taildragger', 6.8, 10.6, 1.75, 22),
    { ...small('twin', 10.7, 14.8, 3.7, 42), place: 1, runway: 800 },
    { ...small('utility', 12, 15.9, 3.3, 38), place: 1, runway: 700 },
    { ...jet('business', 2, [16.6, 16, 5], [58, 55], 1400), steep: 0.14, thrust: 2.4 },
    jet('b738', 3, [39.5, 35.8, 14.6], [74, 71], 1900),
    jet('a320', 3, [37.6, 35.8, 12.6], [73, 69], 1800),
    jet('a321', 3, [44.5, 35.8, 15.8], [77, 73], 2000),
    jet('e175', 3, [31.7, 28.7, 11.3], [69, 66], 1600),
    jet('crj9', 3, [36.4, 24.9, 14.2], [72, 70], 1700),
    jet('b763', 4, [54.9, 47.6, 20.6], [78, 73], 2100),
    jet('b789', 4, [62.8, 60.1, 23.6], [80, 74], 2300),
    jet('b77w', 4, [73.9, 64.8, 28.8], [84, 77], 2500),
    jet('a359', 4, [66.8, 64.8, 26.1], [80, 72], 2300),
    jet('b748', 4, [76.3, 68.4, 27.9], [83, 79], 2500),
    jet('md11', 4, [58.6, 51.9, 20.5], [84, 80], 2400),
  ].map((c) => [c.name, c]),
);
