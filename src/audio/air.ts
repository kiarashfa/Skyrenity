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
  private readonly flutter: Soft;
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
    this.flutter = new Soft(rate).set(9);
    this.throat = new Resonance(rate).set(1150, 2.2);
    this.bell = new Resonance(rate).set(2500, 3);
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
    this.blow = c.warning <= 0 ? 0 : 0.25 + 0.75 * c.warning;
    const [from, to] = this.data.warningHz;
    this.pitch = tone.warningPitch * (from + (to - from) * c.warning);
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

    this.body += (this.blow - this.body) * (30 / this.rate);
    if (this.body > 0.001) {
      const waver = 1 + 0.35 * this.flutter.run(noise.next());
      this.phase += (this.pitch * waver) / this.rate;
      if (this.phase >= 1) this.phase -= 1;
      // The reed opens for a part of each swing and lets a puff of air through.
      const open = this.phase < 0.42 ? Math.sin((this.phase / 0.42) * Math.PI) : 0;
      const puff = (open * open - 0.21) * (1 + 0.15 * noise.next());
      this.throat.run(puff);
      this.reed = (0.35 * puff + this.throat.band + 0.5 * this.bell.run(puff)) * this.body;
    } else this.reed = 0;
  }
}
