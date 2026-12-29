import type { SystemsData } from '../../sim/systems/data.ts';

const LB = 0.45359237;
/** Aviation gasoline, kg per US gallon. */
const GALLON = 6 * LB;

/*
 * Systems of the Cessna 177B, 1977. For simulation only, not for real flying. Contents, pressures,
 * alternator, battery, suction and what hangs on which breaker: pilot's operating handbook, section 7.
 * Estimated: currents of the consumers, most of the breakers, how likely each failure is, the starter, fuel in the lines, speeds at which pumps and alternator reach their full output, how
 * much ice the wing bears.
 */
export const CARDINAL_SYSTEMS: SystemsData = {
  fuel: { tankKg: 25 * GALLON, unusableKg: 0.5 * GALLON, linesKg: 0.35, pumpPsi: 4.5 },
  electrical: {
    batteryAh: 33,
    alternatorA: 60,
    alternatorRpm: [550, 1500],
    loads: {
      instruments: { circuit: 'instruments', amps: 1.2 },
      panelLights: { circuit: 'instruments', amps: 2 },
      turn: { circuit: 'turn', amps: 0.3 },
      radio1: { circuit: 'radio1', amps: 1.5 },
      radio2: { circuit: 'radio2', amps: 1.5 },
      radio3: { circuit: 'radio3', amps: 0.6 },
      radio4: { circuit: 'radio4', amps: 0.8 },
      radio5: { circuit: 'radio5', amps: 0.4 },
      audio: { circuit: 'audio', amps: 0.2 },
      autopilot: { circuit: 'autopilot', amps: 2 },
      navLights: { circuit: 'navLights', amps: 5 },
      beacon: { circuit: 'beacon', amps: 4 },
      strobes: { circuit: 'strobes', amps: 3 },
      taxiLight: { circuit: 'landing', amps: 7 },
      landingLight: { circuit: 'landing', amps: 8 },
      starter: { circuit: null, amps: 160 },
      pitotHeat: { circuit: 'pitotHeat', amps: 8 },
      fuelPump: { circuit: 'fuelPump', amps: 3 },
      flaps: { circuit: 'flaps', amps: 9 },
    },
    circuits: {
      ...{ alternator: 60, field: 5, fuelPump: 5, flaps: 15, beacon: 10, instruments: 10 },
      ...{ navLights: 10, landing: 20, strobes: 5 },
      ...{ turn: 5, pitotHeat: 10, lighter: 10, audio: 5, autopilot: 5 },
      ...{ radio1: 5, radio2: 5, radio3: 5, radio4: 5, radio5: 5 },
    },
  },
  gyros: { suctionInHg: 5, fromRpm: 1200 },
  oil: { psi: 78, fromRpm: 1900 },
  failures: {
    ...{ engine: 2, magnetoLeft: 4, magnetoRight: 4, oilLeak: 3, oilGauge: 3 },
    ...{ fuelPump: 4, fuelLeak: 2 },
    ...{ alternator: 8, voltage: 5, regulator: 4 },
    ...{ flapShort: 4, gaugesShort: 3, turnShort: 3, pitotShort: 2, pilotShort: 3 },
    ...{ radio1Short: 3, radio2Short: 3 },
    ...{ vacuum: 8, pitot: 4, static: 3, gps: 4, tire: 3 },
  },
  starter: { torque: 95, freeRpm: 210 },
  cabinSuction: 0.07,
  ice: { frontM2: 3.4, worstMm: 14 },
};
