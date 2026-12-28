import type { Cues, Tone } from './cues.ts';
import { type Noise, Soft } from './parts.ts';

/** Drops that can sound at the same time. */
const MOST = 48;

/** What a drop hits: pitch of the knock in Hz, how long it rings and how soft it starts, in seconds. */
interface Surface {
  low: number;
  high: number;
  ring: number;
  start: number;
  gain: number;
}
/** Thin metal with a lining below it, and the windows. */
const ROOF: Surface = { low: 210, high: 640, ring: 0.0095, start: 0.0013, gain: 1 };
const PANE: Surface = { low: 750, high: 1700, ring: 0.0045, start: 0.0006, gain: 0.5 };

/** One knock: a tone that swells for a moment and dies away. */
class Drop {
  left = 0;
  right = 0;
  /** The tone turns as a pointer. */
  x = 0;
  y = 0;
  cos = 1;
  sin = 0;
  body = 0;
  edge = 0;
  bodyKeep = 0;
  edgeKeep = 0;
}

/**
 * Rain on the cabin as one hears it from the seat. Large drops are single knocks on the roof and short
 * ticks on the windows. The small ones are too many to tell apart and melt into a soft, dull wash.
 */
export class RainVoice {
  left = 0;
  right = 0;

  private readonly pool = Array.from({ length: MOST }, () => new Drop());
  private active = 0;
  /** Chance of a new drop in one sample. */
  private chance = 0;
  private hit = 0;
  private wash = 0;
  private pitch = 1;
  private readonly soft: Soft[];
  private readonly deep: Soft[];
  private readonly sway: Soft;

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
  ) {
    const softs = (n: number) => Array.from({ length: n }, () => new Soft(rate));
    this.soft = softs(6);
    this.deep = softs(2);
    this.sway = new Soft(rate).set(0.9);
  }

  set(c: Cues, tone: Tone): void {
    const rain = Math.max(0, c.rain);
    // In flight the aircraft runs into the drops: there are more of them, and they hit harder.
    const run = 1 + Math.min(3, Math.max(0, c.speed) / 26);
    const loud = tone.rain * c.inside;
    this.chance = (rain ** 1.2 * 85 * run * tone.rainDrops) / this.rate;
    // More drops at a time must not add up to a roar.
    this.hit = rain > 0 ? 0.17 * loud * Math.sqrt(run) * (0.45 + 0.55 * rain) : 0;
    this.wash = 0.62 * loud * rain * run ** 1.1;
    this.pitch = tone.rainPitch;
    const at = 620 * tone.rainPitch * (1 + 0.12 * (run - 1));
    for (const s of this.soft) s.set(at);
    for (const s of this.deep) s.set(210);
  }

  private fall(): void {
    if (this.active === MOST) return;
    const { noise, rate } = this;
    const any = () => 0.5 + 0.5 * noise.next();
    const on = any() < 0.68 ? ROOF : PANE;
    // Few drops are large. Large ones knock lower, longer and louder.
    const size = any() ** 3;
    const d = this.pool[this.active++]!;
    const hz = this.pitch * on.high * (on.low / on.high) ** (0.35 * any() + 0.65 * size);
    const turn = (2 * Math.PI * hz) / rate;
    d.cos = Math.cos(turn);
    d.sin = Math.sin(turn);
    d.x = 0;
    d.y = 1;
    d.body = d.edge = 1;
    d.bodyKeep = Math.exp(-1 / (on.ring * (0.6 + 0.8 * size) * rate));
    d.edgeKeep = Math.exp(-1 / (on.start * (1 + size) * rate));
    const loud = on.gain * (0.12 + 0.88 * size);
    const aside = 0.75 * noise.next();
    d.left = loud * Math.sqrt(0.5 - 0.5 * aside);
    d.right = loud * Math.sqrt(0.5 + 0.5 * aside);
  }

  run(): void {
    this.left = this.right = 0;
    if (this.hit <= 1e-5 && !this.active) return;
    const { noise, soft, deep, pool } = this;
    if (this.hit > 1e-5) {
      if (0.5 + 0.5 * noise.next() < this.chance) this.fall();
      // Three times softened: nothing sharp is left, only a dull murmur that comes and goes a little.
      const sway = this.wash * (1 + 7 * this.sway.run(noise.next()));
      const l = soft[2]!.run(soft[1]!.run(soft[0]!.run(noise.next())));
      const r = soft[5]!.run(soft[4]!.run(soft[3]!.run(noise.next())));
      this.left = (l - deep[0]!.run(l)) * sway;
      this.right = (r - deep[1]!.run(r)) * sway;
    }
    for (let k = this.active - 1; k >= 0; k--) {
      const d = pool[k]!;
      const x = d.x * d.cos + d.y * d.sin;
      d.y = d.y * d.cos - d.x * d.sin;
      d.x = x;
      d.body *= d.bodyKeep;
      d.edge *= d.edgeKeep;
      const v = x * (d.body - d.edge) * this.hit;
      this.left += v * d.left;
      this.right += v * d.right;
      if (d.body < 1e-3) {
        // The last one takes its place.
        pool[k] = pool[--this.active]!;
        pool[this.active] = d;
      }
    }
  }
}
