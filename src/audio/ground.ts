import type { Cues, Tone } from './cues.ts';
import { type Noise, Resonance, Soft } from './parts.ts';

/** Way around a tire, m: every turn is heard a little. */
const AROUND = 1.25;
/** Stones and pores that a tire meets on each meter of pavement. */
const GRAINS = 45;

/** Tires on the ground: rolling, braking, sliding, and the blow of a landing. */
export class GroundVoice {
  roll = 0;
  squeal = 0;
  thump = 0;

  private readonly hum: Resonance;
  private readonly deep: Resonance;
  private readonly grit: Resonance;
  private readonly turf: Soft;
  private readonly dull: Soft;
  private readonly rub: Resonance;
  private readonly lumps: Soft;
  private readonly rubber: Resonance;
  private readonly wander: Soft;
  private readonly leg: Resonance;
  private readonly floor: Resonance;
  private readonly things: Resonance;
  private speed = 0;
  private rolling = 0;
  private paved = 0;
  private soft = 0;
  private jolt = 0;
  private braking = 0;
  private chance = 0;
  private turned = 0;
  private turnedToo = 0;
  private skid = 0;
  private sliding = 0;
  private pitch = 900;
  private phase = 0;
  private hit = 0;
  private rattle = 0;
  private readonly hitFade: number;
  private readonly rattleFade: number;

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
  ) {
    this.hum = new Resonance(rate);
    this.deep = new Resonance(rate);
    this.grit = new Resonance(rate);
    this.turf = new Soft(rate);
    this.dull = new Soft(rate);
    this.rub = new Resonance(rate).set(430, 1.6);
    this.lumps = new Soft(rate);
    this.rubber = new Resonance(rate).set(1000, 1.6);
    this.wander = new Soft(rate).set(45);
    this.leg = new Resonance(rate).set(58, 2.2);
    this.floor = new Resonance(rate).set(150, 1.6);
    this.things = new Resonance(rate).set(1700, 1.1);
    this.hitFade = Math.exp(-1 / (0.014 * rate));
    this.rattleFade = Math.exp(-1 / (0.07 * rate));
  }

  set(c: Cues, tone: Tone): void {
    const v = Math.max(0, c.roll);
    const load = Math.sqrt(Math.max(0, Math.min(2, c.weight)));
    this.speed = v;
    this.soft = Math.max(0, Math.min(1, c.rough));
    this.paved = 1 - this.soft;
    this.rolling = Math.min(1.6, v / 28) ** 0.8 * load * tone.tires;
    this.jolt = Math.min(1, Math.max(0, c.jolt) * 4);
    this.braking = Math.min(1, c.brake) * Math.min(1, v / 12) * load * tone.tires;
    this.hum.set(80 + 2.6 * v, 2.2);
    this.deep.set(50 + 0.6 * v, 1.2);
    this.grit.set(300 + 9 * v, 1.3);
    this.turf.set(150 + 4 * v);
    this.dull.set(260 + 7 * v);
    this.lumps.set(3 + 0.35 * v);
    // The chance that a sample meets a grain. When they come too close together, they are a hiss.
    this.chance = Math.min(0.2, (GRAINS * v) / this.rate);
    this.skid = Math.min(1, Math.max(0, c.slide) / 14) ** 0.5 * load * (1 - 0.9 * this.soft);
    this.pitch = 760 + 11 * Math.min(30, Math.max(0, c.slide));
  }

  /** A wheel meets the ground with this sink speed in m/s. */
  strike(sink: number): void {
    const blow = Math.min(1.6, 0.14 + sink * 0.5);
    this.hit = Math.max(this.hit, blow);
    this.rattle = Math.max(this.rattle, blow * Math.min(1, sink * 0.7));
  }

  run(): void {
    const { noise } = this;
    if (this.rolling > 0.0005) {
      // No tire is quite round, and no two are the same size: a quick, uneven beat, not a hiss.
      const turn = this.speed / AROUND / this.rate;
      this.turned = (this.turned + turn) % 1;
      this.turnedToo = (this.turnedToo + 1.13 * turn) % 1;
      const n = noise.next();
      const lobe = (x: number) => (0.5 + 0.5 * Math.cos(2 * Math.PI * x)) ** 4;
      const beat = 0.55 + 1.1 * lobe(this.turned) + 0.8 * lobe(this.turnedToo);
      const grain = Math.abs(noise.next()) < this.chance ? noise.next() * 9 : 0;
      const road = 1.5 * this.hum.run(n) + 1.9 * this.deep.run(n);
      const pavement = this.dull.run((road + 0.3 * this.grit.run(grain)) * beat);
      const bumps = 1 + 9 * this.lumps.run(noise.next()) + 1.5 * this.jolt;
      const turf = (2.4 * this.deep.band + 0.7 * this.turf.run(n)) * Math.max(0.2, bumps);
      this.roll = (pavement * this.paved + turf * this.soft) * this.rolling * 0.75;
      this.roll += 0.45 * this.rub.run(n) * beat * this.braking;
    } else this.roll = 0;

    this.sliding +=
      ((this.skid - this.sliding) * (this.skid > this.sliding ? 400 : 45)) / this.rate;
    if (this.sliding > 0.001) {
      // Rubber sticks and slips; its pitch is never steady and falls as the wheel catches up.
      this.phase += (this.pitch * (1 + 2.4 * this.wander.run(noise.next()))) / this.rate;
      if (this.phase >= 1) this.phase -= 1;
      const saw = 2 * this.phase - 1;
      this.squeal = this.rubber.run(saw * 0.8 + noise.next() * 0.7) * this.sliding;
    } else this.squeal = 0;

    this.hit *= this.hitFade;
    this.rattle *= this.rattleFade;
    const kick = this.hit * (1 + 0.5 * noise.next());
    this.thump =
      2.6 * this.leg.run(kick) +
      1.5 * this.floor.run(kick) +
      0.16 * this.things.run(noise.next()) * this.rattle;
  }
}
