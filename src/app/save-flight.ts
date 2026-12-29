import type { FlightFile } from '../sim/flight/recorder.ts';
import { saveFile } from './save-file.ts';

/** Offers a recorded flight as a download. */
export const saveFlight = (flight: FlightFile): void =>
  saveFile(
    new Blob([JSON.stringify(flight)], { type: 'application/json' }),
    'skyrenity-flight',
    'json',
  );
