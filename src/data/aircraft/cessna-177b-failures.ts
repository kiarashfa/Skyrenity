import { NEEDED } from '../../sim/nav/gps.ts';
import type { Circuit } from '../../sim/systems/data.ts';
import type { FailureName } from '../../sim/systems/failures.ts';
import type { Systems } from '../../sim/systems/systems.ts';

/** One failure in words. */
export interface FailureWords {
  name: string;
  /** How the pilot notices it. */
  sign: string;
  /** What the co-pilot says once he has noticed it. */
  says: string;
  /** The sign can be seen now. */
  shows(s: Systems, now: { satellites: number; rolls: boolean }): boolean;
}

const popped = (s: Systems, c: Circuit) => !s.electrical.breakers[c];
const outOf = (label: string) => `the breaker ${label} is out`;

export const FAILURE_GROUPS: readonly { name: string; items: readonly FailureName[] }[] = [
  {
    name: 'Engine and fuel',
    items: [
      ...(['engine', 'magnetoLeft', 'magnetoRight', 'oilLeak', 'oilGauge'] as const),
      ...(['fuelPump', 'fuelLeak'] as const),
    ],
  },
  { name: 'Electricity', items: ['alternator', 'voltage', 'regulator'] },
  {
    name: 'Short circuits',
    items: [
      ...(['flapShort', 'gaugesShort', 'turnShort', 'pitotShort', 'pilotShort'] as const),
      ...(['radio1Short', 'radio2Short'] as const),
    ],
  },
  { name: 'Instruments', items: ['vacuum', 'pitot', 'static', 'gps'] },
  { name: 'Wheels', items: ['tire'] },
];

export const FAILURE_WORDS: Readonly<Record<FailureName, FailureWords>> = {
  engine: {
    name: 'Engine stops',
    sign: 'No power, and it does not start again',
    says: 'the engine is gone. Glide at 75 knots and pick a field',
    shows: (s) => !s.running,
  },
  magnetoLeft: {
    name: 'Left magneto',
    sign: 'Runs rough. Ignition on "right" makes it smooth',
    says: 'the engine runs rough. Try the ignition on right, then on left',
    shows: (s) => s.rough > 0.5,
  },
  magnetoRight: {
    name: 'Right magneto',
    sign: 'Runs rough. Ignition on "left" makes it smooth',
    says: 'the engine runs rough. Try the ignition on right, then on left',
    shows: (s) => s.rough > 0.5,
  },
  oilLeak: {
    name: 'Oil leak',
    sign: 'Oil pressure falls, oil gets hot, then the engine sticks',
    says: 'oil pressure falls and the oil gets hot. Little power, and land soon',
    shows: (s) => s.engine.gaugePsi < 45,
  },
  oilGauge: {
    name: 'Oil pressure gauge',
    sign: 'Pressure falls, but the oil stays as warm as before',
    says: 'oil pressure reads low. Watch whether the oil gets hot',
    shows: (s) => s.engine.gaugePsi < 45,
  },
  fuelPump: {
    name: 'Fuel pump of the engine',
    sign: 'Fuel pressure drops, then the engine starves',
    says: 'fuel pressure is gone. Switch the fuel pump on',
    shows: (s) => s.fuel.psi < 2,
  },
  fuelLeak: {
    name: 'Fuel leak, left tank',
    sign: 'The left fuel gauge falls quickly',
    says: 'the left tank loses fuel',
    shows: (s) => s.fuel.rightKg - s.fuel.leftKg > 6,
  },
  alternator: {
    name: 'Alternator',
    sign: 'The ammeter shows a discharge, later everything fades',
    says: 'the ammeter shows a discharge. Switch off what we do not need',
    shows: (s) => s.electrical.amps < -3,
  },
  voltage: {
    name: 'High voltage, passing',
    sign: 'Red lamp. Master switch off and on cures it',
    says: 'high voltage light. Switch both halves of the master off, then on',
    shows: (s) => s.electrical.tripped,
  },
  regulator: {
    name: 'Voltage regulator',
    sign: 'Red lamp that comes back after the master switch',
    says: 'high voltage light. Switch both halves of the master off, then on',
    shows: (s) => s.electrical.tripped,
  },
  flapShort: {
    name: 'Flap motor',
    sign: 'Flaps stop, and their breaker pops out',
    says: `the flaps do not move, ${outOf('FLAP')}`,
    shows: (s) => popped(s, 'flaps'),
  },
  gaugesShort: {
    name: 'Engine gauges',
    sign: 'Oil, fuel and temperature gauges fall to zero',
    says: `the engine gauges are dead, ${outOf('INST')}`,
    shows: (s) => popped(s, 'instruments'),
  },
  turnShort: {
    name: 'Turn coordinator',
    sign: 'It stays level in a turn',
    says: `the turn coordinator is dead, ${outOf('TURN C')}`,
    shows: (s) => popped(s, 'turn'),
  },
  pitotShort: {
    name: 'Pitot heat',
    sign: 'Its breaker pops out once it is on',
    says: `no pitot heat, ${outOf('PITOT')}`,
    shows: (s) => popped(s, 'pitotHeat'),
  },
  pilotShort: {
    name: 'Autopilot',
    sign: 'It lets go and does not come back',
    says: `no autopilot, ${outOf('AUTO P')}`,
    shows: (s) => popped(s, 'autopilot'),
  },
  radio1Short: {
    name: 'NAV/COM 1',
    sign: 'Dark, with a flag on the first course indicator',
    says: `the first radio is dead, ${outOf('RAD 1')}`,
    shows: (s) => popped(s, 'radio1'),
  },
  radio2Short: {
    name: 'NAV/COM 2',
    sign: 'Dark, with a flag on the second course indicator',
    says: `the second radio is dead, ${outOf('RAD 2')}`,
    shows: (s) => popped(s, 'radio2'),
  },
  vacuum: {
    name: 'Vacuum pump',
    sign: 'No suction. Horizon and heading lean over slowly',
    says: 'no suction. Do not trust the horizon and the heading indicator',
    shows: (s) => s.gyros.suction < 2.5,
  },
  pitot: {
    name: 'Pitot tube',
    sign: 'Airspeed follows the height instead of the speed',
    says: 'the airspeed cannot be right. Fly by power and nose',
    shows: (s) => s.failures.age('pitot') > 25,
  },
  static: {
    name: 'Static ports',
    sign: 'Altimeter and climb stand still',
    says: 'the altimeter stands still. Pull the alternate static source',
    shows: (s) => s.failures.age('static') > 15 && !s.panel.alternateStatic,
  },
  gps: {
    name: 'GPS antenna',
    sign: 'It looks for satellites and finds too few',
    says: 'the GPS has lost its satellites',
    shows: (_, { satellites }) => satellites < NEEDED,
  },
  tire: {
    name: 'Flat tire, left',
    sign: 'Pulls to the left on the ground',
    says: 'the left tire is flat. Hold it with the right pedal and brake',
    shows: (_, { rolls }) => rolls,
  },
};

/** How often something breaks when it is left to chance: mean time between two failures, minutes. */
export const FAILURE_RATES = [
  { id: 'off', name: 'Never', minutes: null },
  { id: 'rare', name: 'About every 2 hours', minutes: 120 },
  { id: 'some', name: 'About every 30 minutes', minutes: 30 },
  { id: 'often', name: 'About every 8 minutes', minutes: 8 },
] as const;
export type FailureRate = (typeof FAILURE_RATES)[number]['id'];
