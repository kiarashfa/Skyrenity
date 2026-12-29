import { cessna177b } from '../data/aircraft/cessna-177b.ts';
import type { AircraftData, LoadItem } from '../sim/flight/aircraft.ts';

export { type Start, type StartPlace, STARTS } from './start-places.ts';

export const AIRCRAFT: AircraftData = cessna177b;

/** Both tanks three quarters full, kg. */
export const FUEL = { leftKg: 50, rightKg: 50 };

/** Two people in front and the fuel. */
export const LOAD: LoadItem[] = [
  ['pilot', 80],
  ['copilot', 70],
  ['fuelLeft', FUEL.leftKg],
  ['fuelRight', FUEL.rightKg],
].map(([place, kg]) => ({ kg: kg as number, at: AIRCRAFT.mass.places[place as string]!.at }));
