import type { Cues } from './cues.ts';
import { type Noise, Resonance } from './parts.ts';

/** Slope of the blades' overtones, from the theory of a turning ring of forces. */
function overtones(mach: number, blades: number): number {
  const m = Math.max(0.05, Math.min(0.97, mach));
  const a = Math.acosh(1 / m);
  return Math.exp(-blades * (a - Math.tanh(a)));
}

/** A propeller: the beat of its blades, sharper the faster the tips are, and the rush of air. */
export class PropellerVoice {
  /** The beat as heard outside, and inside where the blades pass close to the cabin. */
  beat = 0;
  near = 0;
  rush = 0;
  private slope = 0.1;
  private slopeNear = 0.1;
  private level = 0;
  private air = 0;
  private readonly body: Resonance;

  constructor(
    rate: number,
    private readonly blades: number,
    private readonly noise: Noise,
  ) {
    this.body = new Resonance(rate).set(700, 0.6);
  }

  set(c: Cues): void {
    this.slope = overtones(c.tipMach * (0.45 + 0.55 * c.beside), this.blades);
    this.slopeNear = overtones(c.tipMach * 0.9, this.blades);
    const load = 0.25 + 0.75 * Math.min(1.3, Math.abs(c.thrust));
    this.level = load * Math.min(1, c.tipMach * 1.3);
    this.air = c.tipMach ** 2.5 * load;
    this.body.set(300 + 1100 * c.tipMach, 0.6);
  }

  /** `crank` is the turning of the shaft in turns. */
  run(crank: number): void {
    const phase = 2 * Math.PI * crank * this.blades;
    const c = Math.cos(phase);
    const s = Math.sin(phase);
    // No two blades are quite the same.
    const twin = 1 + 0.07 * Math.cos(2 * Math.PI * crank);
    const wave = (r: number) => (r * (0.55 * (c - r) + 0.85 * s)) / (1 - 2 * r * c + r * r);
    this.beat = wave(this.slope) * this.level * twin;
    this.near = wave(this.slopeNear) * this.level * twin;
    const passing = 0.55 + 0.45 * c;
    this.rush = this.body.run(this.noise.next()) * this.air * passing;
  }
}
