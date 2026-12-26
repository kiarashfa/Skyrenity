import type { Cues, Tone } from './cues.ts';
import { type Noise, Resonance, Soft } from './parts.ts';

/** Tires on the ground: rolling, sliding, and the blow of a landing. */
export class GroundVoice {
  roll = 0;
  squeal = 0;
  thump = 0;

  private readonly low: Resonance;
  private readonly grit: Soft;
  private readonly tread: Resonance;
  private readonly lumps: Soft;
  private readonly rubber: Resonance;
  private readonly wander: Soft;
  private readonly leg: Resonance;
  private readonly floor: Resonance;
  private readonly things: Resonance;
  private rolling = 0;
  private whir = 0;
  private lumpy = 0;
  private skid = 0;
  private sliding = 0;
  private phase = 0;
  private hit = 0;
  private rattle = 0;
  private readonly hitFade: number;
  private readonly rattleFade: number;

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
  ) {
    this.low = new Resonance(rate);
    this.grit = new Soft(rate);
    this.tread = new Resonance(rate);
    this.lumps = new Soft(rate);
    this.rubber = new Resonance(rate).set(1050, 2.5);
    this.wander = new Soft(rate).set(35);
    this.leg = new Resonance(rate).set(62, 2.2);
    this.floor = new Resonance(rate).set(155, 1.6);
    this.things = new Resonance(rate).set(1900, 1.1);
    this.hitFade = Math.exp(-1 / (0.012 * rate));
    this.rattleFade = Math.exp(-1 / (0.06 * rate));
  }

  set(c: Cues, tone: Tone): void {
    const v = Math.max(0, c.roll) / 30;
    const load = Math.sqrt(Math.max(0, Math.min(2, c.weight)));
    const soft = Math.max(0, Math.min(1, c.rough));
    this.rolling = Math.min(2, v) ** 1.1 * load * (0.55 + 1.5 * soft) * tone.tires;
    // What shakes the seat is heard as well.
    this.rolling *= 1 + 3 * Math.min(1, Math.max(0, c.jolt));
    this.whir = Math.min(2, v) ** 1.6 * load * (1 - 0.8 * soft) * tone.tires;
    this.lumpy = 0.25 + 0.75 * soft;
    this.low.set(70 + 60 * v, 0.7);
    this.grit.set(500 + 500 * v * (1 - 0.5 * soft));
    this.tread.set(380 + 420 * v, 1.2);
    // The wheels meet the lumps faster the faster they roll.
    this.lumps.set(2 + 9 * v);
    this.skid = Math.min(1, Math.max(0, c.slide) / 12) ** 0.6 * load * (1 - 0.9 * soft);
  }

  /** A wheel meets the ground with this sink speed in m/s. */
  strike(sink: number): void {
    const blow = Math.min(1.6, 0.12 + sink * 0.55);
    this.hit = Math.max(this.hit, blow);
    this.rattle = Math.max(this.rattle, blow * Math.min(1, sink * 0.8));
  }

  run(): void {
    const { noise } = this;
    if (this.rolling + this.whir > 0.0005) {
      const n = noise.next();
      const lumps = 1 + this.lumpy * 38 * this.lumps.run(noise.next());
      this.low.run(n);
      this.roll =
        (1.5 * this.low.band * Math.max(0.1, lumps) + 0.3 * this.grit.run(n)) * this.rolling +
        0.3 * this.tread.run(n) * this.whir;
    } else this.roll = 0;

    this.sliding += (this.skid - this.sliding) * (60 / this.rate);
    if (this.sliding > 0.001) {
      // Rubber sticks and slips; its pitch is never steady.
      this.phase += (870 * (1 + 2.2 * this.wander.run(noise.next()))) / this.rate;
      if (this.phase >= 1) this.phase -= 1;
      const saw = 2 * this.phase - 1;
      this.squeal = this.rubber.run(saw * 0.5 + noise.next() * 0.6) * this.sliding;
    } else this.squeal = 0;

    this.hit *= this.hitFade;
    this.rattle *= this.rattleFade;
    const kick = this.hit * (1 + 0.5 * noise.next());
    this.thump =
      2.4 * this.leg.run(kick) +
      1.3 * this.floor.run(kick) +
      0.12 * this.things.run(noise.next()) * this.rattle;
  }
}
