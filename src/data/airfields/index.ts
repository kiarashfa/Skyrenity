import type { HangarField } from '../../world/hangars.ts';

/** Hangars and fuel points of the airports. Written by scripts/pipeline/hangars.py. */
export const loadHangars = async (): Promise<HangarField[]> =>
  (await import('./bay.json')).default as unknown as HangarField[];
