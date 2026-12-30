/** How a voice sounds on the radio. */
export interface RadioTone {
  /** The band that comes through, Hz. */
  low: number;
  high: number;
  /** How hard the transmitter is driven, 0 to 1. */
  drive: number;
  /** Noise while somebody speaks, and the click of the button, 0 to 1. */
  noise: number;
  click: number;
}

export const RADIO_TONE: RadioTone = { low: 440, high: 2850, drive: 0.5, noise: 0.3, click: 0.4 };

/** Soft clipping: quiet parts come up, loud ones get rough edges. */
function curve(drive: number): Float32Array<ArrayBuffer> {
  const k = 1 + 14 * drive * drive;
  const out = new Float32Array(1025);
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh((i / 512 - 1) * k) / Math.tanh(k);
  return out;
}

/** Makes a radio out of clean voices: put them into `input`, and tell it when somebody holds the button. */
export class RadioEffect {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly low: BiquadFilterNode[];
  private readonly high: BiquadFilterNode[];
  private readonly shape: WaveShaperNode;
  private readonly hiss: GainNode;
  private readonly source: AudioBufferSourceNode;
  private readonly noise: AudioBuffer;
  private tone = RADIO_TONE;

  constructor(private readonly context: BaseAudioContext) {
    const filter = (type: BiquadFilterType) => new BiquadFilterNode(context, { type, Q: 0.75 });
    this.input = new GainNode(context);
    this.output = new GainNode(context);
    this.low = [filter('highpass'), filter('highpass')];
    this.high = [filter('lowpass'), filter('lowpass')];
    this.shape = new WaveShaperNode(context, { oversample: '2x' });
    const even = new DynamicsCompressorNode(context, {
      ...{ threshold: -26, ratio: 6, knee: 8, attack: 0.004, release: 0.12 },
    });
    this.noise = new AudioBuffer({
      length: context.sampleRate * 2,
      sampleRate: context.sampleRate,
    });
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.source = new AudioBufferSourceNode(context, { buffer: this.noise, loop: true });
    this.hiss = new GainNode(context, { gain: 0 });
    // The noise goes through the same speaker as the voice, but not through the transmitter.
    const chain: AudioNode[] = [
      this.input,
      ...this.low,
      this.shape,
      even,
      ...this.high,
      this.output,
    ];
    chain.reduce((a, b) => (a.connect(b), b));
    this.source.connect(this.hiss).connect(this.high[0]!);
    this.source.start();
    this.set(RADIO_TONE);
  }

  set(tone: RadioTone): void {
    this.tone = tone;
    for (const f of this.low) f.frequency.value = tone.low;
    for (const f of this.high) f.frequency.value = tone.high;
    this.shape.curve = curve(tone.drive);
    // What is driven harder is louder; this takes it back.
    this.output.gain.value = 1 / (1 + 0.9 * tone.drive);
  }

  /** Somebody presses the button for this time, s from the clock of the context. */
  key(from: number, seconds: number): void {
    const { gain } = this.hiss;
    const loud = 0.045 * this.tone.noise;
    gain.setValueAtTime(0, from);
    gain.linearRampToValueAtTime(loud, from + 0.015);
    // When the button is let go, the noise jumps up for a moment until the receiver shuts it off.
    gain.setValueAtTime(loud, from + seconds);
    gain.linearRampToValueAtTime(loud * 3.2, from + seconds + 0.02);
    gain.setValueAtTime(loud * 3.2, from + seconds + 0.09);
    gain.linearRampToValueAtTime(0, from + seconds + 0.1);
    for (const at of [from, from + seconds]) this.click(at);
  }

  /** Silence at once, whatever was still to come. */
  cut(): void {
    this.hiss.gain.cancelScheduledValues(0);
    this.hiss.gain.setValueAtTime(0, this.context.currentTime);
  }

  private click(at: number): void {
    const s = new AudioBufferSourceNode(this.context, { buffer: this.noise });
    const g = new GainNode(this.context, { gain: 0 });
    s.connect(g).connect(this.high[0]!);
    g.gain.setValueAtTime(0.22 * this.tone.click, at);
    g.gain.exponentialRampToValueAtTime(0.0005, at + 0.03);
    s.start(at, Math.random(), 0.04);
  }

  dispose(): void {
    this.source.stop();
    this.output.disconnect();
  }
}
