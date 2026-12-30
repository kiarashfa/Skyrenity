import { castOf, EUROPE, numberOf, type Reader } from '../radio/cast.ts';
import { Library, takesOf } from '../radio/clips.ts';
import { type Line, wordsOf } from '../radio/line.ts';
import { RadioEffect } from './radio-effect.ts';

/** Something to be spoken, and by whom. */
export interface Speech {
  id: number;
  voice: string;
  line: Line;
  /** The controller on this frequency, who does not answer himself. */
  station: string | null;
}

/** The part of the browser's speech that is used, so that tests can do without a browser. */
export interface Speaker {
  getVoices(): readonly { name: string; lang: string; localService: boolean }[];
  speak(u: SpeechSynthesisUtterance): void;
  cancel(): void;
}

/**
 * Reads out what is said on the radio with the voices of the browser, where there is no recording. Only voices that work on this
 * computer are used: others send every word to a server.
 */
export class BrowserVoice {
  /** The line that is being spoken. */
  speaking: number | null = null;
  private volume = 0;

  constructor(
    private readonly speaker: Speaker | null = globalThis.speechSynthesis ?? null,
    private readonly make: (words: string) => SpeechSynthesisUtterance = (w) =>
      new SpeechSynthesisUtterance(w),
  ) {}

  private voices(europe: boolean) {
    const all = this.speaker?.getVoices() ?? [];
    const own = all.filter((v) => v.localService && v.lang.startsWith('en'));
    const near = own.filter((v) => (europe ? /^en[-_]GB/ : /^en[-_]US/).test(v.lang));
    return near.length ? near : own;
  }

  /** 0 to 1, as for all sound. Silent, it does not even begin. */
  setVolume(v: number): void {
    this.volume = v;
    if (v <= 0) this.stop();
  }

  say(s: Speech): void {
    const { speaker } = this;
    const voices = this.voices(s.voice.startsWith(EUROPE));
    this.stop();
    if (!speaker || !voices.length || this.volume <= 0) return;
    const u = this.make(wordsOf(s.line));
    const n = numberOf(s.voice);
    u.voice = voices[n % voices.length] as SpeechSynthesisVoice;
    u.lang = u.voice.lang;
    u.volume = Math.min(1, this.volume * 1.3);
    // On the radio one speaks briskly. With few voices the pitch tells speakers apart.
    u.rate = 1.12 + ((n >>> 6) % 5) * 0.04;
    u.pitch = 0.8 + ((n >>> 11) % 7) * 0.07;
    u.onend = u.onerror = () => {
      if (this.speaking === s.id) this.speaking = null;
    };
    this.speaking = s.id;
    speaker.speak(u);
  }

  stop(): void {
    if (this.speaking === null) return;
    this.speaking = null;
    this.speaker?.cancel();
  }
}

/** Seconds that a line waits for its recordings; after that the browser reads it. */
const PATIENCE = 2.5;
/** Decoded recordings that are kept. */
const KEPT = 240;
/** How loud voices are against the engine. */
const LOUD = 1.5;

/** The voices on the radio: recordings, put together piece by piece and sent through a radio. */
export class RadioVoice {
  /** The line that is being spoken. */
  speaking: number | null = null;
  private volume = 0;
  private context: AudioContext | null = null;
  private effect: RadioEffect | null = null;
  private out: GainNode | null = null;
  private load: ((reader: Reader) => Promise<ArrayBuffer>) | null = null;
  private readonly libraries = new Map<Reader, Promise<Library | null>>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private playing: AudioBufferSourceNode[] = [];

  constructor(private readonly browser = new BrowserVoice()) {}

  /** From now on there is sound, and a place where the recordings are. */
  use(context: AudioContext, load: (reader: Reader) => Promise<ArrayBuffer>): void {
    this.context = context;
    this.load = load;
    this.effect = new RadioEffect(context);
    this.out = new GainNode(context);
    this.effect.output.connect(this.out).connect(context.destination);
    this.setVolume(this.volume);
  }

  /** 0 to 1, as for all sound. */
  setVolume(v: number): void {
    this.volume = v;
    this.browser.setVolume(v);
    if (this.out) this.out.gain.value = LOUD * v * v;
    if (v <= 0) this.stop();
  }

  /** Fetches the voices of these speakers before they are needed. */
  prepare(speakers: readonly string[]): void {
    if (this.volume <= 0) return;
    for (const s of speakers) void this.library(castOf(s).reader);
  }

  private library(reader: Reader): Promise<Library | null> {
    const { load } = this;
    if (!load) return Promise.resolve(null);
    let l = this.libraries.get(reader);
    if (!l) {
      l = load(reader)
        .then((data) => new Library(data))
        .catch(() => null);
      this.libraries.set(reader, l);
    }
    return l;
  }

  say(s: Speech): void {
    this.stop();
    if (this.volume <= 0) return;
    this.speaking = s.id;
    void this.play(s)
      .catch(() => false)
      .then((done) => {
        if (done || this.speaking !== s.id) return;
        this.browser.say(s);
        this.browserSpoke = true;
        this.speaking = this.browser.speaking;
      });
  }

  /** Whether a line is still being spoken. */
  get busy(): boolean {
    // The browser tells its end by itself.
    if (this.speaking !== null && this.browserSpoke && this.browser.speaking === null)
      this.speaking = null;
    return this.speaking !== null;
  }
  private browserSpoke = false;

  private async play(s: Speech): Promise<boolean> {
    const { context, effect } = this;
    this.browserSpoke = false;
    if (!context || !effect || context.state !== 'running') return false;
    const other = s.station ? castOf(s.station).reader : null;
    const { reader, rate } = castOf(s.voice, other);
    const late = new Promise<null>((done) => setTimeout(done, PATIENCE * 1000, null));
    const library = await Promise.race([this.library(reader), late]);
    const takes = library && takesOf(s.line, library.has);
    if (!library || !takes?.length) return false;
    const sounds = await Promise.all(takes.map((t) => this.decode(reader, library, t.clip)));
    // Meanwhile somebody else may have cut in.
    if (this.speaking !== s.id) return true;
    const from = context.currentTime + 0.05;
    let at = from + 0.08;
    takes.forEach((t, k) => {
      const buffer = sounds[k]!;
      const node = new AudioBufferSourceNode(context, { buffer, playbackRate: rate });
      node.connect(effect.input);
      node.start(at);
      at += buffer.duration / rate + t.rest;
      this.playing.push(node);
    });
    effect.key(from, at - from + 0.04);
    this.playing.at(-1)!.onended = () => {
      if (this.speaking === s.id) this.speaking = null;
    };
    return true;
  }

  private async decode(reader: Reader, library: Library, clip: string): Promise<AudioBuffer> {
    const name = `${reader}/${clip}`;
    const known = this.buffers.get(name);
    const buffer = known ?? (await this.context!.decodeAudioData(library.bytes(clip)));
    // What was used last stays longest.
    this.buffers.delete(name);
    this.buffers.set(name, buffer);
    if (this.buffers.size > KEPT) this.buffers.delete(this.buffers.keys().next().value!);
    return buffer;
  }

  stop(): void {
    this.browser.stop();
    if (this.speaking === null) return;
    this.speaking = null;
    for (const node of this.playing) node.stop();
    this.playing = [];
    this.effect?.cut();
  }

  dispose(): void {
    this.stop();
    this.effect?.dispose();
    this.context = this.effect = this.load = null;
  }
}
