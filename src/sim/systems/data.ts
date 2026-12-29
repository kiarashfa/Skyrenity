import type { FailureName } from './failures.ts';

/** What the systems of one aircraft are made of. */
export interface SystemsData {
  fuel: {
    /** Contents of one tank, the part of it that cannot be used, and what the lines hold, kg. */
    tankKg: number;
    unusableKg: number;
    linesKg: number;
    /** Pressure of the pumps, psi. */
    pumpPsi: number;
  };
  electrical: {
    batteryAh: number;
    alternatorA: number;
    /** The alternator starts to give at the first speed and gives all at the second, rpm. */
    alternatorRpm: [number, number];
    /** Current of each consumer, A, and the breaker it hangs on; null for the starter's own cable. */
    loads: Record<Consumer, { circuit: Circuit | null; amps: number }>;
    /** Current that each breaker bears, A. */
    circuits: Record<Circuit, number>;
  };
  gyros: {
    /** Suction that a valve holds, inches of mercury, and the engine speed that reaches it. */
    suctionInHg: number;
    fromRpm: number;
  };
  oil: {
    /** Pressure that a valve holds, psi, and the engine speed that reaches it when the oil is warm. */
    psi: number;
    fromRpm: number;
  };
  /** Torque of the starter on a standing engine, N m, and the speed at which it gives none, rpm. */
  starter: { torque: number; freeRpm: number };
  /** How likely each failure is against the others. */
  failures: Record<FailureName, number>;
  /** Pressure in the cabin against that outside, as a share of the pressure of the oncoming air. */
  cabinSuction: number;
  ice: {
    /** Front of wing, tail and body that gathers ice, m2, and the thickness that ruins the wing, mm. */
    frontM2: number;
    worstMm: number;
  };
}

/** Circuits with a breaker, in the order of the panel. */
export const CIRCUITS = [
  ...(['alternator', 'field', 'fuelPump', 'flaps', 'beacon', 'instruments'] as const),
  ...(['navLights', 'landing', 'strobes'] as const),
  ...(['turn', 'pitotHeat', 'lighter', 'audio', 'autopilot'] as const),
  ...(['radio1', 'radio2', 'radio3', 'radio4', 'radio5'] as const),
] as const;
export type Circuit = (typeof CIRCUITS)[number];

export type Consumer =
  | 'instruments'
  | 'turn'
  | 'audio'
  | 'autopilot'
  | ('radio1' | 'radio2' | 'radio3' | 'radio4' | 'radio5')
  | 'panelLights'
  | 'navLights'
  | 'beacon'
  | 'strobes'
  | 'taxiLight'
  | 'landingLight'
  | 'starter'
  | 'pitotHeat'
  | 'fuelPump'
  | 'flaps';
