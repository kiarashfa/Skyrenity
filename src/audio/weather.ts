import type { Cues, Tone } from './cues.ts';
import { type Noise, Soft } from './parts.ts';
import { RainVoice } from './rain.ts';
import { ThunderVoice } from './thunder.ts';

/** Rain on the aircraft and around it, and thunder. */
export class WeatherVoice {
  left = 0;
  right = 0;
  outside = 0;
  readonly thunder: ThunderVoice;
  private readonly cabin: RainVoice;
  private readonly far: Soft;
  private hush = 0;

  constructor(
    rate: number,
    private readonly noise: Noise,
  ) {
    this.cabin = new RainVoice(rate, noise);
    this.thunder = new ThunderVoice(rate, noise);
    this.far = new Soft(rate).set(3000);
  }

  set(c: Cues, tone: Tone): void {
    this.cabin.set(c, tone);
    this.hush = c.rain * tone.rain;
  }

  run(): void {
    this.cabin.run();
    this.thunder.run();
    this.left = this.cabin.left;
    this.right = this.cabin.right;
    this.outside = this.hush > 1e-3 ? 0.16 * this.far.run(this.noise.next()) * this.hush : 0;
  }
}
