import type { YardFile } from '../../world/service.ts';
import type { TerminalField } from '../../world/terminals.ts';

/** The terminals of the airports, fetched when a flight begins. Written by scripts/pipeline/terminals.py. */
export const loadTerminals = async (): Promise<TerminalField[]> =>
  (await import('./bay.json')).default as unknown as TerminalField[];

/** Where vehicles wait at the gates, by airport. Written by scripts/pipeline/yards.ts. */
export const loadYards = async (): Promise<Record<string, YardFile>> =>
  (await import('./yards.json')).default as unknown as Record<string, YardFile>;
