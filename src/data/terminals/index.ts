import type { TerminalField } from '../../world/terminals.ts';

/** The terminals of the airports, fetched when a flight begins. Written by scripts/pipeline/terminals.py. */
export const loadTerminals = async (): Promise<TerminalField[]> =>
  (await import('./bay.json')).default as unknown as TerminalField[];
