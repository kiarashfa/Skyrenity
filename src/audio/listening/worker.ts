/** Writes down what was said, away from the page: the recognizer needs a moment for each sentence. */
import { Ear, type EarFiles } from './ear.ts';

export type EarOrder =
  | { files: EarFiles }
  /** Sound at 16 kHz. `names` are words that are likely, `more` others that may come. */
  | { id: number; sound: Float32Array; names: string; more: string };
export type EarAnswer = { ready: true } | { id: number; text: string } | { fault: string };

let ear: Ear | null = null;
const tell = (a: EarAnswer) => self.postMessage(a);
self.onmessage = async ({ data }: MessageEvent<EarOrder>) => {
  try {
    if ('files' in data) {
      ear = await Ear.open(data.files);
      tell({ ready: true });
    } else if (ear) tell({ id: data.id, text: ear.hear(data.sound, data.names, data.more) });
  } catch (e) {
    tell({ fault: String(e) });
  }
};
