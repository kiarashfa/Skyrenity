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
    /** Current of each consumer, A. */
    loads: Record<Consumer, number>;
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
  /** Pressure in the cabin against that outside, as a share of the pressure of the oncoming air. */
  cabinSuction: number;
  ice: {
    /** Front of wing, tail and body that gathers ice, m2, and the thickness that ruins the wing, mm. */
    frontM2: number;
    worstMm: number;
  };
}

export type Consumer =
  | 'instruments'
  | 'radios'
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
