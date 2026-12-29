import { type Noise, Resonance } from './parts.ts';

/** What a control sounds like when it moves: small blows on plastic and metal. */
interface Shape {
  /** Blows, one after another: seconds from the start, and strength. */
  blows: [at: number, strength: number][];
  /** What rings after each blow: pitch in Hz, how long in ms, strength. */
  rings: [hz: number, ms: number, gain: number][];
  /** The dry snap of the contact: color in Hz, length in ms, strength. */
  snap?: [hz: number, ms: number, gain: number];
  /** A rod or a plunger that slides: color in Hz, length in ms, strength. */
  slide?: [hz: number, ms: number, gain: number];
}

export const KNOCKS = {
  /** A rocker switch, and the heavier pair of the master switch. */
  rocker: {
    blows: [
      [0, 1],
      [0.009, 0.55],
    ],
    rings: [
      [310, 9, 0.5],
      [1250, 5, 0.7],
      [2900, 3, 0.4],
    ],
    snap: [3800, 1.2, 0.5],
  },
  master: {
    blows: [
      [0, 1],
      [0.013, 0.8],
    ],
    rings: [
      [190, 16, 0.9],
      [720, 9, 0.7],
      [2100, 4, 0.4],
    ],
    snap: [2600, 2, 0.5],
  },
  /** A small bat of metal. */
  toggle: {
    blows: [
      [0, 1],
      [0.006, 0.6],
    ],
    rings: [
      [900, 6, 0.5],
      [2600, 6, 0.5],
      [4700, 4, 0.3],
    ],
    snap: [5200, 1, 0.4],
  },
  /** A breaker jumps out by its spring, and is pushed in until it holds. */
  pop: {
    blows: [[0, 1.2]],
    rings: [
      [540, 8, 0.6],
      [1500, 8, 0.7],
      [3400, 9, 0.45],
      [5600, 5, 0.2],
    ],
    snap: [4500, 1.5, 0.6],
  },
  push: {
    blows: [
      [0, 0.35],
      [0.024, 1],
    ],
    rings: [
      [420, 10, 0.7],
      [1700, 5, 0.6],
    ],
    snap: [2800, 1.2, 0.3],
  },
  /** One place of a knob, and a knob without places. */
  detent: {
    blows: [[0, 0.75]],
    rings: [
      [700, 4, 0.3],
      [1900, 3, 0.6],
      [3600, 2.5, 0.35],
    ],
    snap: [4200, 0.8, 0.4],
  },
  soft: { blows: [[0, 0.3]], rings: [[1100, 3, 0.6]], snap: [2400, 1.5, 0.25] },
  /** A key that goes in and comes back. */
  button: {
    blows: [
      [0, 0.7],
      [0.06, 0.4],
    ],
    rings: [
      [800, 4, 0.55],
      [2300, 3, 0.4],
    ],
    snap: [3000, 1, 0.3],
  },
  /** The ignition key from one place to the next. */
  key: {
    blows: [
      [0, 1],
      [0.018, 0.5],
    ],
    rings: [
      [1400, 6, 0.5],
      [3300, 7, 0.45],
      [5200, 6, 0.2],
    ],
    snap: [4000, 1, 0.4],
  },
  /** The fuel valve below the floor, and the flap lever in its slot. */
  valve: {
    blows: [
      [0.07, 1],
      [0.1, 0.5],
    ],
    rings: [
      [140, 30, 1],
      [420, 18, 0.6],
      [1300, 8, 0.25],
    ],
    slide: [700, 90, 0.2],
  },
  notch: {
    blows: [[0, 1]],
    rings: [
      [260, 14, 0.8],
      [980, 8, 0.5],
      [2200, 4, 0.3],
    ],
    snap: [2600, 1.5, 0.3],
  },
  /** A knob on a rod: all the way, only its end, and a little of its way. */
  pull: {
    blows: [[0.12, 0.9]],
    rings: [
      [170, 20, 0.9],
      [600, 9, 0.4],
    ],
    slide: [900, 130, 0.25],
  },
  stop: {
    blows: [[0, 0.7]],
    rings: [
      [170, 20, 0.9],
      [600, 9, 0.4],
    ],
  },
  rub: { blows: [], rings: [], slide: [900, 70, 0.12] },
  primer: {
    blows: [
      [0.3, 0.5],
      [0.66, 0.9],
    ],
    rings: [
      [220, 16, 0.8],
      [830, 8, 0.4],
    ],
    slide: [1300, 640, 0.16],
  },
  /** The teeth of the parking brake. */
  ratchet: {
    blows: [
      [0, 0.5],
      [0.045, 0.6],
      [0.09, 0.6],
      [0.14, 1],
    ],
    rings: [
      [330, 12, 0.5],
      [760, 7, 0.6],
      [1900, 6, 0.4],
    ],
    snap: [2600, 1.5, 0.3],
  },
  /** The big relay of the battery, and the pinion of the starter that jumps into its ring. */
  relay: {
    blows: [[0.03, 1]],
    rings: [
      [95, 35, 1],
      [240, 20, 0.6],
      [900, 7, 0.2],
    ],
  },
  pinion: {
    blows: [
      [0, 1],
      [0.045, 0.7],
    ],
    rings: [
      [160, 25, 1],
      [850, 30, 0.4],
      [2100, 18, 0.2],
    ],
    snap: [1800, 6, 0.3],
  },
} satisfies Record<string, Shape>;
export type KnockName = keyof typeof KNOCKS;

/** One knock: its strength, and where it is, left -1 to right 1. */
export interface Knock {
  name: KnockName;
  loud: number;
  side: number;
}

/** Something that rings and dies away. */
interface Ring {
  /** Samples until it begins. */
  wait: number;
  x: number;
  y: number;
  cos: number;
  sin: number;
  left: number;
  right: number;
}
/** Noise with a shape: a snap that dies away, or a rod that slides and stops. */
interface Rush {
  wait: number;
  age: number;
  length: number;
  fades: boolean;
  gain: number;
  color: Resonance;
  left: number;
  right: number;
}

/** Everything still sounding is kept in lists, the oldest goes when there is too much. */
const MOST = 60;
/** Walls close by send a click back after these seconds. */
const BACK = [0.0031, 0.0047] as const;

/** Switches, knobs, levers and breakers. */
export class KnockVoice {
  left = 0;
  right = 0;
  private rings: Ring[] = [];
  private rushes: Rush[] = [];
  private readonly echo: Float32Array[];
  private at = 0;
  /** Samples for which the walls still answer. */
  private rest = 0;

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
  ) {
    this.echo = BACK.map((s) => new Float32Array(Math.round(s * rate)));
  }

  /** `color` makes everything duller or brighter. */
  strike({ name, loud, side }: Knock, color: number): void {
    const shape: Shape = KNOCKS[name];
    const { rate, noise } = this;
    // No two clicks of one switch are quite the same.
    const pitch = color * (1 + 0.035 * noise.next());
    const force = 0.32 * loud * (1 + 0.15 * noise.next());
    const [left, right] = [1 - 0.55 * Math.max(0, side), 1 + 0.55 * Math.min(0, side)];
    for (const [at, strength] of shape.blows) {
      const wait = Math.round(at * rate);
      for (const [hz, ms, gain] of shape.rings) {
        const turn = (2 * Math.PI * Math.min(hz * pitch, rate * 0.45)) / rate;
        const fade = Math.exp(-1 / (ms * 0.001 * rate));
        this.rings.push({
          ...{ wait, x: strength * gain * force, y: 0, left, right },
          ...{ cos: fade * Math.cos(turn), sin: fade * Math.sin(turn) },
        });
      }
      if (shape.snap) this.rush(shape.snap, wait, strength * force, true, pitch, left, right);
    }
    if (shape.slide) this.rush(shape.slide, 0, force, false, pitch, left, right);
    this.rings = this.rings.slice(-MOST);
    this.rushes = this.rushes.slice(-MOST / 4);
  }

  private rush(
    [hz, ms, gain]: [number, number, number],
    wait: number,
    force: number,
    fades: boolean,
    pitch: number,
    left: number,
    right: number,
  ): void {
    const color = new Resonance(this.rate).set(hz * pitch, fades ? 0.8 : 1.4);
    const length = ms * 0.001 * this.rate;
    this.rushes.push({ wait, age: 0, length, fades, gain: 2 * gain * force, color, left, right });
  }

  run(): void {
    const { rings, rushes, echo } = this;
    if (!rings.length && !rushes.length && this.rest <= 0) {
      this.left = this.right = 0;
      return;
    }
    let [l, r] = [0, 0];
    for (let k = rings.length - 1; k >= 0; k--) {
      const g = rings[k]!;
      if (g.wait-- > 0) continue;
      const x = g.x * g.cos - g.y * g.sin;
      g.y = g.x * g.sin + g.y * g.cos;
      g.x = x;
      l += g.y * g.left;
      r += g.y * g.right;
      if (Math.abs(g.x) + Math.abs(g.y) < 1e-5) rings.splice(k, 1);
    }
    for (let k = rushes.length - 1; k >= 0; k--) {
      const g = rushes[k]!;
      if (g.wait-- > 0) continue;
      const t = g.age++ / g.length;
      const shape = g.fades ? Math.exp(-t) : Math.sin(Math.PI * Math.min(1, t)) ** 0.7;
      const v = g.color.run(this.noise.next()) * shape * g.gain;
      l += v * g.left;
      r += v * g.right;
      if (t >= (g.fades ? 9 : 1)) rushes.splice(k, 1);
    }
    this.rest = rings.length || rushes.length ? 0.03 * this.rate : this.rest - 1;
    const [a, b] = echo as [Float32Array, Float32Array];
    const [i, j] = [this.at % a.length, this.at % b.length];
    this.at++;
    this.left = l + 0.42 * b[j]!;
    this.right = r + 0.42 * a[i]!;
    // Each side hears what the other wall sends back.
    a[i] = 0.7 * this.left;
    b[j] = 0.7 * this.right;
  }
}
