/** Small building blocks of the sound generator. All work one sample at a time. */

/** White noise from -1 to 1. The same seed always gives the same noise. */
export class Noise {
  constructor(private state = 0x2545f491) {}

  next(): number {
    let s = this.state;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.state = s;
    return s / 2147483648;
  }
}

/** Takes the highs away, 6 dB per octave. */
export class Soft {
  value = 0;
  private share = 1;

  constructor(private readonly rate: number) {}

  set(hz: number): this {
    this.share = 1 - Math.exp((-2 * Math.PI * Math.min(hz, this.rate * 0.45)) / this.rate);
    return this;
  }

  run(x: number): number {
    return (this.value += (x - this.value) * this.share);
  }
}

/** A filter with a resonance. After `run`, `low` and `band` hold the two outputs. */
export class Resonance {
  low = 0;
  /** Has the strength of the input at the resonance. */
  band = 0;
  private a = 0;
  private b = 0;
  private k = 1;
  private g1 = 0;
  private g2 = 0;
  private g3 = 0;

  constructor(private readonly rate: number) {}

  set(hz: number, sharp: number): this {
    const g = Math.tan((Math.PI * Math.min(hz, this.rate * 0.45)) / this.rate);
    this.k = 1 / sharp;
    this.g1 = 1 / (1 + g * (g + this.k));
    this.g2 = g * this.g1;
    this.g3 = g * this.g2;
    return this;
  }

  run(x: number): number {
    const v3 = x - this.b;
    const v1 = this.g1 * this.a + this.g2 * v3;
    const v2 = this.b + this.g2 * this.a + this.g3 * v3;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    this.low = v2;
    return (this.band = v1 * this.k);
  }
}

/** Sound that runs up and down a pipe with one open end: it comes back upside down. */
export class Pipe {
  private readonly line: Float32Array;
  private at = 0;
  private back = 0;
  private delay = 1;

  constructor(
    private readonly rate: number,
    longest = 4,
  ) {
    this.line = new Float32Array(Math.ceil((2 * longest * rate) / 400) + 2);
  }

  /** Length in m, speed of sound in the hot gas in m/s. */
  set(length: number, speed: number): this {
    const way = (2 * length * this.rate) / speed;
    this.delay = Math.max(1, Math.min(this.line.length - 2, way));
    return this;
  }

  run(x: number, strength: number): number {
    const { line, delay } = this;
    const n = line.length;
    const whole = Math.floor(delay);
    const part = delay - whole;
    let i = this.at - whole;
    if (i < 0) i += n;
    const j = i === 0 ? n - 1 : i - 1;
    const heard = line[i]! * (1 - part) + line[j]! * part;
    // High tones leave at the open end instead of coming back.
    this.back += (heard - this.back) * 0.45;
    const y = x - strength * this.back;
    line[this.at] = y;
    this.at = this.at + 1 === n ? 0 : this.at + 1;
    return y;
  }
}

/**
 * The way of sound through the air. What is heard now left the aircraft a while ago, from where it
 * was then; the change of pitch in a fly-past follows from that alone. Counts in blocks of samples.
 */
export class Way {
  /** Samples between leaving and hearing, and how far away the aircraft was when it left. */
  delay = 0;
  distance = 0;
  private readonly past: Float32Array;
  private readonly perMeter: number;
  private now: number;
  private left = 0;

  constructor(
    rate: number,
    private readonly block: number,
    speed: number,
    private readonly farthest: number,
  ) {
    this.perMeter = rate / speed / block;
    this.past = new Float32Array(Math.ceil(farthest * this.perMeter) + 4);
    this.now = this.past.length;
  }

  /** Starts anew, as if the aircraft had always been this far away. */
  settle(distance: number): this {
    this.past.fill(Math.min(distance, this.farthest));
    this.left = this.now - this.past.length + 2;
    return this.next(distance);
  }

  /** Call once for each block, with the present distance. */
  next(distance: number): this {
    const { past, perMeter } = this;
    const n = past.length;
    this.now++;
    past[this.now % n] = Math.min(distance, this.farthest);
    this.left = Math.max(this.left, this.now - n + 2);
    const arrives = (block: number) => block + past[block % n]! * perMeter;
    while (this.left < this.now - 1 && arrives(this.left + 1) <= this.now) this.left++;
    const [a, b] = [arrives(this.left), arrives(this.left + 1)];
    const part = Math.max(0, Math.min(1, (this.now - a) / Math.max(1e-6, b - a)));
    this.delay = (this.now - this.left - part) * this.block;
    const [from, to] = [past[this.left % n]!, past[(this.left + 1) % n]!];
    this.distance = from + (to - from) * part;
    return this;
  }
}
