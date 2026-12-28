import { cessna177b } from '../data/aircraft/cessna-177b.ts';
import type { AircraftData, LoadItem } from '../sim/flight/aircraft.ts';

export { type Start, type StartPlace, STARTS } from './start-places.ts';

export const AIRCRAFT: AircraftData = cessna177b;

/** Two people in front and both tanks three quarters full. */
export const LOAD: LoadItem[] = [
  ['pilot', 80],
  ['copilot', 70],
  ['fuelLeft', 50],
  ['fuelRight', 50],
].map(([place, kg]) => ({ kg: kg as number, at: AIRCRAFT.mass.places[place as string]!.at }));
