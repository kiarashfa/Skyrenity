import { load, save } from '../platform/store.ts';
import { readTone, type Tone } from './cues.ts';

export interface SoundSettings {
  on: boolean;
  /** 0 to 1. */
  volume: number;
  /** Calls on the radio are spoken, not only written. */
  radio: boolean;
  /** The player talks on the radio with a microphone. */
  talk: boolean;
}

export function readSettings(stored: unknown): SoundSettings {
  const s = (typeof stored === 'object' && stored ? stored : {}) as Partial<SoundSettings>;
  const v = s.volume;
  return {
    on: s.on !== false,
    volume: typeof v === 'number' && v >= 0 && v <= 1 ? v : 0.7,
    radio: s.radio !== false,
    talk: s.talk === true,
  };
}

export const loadSettings = (): SoundSettings => readSettings(load('sound'));
export const saveSettings = (s: SoundSettings): boolean => save('sound', s);

/** The taste of the player on this computer over the one an aircraft comes with. */
export const loadTone = (own: Partial<Tone>): Tone =>
  readTone({ ...own, ...((load('sound-tone') as object | null) ?? {}) });
export const saveTone = (tone: Tone | null): boolean => save('sound-tone', tone);
