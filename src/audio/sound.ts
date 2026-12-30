import type { Cues, Tone, VoiceData } from './cues.ts';
import type { Knock } from './knock.ts';
import type { Note } from './speaker.ts';
import type { SoundMessage } from './worklet.ts';
import workletAddress from './worklet.ts?worker&url';

/** Plays the sound of one aircraft. The work happens in the browser's audio thread. */
export class Sound {
  /** For looking at the sound, on the test page. */
  readonly analyser: AnalyserNode;
  readonly context: AudioContext;
  private node: AudioWorkletNode | null = null;
  private ended = false;
  private volume = 0;
  private quiet = 1;

  private constructor() {
    this.context = new AudioContext({ latencyHint: 'balanced' });
    this.analyser = new AnalyserNode(this.context, { fftSize: 8192, smoothingTimeConstant: 0.75 });
    // Browsers keep a page silent until the player has touched it.
    for (const event of ['pointerdown', 'keydown'] as const) {
      window.addEventListener(event, this.wake);
    }
    document.addEventListener('visibilitychange', this.watch);
  }

  /** Gives null where the browser has no sound: a flight goes on without it. */
  static async start(voice: VoiceData, tone: Tone): Promise<Sound | null> {
    let sound: Sound | null = null;
    try {
      sound = new Sound();
      const { context } = sound;
      await context.audioWorklet.addModule(workletAddress);
      if (sound.ended) return null;
      const node = new AudioWorkletNode(context, 'aircraft-sound', {
        numberOfInputs: 0,
        outputChannelCount: [2],
        processorOptions: voice,
      });
      node.connect(sound.analyser).connect(context.destination);
      sound.node = node;
      sound.setTone(tone);
      sound.setVolume(sound.volume);
      sound.wake();
      return sound;
    } catch {
      sound?.dispose();
      return null;
    }
  }

  private readonly wake = (): void => {
    if (this.ended || document.hidden || this.context.state !== 'suspended') return;
    void this.context.resume().catch(() => undefined);
  };

  /** A hidden page draws nothing and flies nothing, so it is silent as well. */
  private readonly watch = (): void => {
    if (this.ended) return;
    if (document.hidden) void this.context.suspend().catch(() => undefined);
    else this.wake();
  };

  private send(message: SoundMessage): void {
    this.node?.port.postMessage(message);
  }

  /** While the browser holds the sound back, nothing is sent that would pile up. */
  cue(cues: Cues): void {
    if (this.context.state === 'running') this.send({ cues });
  }

  /** Controls that have just moved. */
  knock(knocks: Knock[]): void {
    if (knocks.length && this.context.state === 'running') this.send({ knocks });
  }

  /** Tones for the speaker in the roof; an empty list silences it. */
  play(notes: Note[]): void {
    if (this.context.state === 'running') this.send({ notes });
  }

  setTone(tone: Tone): void {
    this.send({ tone });
  }

  /** 0 to 1, as the ear counts it: half sounds about half as loud. */
  setVolume(volume: number): void {
    this.volume = volume;
    this.send({ volume: (volume * this.quiet) ** 2 });
  }

  /** Everything but voices becomes softer while somebody speaks. */
  duck(on: boolean): void {
    const quiet = on ? 0.72 : 1;
    if (quiet === this.quiet) return;
    this.quiet = quiet;
    this.setVolume(this.volume);
  }

  get state(): { running: boolean; rate: number; delayMs: number } {
    const { context: c } = this;
    const delay = (c.baseLatency ?? 0) + (c.outputLatency ?? 0);
    return { running: c.state === 'running', rate: c.sampleRate, delayMs: delay * 1000 };
  }

  dispose(): void {
    if (this.ended) return;
    this.ended = true;
    for (const event of ['pointerdown', 'keydown'] as const) {
      window.removeEventListener(event, this.wake);
    }
    document.removeEventListener('visibilitychange', this.watch);
    this.send({ end: true });
    void this.context.close().catch(() => undefined);
  }
}
