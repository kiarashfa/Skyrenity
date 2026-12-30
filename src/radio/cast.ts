/** Who lends the radio a voice: names of the recordings. */
export const US = [
  'bella',
  'heart',
  'sarah',
  'nicole',
  'fenrir',
  'adam',
  'puck',
  'michael',
] as const;
export const UK = ['emma', 'george'] as const;
export type Reader = (typeof US)[number] | (typeof UK)[number];

/** Speakers whose name begins with this are from Europe. */
export const EUROPE = 'eu:';
/** The own voice. Nobody else has it, so that one always knows who speaks. */
export const OWN_VOICE: Reader = 'michael';
const RECORDING: Reader = 'sarah';

/** The same speaker always gets the same number. */
export function numberOf(name: string): number {
  let n = 7;
  for (const c of name) n = (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0;
  // The last letters count as much as the first ones.
  return (Math.imul(n ^ (n >>> 15), 2654435761) >>> 0) >>> 4;
}

export interface Part {
  reader: Reader;
  /** A little faster and higher or slower and deeper, so that one voice is several people. */
  rate: number;
}

const ROLES = ['Ground', 'Tower', 'Approach'];

/**
 * Who reads for a speaker. Ground, tower and approach of one place differ; `other` is the reader of the
 * controller on the same frequency, who does not answer himself.
 */
export function castOf(speaker: string, other: Reader | null = null): Part {
  if (speaker === 'me') return { reader: OWN_VOICE, rate: 1 };
  if (speaker === 'weather') return { reader: RECORDING, rate: 1 };
  const n = numberOf(speaker);
  const europe = speaker.startsWith(EUROPE);
  const all: readonly Reader[] = europe ? UK : US.filter((r) => r !== OWN_VOICE);
  const name = europe ? speaker.slice(EUROPE.length) : speaker;
  const role = ROLES.findIndex((r) => name.endsWith(` ${r}`));
  if (role >= 0) {
    const place = numberOf(name.slice(0, name.lastIndexOf(' ')));
    return { reader: all[(place + role) % all.length]!, rate: 0.98 + (n % 3) * 0.02 };
  }
  const usual = all[n % all.length]!;
  const reader = usual === other ? all[(n + 1) % all.length]! : usual;
  return { reader, rate: 0.94 + ((n >>> 8) % 7) * 0.02 };
}
