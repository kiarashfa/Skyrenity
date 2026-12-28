import { type Noise, Soft } from './parts.ts';

const SPEED = 340;
/** Pieces of the channel that are heard one by one, and hills and clouds that throw the sound back. */
const PIECES = 44;
const ECHOES = 7;
/** How long each of the three bands rings after a blow, and how softly it starts, s. */
const RING = [0.045, 0.16, 0.62] as const;
const START = [0.0006, 0.004, 0.02] as const;

interface Blow {
  at: number;
  left: number;
  right: number;
  /** Strength in the bright, the middle and the deep band. */
  bands: [number, number, number];
}

/**
 * Thunder from the shape of the flash. A channel is kilometers long, and every piece of it cracks at the
 * same moment, but the sound of the far pieces comes later. So a strike nearby is one hard crack with a
 * long tail, and one far away only a rolling. The air swallows bright tones first.
 */
export class ThunderVoice {
  left = 0;
  right = 0;
  private time = 0;
  private readonly blows: Blow[] = [];
  private readonly goal = new Float64Array(6);
  private readonly now = new Float64Array(6);
  private readonly keep = [0, 0, 0];
  private readonly rise = [0, 0, 0];
  private readonly filters: Soft[];
  private awake = false;

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
  ) {
    RING.forEach((s, k) => (this.keep[k] = Math.exp(-1 / (s * rate))));
    START.forEach((s, k) => (this.rise[k] = 1 - Math.exp(-1 / (s * rate))));
    const hz = [3800, 700, 620, 620, 130, 620, 620, 130, 125, 125, 26];
    this.filters = hz.map((f) => new Soft(rate).set(f));
  }

  /** `way` is the distance of the flash in m, `side` its direction: -1 left, 1 right. */
  strike(strength: number, way: number, side: number): void {
    const any = () => 0.5 + 0.5 * this.noise.next();
    const near = Math.max(300, way);
    const heard: { d: number; loud: number; side: number }[] = [];
    // First the part between cloud and ground, then the longer one inside the cloud, away or toward us.
    let [x, h] = [0, 0];
    const lean = this.noise.next();
    for (let k = 0; k < PIECES; k++) {
      if (k < PIECES * 0.4) h += 75;
      else x += 70 + 60 * any();
      const d = Math.hypot(near + x * (0.35 + 0.65 * Math.abs(lean)), h, x * 0.5);
      // Crooked pieces that lie across our way are loud, others are hardly heard.
      const loud = (0.12 + 0.88 * any() ** 3) * (900 / (d + 600));
      heard.push({ d, loud, side: side + this.noise.next() * 0.35 });
    }
    heard.sort((a, b) => a.d - b.d);
    const first = heard[0]!.d;
    heard[0]!.loud = Math.max(heard[0]!.loud, 900 / (first + 600));
    const add = (late: number, d: number, loud: number, at: number, dull = 1) => {
      const pan = Math.max(-0.85, Math.min(0.85, at));
      const v = strength * loud;
      this.blows.push({
        at: this.time + Math.round(late * this.rate),
        left: Math.sqrt(0.5 - 0.5 * pan),
        right: Math.sqrt(0.5 + 0.5 * pan),
        bands: [v * Math.exp(-d / 750) * dull * dull, v * Math.exp(-d / 3200) * dull, v * 0.95],
      });
    };
    for (const p of heard) add((p.d - first) / SPEED, p.d, p.loud, p.side);
    for (let k = 1; k <= ECHOES; k++) {
      const late = 0.22 * k ** 1.35 * (0.8 + 0.4 * any());
      const loud = heard[0]!.loud * 0.5 * 0.74 ** k;
      add(late, first + late * SPEED, loud, k % 2 ? -side + 0.3 : side - 0.3, 0.55);
    }
    this.blows.sort((a, b) => a.at - b.at);
    this.awake = true;
  }

  run(): void {
    this.time++;
    this.left = this.right = 0;
    if (!this.awake) return;
    const { goal, now, noise, filters: f } = this;
    while (this.blows.length && this.blows[0]!.at <= this.time) {
      const b = this.blows.shift()!;
      for (let k = 0; k < 3; k++) {
        // Many blows at once are louder than one, but not by their number.
        goal[2 * k]! = Math.hypot(goal[2 * k]!, b.bands[k]! * b.left);
        goal[2 * k + 1]! = Math.hypot(goal[2 * k + 1]!, b.bands[k]! * b.right);
      }
    }
    let most = 0;
    for (let k = 0; k < 6; k++) {
      goal[k]! *= this.keep[k >> 1]!;
      now[k]! += (goal[k]! - now[k]!) * this.rise[k >> 1]!;
      most = Math.max(most, goal[k]!, now[k]!);
    }
    const [a, b, c] = [noise.next(), noise.next(), noise.next()];
    const high = f[0]!.run(a);
    const bright = 2.4 * (high - f[1]!.run(high));
    const l = f[3]!.run(f[2]!.run(0.75 * b + 0.45 * a));
    const r = f[6]!.run(f[5]!.run(0.75 * c + 0.45 * a));
    const [middleL, middleR] = [6.2 * (l - f[4]!.run(l)), 6.2 * (r - f[7]!.run(r))];
    const low = f[9]!.run(f[8]!.run(b));
    const deep = 9.5 * (low - f[10]!.run(low));
    this.left = bright * now[0]! + middleL * now[2]! + deep * now[4]!;
    this.right = bright * now[1]! + middleR * now[3]! + deep * now[5]!;
    if (!this.blows.length && most < 1e-5) {
      this.awake = false;
      goal.fill(0);
      now.fill(0);
    }
  }
}
