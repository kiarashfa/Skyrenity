import type { Cues, Tone } from './cues.ts';
import { type Noise, Soft } from './parts.ts';
import { RainVoice } from './rain.ts';

/** Rain on the aircraft and around it, and thunder. */
export class WeatherVoice {
  left = 0;
  right = 0;
  outside = 0;
  /** Thunder, the same for everybody. */
  thunder = 0;

  private readonly cabin: RainVoice;
  private readonly dull: Soft[];
  private readonly deep: Soft[];
  private readonly swell: Soft;
  private readonly far: Soft;
  private hush = 0;
  private roll = 0;
  private fade = 1;
  private crack = 0;
  private rise = 0;

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
  ) {
    this.cabin = new RainVoice(rate, noise);
    this.dull = [new Soft(rate).set(2400), new Soft(rate).set(2400)];
    this.deep = [new Soft(rate).set(120), new Soft(rate).set(190)];
    this.swell = new Soft(rate).set(1.7);
    this.far = new Soft(rate).set(3000);
  }

  set(c: Cues, tone: Tone): void {
    this.cabin.set(c, tone);
    this.hush = c.rain * tone.rain;
  }

  /** `near` is 1 for lightning beside the aircraft and 0 at the edge of what can be heard. */
  strike(strength: number, near: number): void {
    this.roll = Math.max(this.roll, strength * (0.12 + 0.88 * near ** 1.5));
    this.rise = 0;
    this.crack = near > 0.6 ? strength * (near - 0.6) * 2.2 : 0;
    // From far away only the long, low part arrives.
    this.fade = Math.exp(-1 / ((1.6 + 2.2 * (1 - near)) * this.rate));
    this.deep[0]!.set(70 + 260 * near * near);
    this.deep[1]!.set(110 + 700 * near * near);
  }

  run(): void {
    const { noise } = this;
    this.outside = this.thunder = 0;
    this.cabin.run();
    this.left = this.cabin.left;
    this.right = this.cabin.right;
    if (this.hush > 1e-3) {
      this.outside = 0.16 * this.far.run(noise.next()) * this.hush;
    }
    if (this.roll > 1e-4) {
      this.rise += (1 - this.rise) * (12 / this.rate);
      const n = noise.next();
      // It rolls: the swells are echoes from many parts of a channel some kilometers long.
      const swell = 0.35 + 34 * Math.abs(this.swell.run(noise.next()));
      const low = this.deep[1]!.run(this.deep[0]!.run(n)) * 9;
      this.thunder = low * swell * this.roll * this.rise;
      if (this.crack > 1e-3) {
        this.thunder += 0.5 * this.dull[0]!.run(n) * this.crack;
        this.crack *= Math.exp(-1 / (0.16 * this.rate));
      }
      this.roll *= this.fade;
    }
  }
}
