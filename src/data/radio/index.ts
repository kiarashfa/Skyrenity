import type { StationFacts } from '../../radio/place.ts';
import bay from './bay.json';

/** Written by scripts/pipeline/frequencies.py from the data of the FAA. Not for real navigation. */
export const RADIO: readonly StationFacts[] = bay.fields as unknown as StationFacts[];
