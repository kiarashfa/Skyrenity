/** The files of the recognizer, unpacked. */
export interface EarFiles {
  code: ArrayBuffer;
  model: ArrayBuffer;
  speech: ArrayBuffer;
}

/** The functions of the recognizer that are used here; all numbers are places in its memory. */
interface Program {
  memory: WebAssembly.Memory;
  tinyasr_alloc(bytes: number): number;
  tinyasr_dealloc(at: number, bytes: number): void;
  tinyasr_load(m: number, ml: number, v: number, vl: number, fault: number, size: number): number;
  tinyasr_file_new(m: number, lang: number, beam: number, fault: number, size: number): number;
  tinyasr_file_set_context(f: number, a: number, b: number, c: number, score: number): void;
  tinyasr_file_push(f: number, at: number, samples: number): void;
  tinyasr_file_finish(f: number): void;
  tinyasr_file_next(f: number): number;
  tinyasr_file_free(f: number): void;
}

const FAULT = 512;
/** Paths that are followed at the same time: more is better and slower. */
const BEAM = 4;

/** The recognizer: takes sound, gives words. */
export class Ear {
  private readonly fault: number;
  private readonly model: number;

  private constructor(
    private readonly x: Program,
    files: EarFiles,
  ) {
    this.fault = x.tinyasr_alloc(FAULT);
    const [m, v] = [this.put(files.model), this.put(files.speech)];
    const sizes = [files.model.byteLength, files.speech.byteLength] as const;
    this.model = x.tinyasr_load(m, sizes[0], v, sizes[1], this.fault, FAULT);
    x.tinyasr_dealloc(m, sizes[0]);
    x.tinyasr_dealloc(v, sizes[1]);
    if (!this.model) throw new Error(this.read(this.fault) || 'The recognizer does not start');
  }

  static async open(files: EarFiles): Promise<Ear> {
    const env = { now: () => performance.now() / 1000 };
    const { instance } = await WebAssembly.instantiate(files.code, { env });
    return new Ear(instance.exports as unknown as Program, files);
  }

  private put(data: ArrayBuffer | Uint8Array): number {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const at = this.x.tinyasr_alloc(bytes.length);
    new Uint8Array(this.x.memory.buffer).set(bytes, at);
    return at;
  }
  private read(at: number): string {
    const all = new Uint8Array(this.x.memory.buffer);
    return new TextDecoder().decode(all.slice(at, all.indexOf(0, at)));
  }

  hear(sound: Float32Array, names: string, more: string): string {
    const { x } = this;
    const texts = ['en', names, more].map((t) => new TextEncoder().encode(`${t}\0`));
    const [lang, title, about] = texts.map((t) => this.put(t)) as [number, number, number];
    const bytes = sound.length * 4;
    const at = x.tinyasr_alloc(bytes);
    new Float32Array(x.memory.buffer, at, sound.length).set(sound);
    const words: string[] = [];
    const f = x.tinyasr_file_new(this.model, lang, BEAM, this.fault, FAULT);
    if (f) {
      x.tinyasr_file_set_context(f, title, about, 0, 0);
      x.tinyasr_file_push(f, at, sound.length);
      x.tinyasr_file_finish(f);
      for (let r = x.tinyasr_file_next(f); r; r = x.tinyasr_file_next(f)) {
        const part = JSON.parse(this.read(r)) as { w?: string; text?: string }[];
        words.push(...part.map((w) => w.w ?? w.text ?? ''));
      }
      x.tinyasr_file_free(f);
    }
    x.tinyasr_dealloc(at, bytes);
    [lang, title, about].forEach((p, k) => x.tinyasr_dealloc(p, texts[k]!.length));
    if (!f) throw new Error(this.read(this.fault));
    return words.join(' ').trim();
  }
}
