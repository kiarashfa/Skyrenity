import recorderAddress from './recorder.ts?worker&url';
import type { EarAnswer, EarOrder } from './worker.ts';

/** Off, on its way, waiting for the button, listening, writing down, or not possible. */
export type EarState = 'off' | 'loading' | 'ready' | 'open' | 'thinking' | 'failed';

/** The recognizer wants this rate. */
const RATE = 16_000;
/** Nobody speaks longer than this in one go, s. */
const MOST = 20;
/** Shorter than this was only a touch of the button, s. */
const LEAST = 0.35;
/** A little is kept after the button is let go: people let go too early, ms. */
const AFTER = 250;

/** The files that are fetched when talking is switched on. The large one comes in two pieces. */
export const EAR_FILES = ['tinyasr.wasm', 'english-1.bin', 'english-2.bin', 'speech.bin'] as const;

/** Joins the pieces of a packed file and unpacks it. */
export async function unpack(pieces: readonly Promise<Response>[]): Promise<ArrayBuffer> {
  const all = await Promise.all(pieces.map(async (r) => (await r).blob()));
  const packed = new Blob(all).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(packed).arrayBuffer();
}

/**
 * Push to talk. The sound of the microphone stays in this page: a recognizer that runs here turns it
 * into words, and then it is forgotten.
 */
export class Listener {
  state: EarState = 'off';
  /** Why it is not possible, for the player. */
  fault = '';
  private worker: Worker | null = null;
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private parts: Float32Array[] = [];
  private count = 0;
  private ended = false;

  constructor(
    private readonly load: (file: (typeof EAR_FILES)[number]) => Promise<Response>,
    private readonly onText: (text: string) => void,
  ) {}

  /** Asks for the microphone and fetches the recognizer. */
  async start(): Promise<void> {
    if (this.state !== 'off' && this.state !== 'failed') return;
    this.state = 'loading';
    this.ended = false;
    try {
      const voice = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: voice });
      if (this.ended) return stream.getTracks().forEach((t) => t.stop());
      this.stream = stream;
      this.mute(true);
      const context = (this.context = new AudioContext());
      await context.audioWorklet.addModule(recorderAddress);
      const node = new AudioWorkletNode(context, 'recorder', { numberOfOutputs: 0 });
      node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        if (this.recording) this.parts.push(data);
      };
      new MediaStreamAudioSourceNode(context, { mediaStream: stream }).connect(node);
      const [code, model, speech] = await Promise.all([
        this.load('tinyasr.wasm').then((r) => r.arrayBuffer()),
        unpack([this.load('english-1.bin'), this.load('english-2.bin')]),
        unpack([this.load('speech.bin')]),
      ]);
      if (this.ended) return;
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      await new Promise<void>((done, fail) => {
        worker.onmessage = ({ data }: MessageEvent<EarAnswer>) =>
          'ready' in data ? done() : fail(new Error('fault' in data ? data.fault : ''));
        worker.onerror = () => fail(new Error('The recognizer does not start'));
        this.send({ files: { code, model, speech } }, [code, model, speech]);
      });
      worker.onmessage = ({ data }: MessageEvent<EarAnswer>) => this.answer(data);
      this.state = 'ready';
    } catch (e) {
      if (this.ended) return;
      this.close();
      this.state = 'failed';
      const name = e instanceof DOMException ? e.name : '';
      this.fault =
        name === 'NotAllowedError'
          ? 'The browser may not use the microphone'
          : name === 'NotFoundError'
            ? 'No microphone found'
            : 'Talking could not be loaded';
    }
  }

  private send(order: EarOrder, give: Transferable[] = []): void {
    this.worker?.postMessage(order, give);
  }
  private answer(a: EarAnswer): void {
    if (this.state !== 'thinking') return;
    this.state = 'ready';
    if ('text' in a && a.id === this.count) this.onText(a.text);
    else if ('fault' in a) this.onText('');
  }
  private mute(on: boolean): void {
    for (const t of this.stream?.getTracks() ?? []) t.enabled = !on;
  }
  private get recording(): boolean {
    return this.state === 'open' || this.closing;
  }
  private closing = false;

  /** The button is pressed. */
  press(): void {
    if (this.state !== 'ready') return;
    void this.context?.resume();
    this.mute(false);
    this.parts = [];
    this.state = 'open';
  }

  /** The button is let go. `names` and `more` are words that are likely. */
  release(names: string, more: string): void {
    if (this.state !== 'open') return;
    this.state = 'thinking';
    this.closing = true;
    setTimeout(() => {
      this.closing = false;
      this.mute(true);
      void this.write(names, more);
    }, AFTER);
  }

  private async write(names: string, more: string): Promise<void> {
    const { context, parts } = this;
    this.parts = [];
    if (!context || this.state !== 'thinking') return;
    const long = parts.reduce((n, p) => n + p.length, 0);
    const seconds = Math.min(MOST, long / context.sampleRate);
    if (seconds < LEAST + AFTER / 1000) {
      this.state = 'ready';
      return;
    }
    const buffer = new AudioBuffer({ length: long, sampleRate: context.sampleRate });
    let at = 0;
    for (const p of parts) {
      buffer.copyToChannel(p as Float32Array<ArrayBuffer>, 0, at);
      at += p.length;
    }
    // Half a second of silence around it helps the recognizer.
    const room = new OfflineAudioContext(1, Math.ceil((seconds + 1) * RATE), RATE);
    const node = new AudioBufferSourceNode(room, { buffer });
    node.connect(room.destination);
    node.start(0.5);
    const sound = (await room.startRendering()).getChannelData(0);
    if (this.state !== 'thinking') return;
    this.send({ id: ++this.count, sound, names, more }, [sound.buffer]);
  }

  private close(): void {
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    void this.context?.close().catch(() => undefined);
    this.worker?.terminate();
    this.stream = this.context = this.worker = null;
    this.parts = [];
    this.closing = false;
  }

  /** Gives the microphone back. */
  stop(): void {
    this.ended = true;
    this.close();
    this.state = 'off';
  }
}
