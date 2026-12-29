import type { Cues, Tone, VoiceData } from './cues.ts';
import type { Knock } from './knock.ts';
import type { Note } from './speaker.ts';
import { Synth } from './synth.ts';

/** What the page sends to the audio thread. */
export interface SoundMessage {
  cues?: Cues;
  knocks?: Knock[];
  notes?: Note[];
  tone?: Tone;
  volume?: number;
  end?: true;
}

// The browser offers these only inside its audio thread, so the usual types do not know them.
declare const sampleRate: number;
declare const registerProcessor: (name: string, kind: unknown) => void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class AircraftSound extends AudioWorkletProcessor {
  private readonly synth: Synth;
  private alive = true;

  constructor(options: { processorOptions: VoiceData }) {
    super();
    this.synth = new Synth(sampleRate, options.processorOptions);
    this.port.onmessage = ({ data }: MessageEvent<SoundMessage>) => {
      if (data.volume !== undefined) this.synth.volume = data.volume;
      if (data.tone) this.synth.tone = data.tone;
      if (data.cues) this.synth.cue(data.cues);
      if (data.knocks) this.synth.knock(data.knocks);
      if (data.notes) this.synth.play(data.notes);
      if (data.end) this.alive = false;
    };
  }

  process(_: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = outputs[0]!;
    if (left && right) this.synth.fill(left, right);
    return this.alive;
  }
}

registerProcessor('aircraft-sound', AircraftSound);
