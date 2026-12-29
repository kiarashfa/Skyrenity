import type { SystemsData } from '../../sim/systems/data.ts';

const LB = 0.45359237;
/** Aviation gasoline, kg per US gallon. */
const GALLON = 6 * LB;

/*
 * Systems of the Cessna 177B, 1977. For simulation only, not for real flying. Contents, pressures,
 * alternator, battery and suction: pilot's operating handbook, section 7. Estimated: currents of the
 * consumers, the starter, fuel in the lines, speeds at which pumps and alternator reach their full output, how
 * much ice the wing bears.
 */
export const CARDINAL_SYSTEMS: SystemsData = {
  fuel: { tankKg: 25 * GALLON, unusableKg: 0.5 * GALLON, linesKg: 0.35, pumpPsi: 4.5 },
  electrical: {
    batteryAh: 33,
    alternatorA: 60,
    alternatorRpm: [550, 1500],
    loads: {
      instruments: 1.5,
      radios: 5,
      panelLights: 2,
      navLights: 5,
      beacon: 4,
      strobes: 3,
      taxiLight: 7,
      landingLight: 8,
      starter: 160,
      pitotHeat: 8,
      fuelPump: 3,
      flaps: 9,
    },
  },
  gyros: { suctionInHg: 5, fromRpm: 1200 },
  oil: { psi: 78, fromRpm: 1900 },
  starter: { torque: 95, freeRpm: 210 },
  cabinSuction: 0.07,
  ice: { frontM2: 3.4, worstMm: 14 },
};
