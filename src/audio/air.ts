import type { Cues, Tone, VoiceData } from './cues.ts';
import { type Noise, Resonance, Soft } from './parts.ts';

/** Speed at which the levels below are meant, m/s. */
const CRUISE = 62;

/** Air over the airframe, its shaking near the stall, and the reed of the stall warning. */
export class AirVoice {
  left = 0;
  right = 0;
  /** What a listener outside hears of it. */
  outside = 0;
  shaking = 0;
  reed = 0;

  private readonly soft: Soft[];
  private readonly deep: Soft[];
  private readonly high: Resonance[];
  private readonly gust: Soft;
  private readonly shiver: Soft;
  private readonly rumble: Resonance;
  private readonly throat: Resonance;
  private readonly bell: Resonance;
  private rush = 0;
  private leak = 0;
  private flaps = 0;
  private buffet = 0;
  private blow = 0;
  private pitch = 400;
  private phase = 0;
  private body = 0;

  constructor(
    private readonly rate: number,
    private readonly data: VoiceData,
    private readonly noise: Noise,
  ) {
    const softs = (n: number) => Array.from({ length: n }, () => new Soft(rate));
    this.soft = softs(4);
    this.deep = softs(2);
    this.high = [new Resonance(rate), new Resonance(rate)];
    this.gust = new Soft(rate).set(1.3);
    this.shiver = new Soft(rate).set(11);
    this.rumble = new Resonance(rate).set(95, 0.9);
    this.throat = new Resonance(rate);
    this.bell = new Resonance(rate);
  }

  set(c: Cues, tone: Tone): void {
    // The windshield stands in the air behind the propeller.
    const v = Math.max(0, c.speed + 0.8 * c.wash) / CRUISE;
    const askew = 1 + 2.2 * Math.min(0.4, c.slip);
    this.rush = v ** 2.3 * askew;
    this.leak = v ** 3 * askew * tone.hiss;
    this.flaps = 0.9 * c.flaps * (Math.max(0, c.speed) / 40) ** 2;
    const at = tone.windPitch * (90 + 330 * v);
    for (const s of this.soft) s.set(at);
    for (const s of this.deep) s.set(75 + 25 * v);
    this.high[0]!.set(tone.windPitch * (1500 + 900 * v), 0.7);
    this.high[1]!.set(tone.windPitch * (1700 + 900 * v), 0.7);
    this.buffet = c.buffet;
    // An alarm: there at once, loud from the start, and on one note. Only the last bit of suction
    // presses it up a little.
    this.blow = c.warning <= 0 ? 0 : 0.75 + 0.25 * Math.min(1, 2 * c.warning);
    this.pitch = tone.warningPitch * this.data.warningHz * (1 + 0.03 * c.warning);
    this.throat.set(3 * this.pitch, 0.9);
    this.bell.set(6 * this.pitch, 1.2);
  }

  run(): void {
    const { noise, soft, deep, high } = this;
    const [a, b, both] = [noise.next(), noise.next(), noise.next()];
    const breath = 1 + 9 * this.gust.run(noise.next());
    const l = 0.8 * a + 0.6 * both;
    const r = 0.8 * b + 0.6 * both;
    const rush = this.rush * breath;
    const low = 1 + this.flaps;
    const [ln, rn] = [soft[0]!.run(l), soft[1]!.run(r)];
    this.left = soft[2]!.run(ln) * rush + deep[0]!.run(l) * rush * low;
    this.right = soft[3]!.run(rn) * rush + deep[1]!.run(r) * rush * low;
    this.outside = 0.5 * (this.left + this.right);
    this.left += 0.05 * high[0]!.run(l) * this.leak;
    this.right += 0.05 * high[1]!.run(r) * this.leak;

    if (this.buffet > 0.002) {
      // Torn air hits the tail in uneven blows, about ten in a second.
      const blows = Math.abs(this.shiver.run(noise.next())) * 45;
      this.shaking = this.rumble.run(noise.next()) * blows * this.buffet;
    } else this.shaking = 0;

    this.body += (this.blow - this.body) * (90 / this.rate);
    if (this.body > 0.001) {
      this.phase += this.pitch / this.rate;
      if (this.phase >= 1) this.phase -= 1;
      // The reed snaps open for a short part of each swing: a hard buzz, rich in overtones.
      const open = this.phase < 0.2 ? Math.sin((this.phase / 0.2) * Math.PI) : 0;
      const puff = (open - 0.127) * (1 + 0.08 * noise.next());
      this.reed = (0.5 * puff + this.throat.run(puff) + 0.8 * this.bell.run(puff)) * this.body;
    } else this.reed = 0;
  }
}
