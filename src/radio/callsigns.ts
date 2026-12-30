import type { FlightTimes } from '../traffic/live.ts';
import { airliner, type Callsign, small } from './line.ts';

/** Makers of small aircraft by their shape. */
export const MAKERS: Record<string, readonly string[]> = {
  high: ['Cessna', 'Skyhawk', 'Skylane'],
  low: ['Cherokee', 'Cirrus', 'Bonanza'],
  taildragger: ['Citabria', 'Cub'],
  twin: ['Baron', 'Seneca'],
  utility: ['Caravan', 'Pilatus'],
  business: ['Citation', 'Gulfstream'],
};
const LAST = 'ABCDEFGHJKLMNPRSTUVWXYZ';
/** Ends of the marks of small aircraft: a digit and two letters. */
export const TAILS: readonly string[] = Array.from(
  { length: 80 },
  (_, k) => `${(k * 7 + 3) % 10}${LAST[(k * 5 + 2) % 23]}${LAST[(k * 11 + (k >> 3) + 9) % 23]}`,
);
/** Flight numbers of airlines begin here, and there are this many. */
export const FLIGHTS = { from: 100, count: 2700 } as const;

/** An airline on the radio, and how its pilots sound. */
export interface Company {
  callsign: string;
  european: boolean;
}

/** The callsign of another aircraft; the same flight always has the same one. */
export function callsignOf(
  f: Pick<FlightTimes, 'id' | 'craft' | 'heavy'>,
  company: Company | null,
): Callsign {
  const n = Math.imul(f.id + 17, 2654435761) >>> 0;
  if (company) return airliner(company.callsign, FLIGHTS.from + (n % FLIGHTS.count), f.heavy);
  const makers = MAKERS[f.craft] ?? MAKERS['high']!;
  const mark = `${10 + ((n >>> 3) % 90)}${TAILS[(n >>> 11) % TAILS.length]}`;
  return small(makers[(n >>> 23) % makers.length]!, mark);
}
