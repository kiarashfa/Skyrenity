export type AntiAlias = 'none' | 'msaa2' | 'msaa4' | 'temporal';

export interface QualitySettings {
  /** Drawn pixels in millions, outside and in the cockpit. */
  pixels: number;
  cockpitPixels: number;
  cloudScale: number;
  cloudSteps: number;
  /** Screen pixels per picture pixel of the ground. */
  texelPx: number;
  treesM: number;
  buildingsM: number;
}

/**
 * From the richest to the leanest. Each step takes away what is noticed least; drawn pixels go
 * last.
 */
export const LEVELS: readonly QualitySettings[] = [
  {
    pixels: 3.2,
    cockpitPixels: 2.6,
    cloudScale: 0.6,
    cloudSteps: 110,
    texelPx: 1.0,
    treesM: 9000,
    buildingsM: 24000,
  },
  {
    pixels: 2.2,
    cockpitPixels: 2.0,
    cloudScale: 0.55,
    cloudSteps: 96,
    texelPx: 1.0,
    treesM: 7000,
    buildingsM: 20000,
  },
  {
    pixels: 1.6,
    cockpitPixels: 1.6,
    cloudScale: 0.6,
    cloudSteps: 88,
    texelPx: 1.1,
    treesM: 6000,
    buildingsM: 18000,
  },
  {
    pixels: 1.6,
    cockpitPixels: 1.3,
    cloudScale: 0.5,
    cloudSteps: 72,
    texelPx: 1.2,
    treesM: 4500,
    buildingsM: 14000,
  },
  {
    pixels: 1.6,
    cockpitPixels: 1.3,
    cloudScale: 0.5,
    cloudSteps: 56,
    texelPx: 1.3,
    treesM: 3500,
    buildingsM: 12000,
  },
  {
    pixels: 1.6,
    cockpitPixels: 1.3,
    cloudScale: 0.42,
    cloudSteps: 48,
    texelPx: 1.5,
    treesM: 2500,
    buildingsM: 9000,
  },
  {
    pixels: 1.3,
    cockpitPixels: 1.15,
    cloudScale: 0.4,
    cloudSteps: 44,
    texelPx: 1.6,
    treesM: 2000,
    buildingsM: 8000,
  },
  {
    pixels: 1.0,
    cockpitPixels: 1.0,
    cloudScale: 0.4,
    cloudSteps: 40,
    texelPx: 1.8,
    treesM: 1500,
    buildingsM: 6000,
  },
];

export type Mode = 'smooth' | 'rich';
export const START_LEVEL: Record<Mode, number> = { smooth: 3, rich: 1 };

/**
 * Milliseconds of the graphics chip per frame: above `down` the picture gets leaner, below `up` for
 * a while it gets richer. The gap keeps a level from swinging back and forth.
 */
const LIMITS: Record<Mode, { down: number; up: number }> = {
  smooth: { down: 14.8, up: 12.7 },
  rich: { down: 28, up: 22.4 },
};

/**
 * Whole parts of the screen's refresh rate give an even picture. Smooth takes the fastest one that
 * can be held, never below 55; rich the one closest to 30.
 */
export function frameDivider(mode: Mode, refreshHz: number, gpuMs: number): number {
  if (mode === 'rich') return Math.max(1, Math.round(refreshHz / 30));
  let divider = 1;
  while (refreshHz / (divider + 1) >= 55 && gpuMs > (1000 / refreshHz) * divider * 0.88) divider++;
  return divider;
}

/** Changes the level by measured time: down soon, up with patience, and later after a failure. */
export class Governor {
  level: number;
  private slow = 0;
  private calm = 0;
  private wait = 8;
  private lastUp = -1e9;
  private quiet = 0;
  private samples: number[] = [];

  constructor(
    readonly mode: Mode,
    readonly richest = 0,
  ) {
    this.level = START_LEVEL[mode];
  }

  get budgetMs(): number {
    return LIMITS[this.mode].down;
  }

  /** Feeds one measured frame. Returns true when the level changed. */
  sample(gpuMs: number, now: number): boolean {
    this.samples.push(gpuMs);
    if (this.samples.length < 30) return false;
    const sorted = this.samples.toSorted((a, b) => a - b);
    this.samples = [];
    const typical = sorted[Math.floor(sorted.length * 0.75)]!;
    if (now < this.quiet) return false;
    if (typical > this.budgetMs) {
      this.calm = 0;
      if (++this.slow < 2 && typical < this.budgetMs * 1.35) return false;
      this.slow = 0;
      if (this.level >= LEVELS.length - 1) return false;
      // Falling back soon after a step up means that step was too much: wait longer next time.
      if (now - this.lastUp < 20_000) this.wait = Math.min(64, this.wait * 2);
      const jump = typical > this.budgetMs * 1.6 ? 2 : 1;
      this.level = Math.min(LEVELS.length - 1, this.level + jump);
      this.quiet = now + 1500;
      return true;
    }
    this.slow = 0;
    this.calm = typical < LIMITS[this.mode].up ? this.calm + 1 : 0;
    if (this.calm >= this.wait && this.level > this.richest) {
      this.calm = 0;
      this.level--;
      this.lastUp = now;
      this.quiet = now + 1500;
      return true;
    }
    return false;
  }
}
