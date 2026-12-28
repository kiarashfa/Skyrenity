/** A flash of lightning: where, seen from the listener, and how strong. */
export interface Strike {
  /** East and south of the listener, m. */
  x: number;
  z: number;
  strength: number;
  /** It reaches the ground; otherwise it stays inside the cloud. */
  bolt: boolean;
}

/** Thunder that arrives now. */
export interface Thunder {
  /** Way that it has traveled, m. */
  way: number;
  strength: number;
  /** Where the flash was: east and south of the listener, m. */
  x: number;
  z: number;
}

const SOUND_SPEED = 340;
/** Seconds between two flashes on average, in the strongest storm. */
const BETWEEN = 6;
const NEAREST = 450;
const FARTHEST = 12_000;
/** Thunder is not heard from farther away. */
const HEARD = 13_000;
/** A faint channel feels its way down for so long before the flash, s. */
export const LEADER = 0.13;
/** Flashes come in groups: chance that another follows soon, and how soon at most, s. */
const AGAIN = 0.45;
const SOON = 2.2;

/** Makes lightning by chance, and lets the thunder follow after the time that sound needs. */
export class Storm {
  /** Light of the channel, 0 to about 1, and that of the cloud, which glows on after it. */
  light = 0;
  glow = 0;
  /** How far the faint channel has come on its way to the ground, 0 to 1. */
  grown = 0;
  strike: Strike | null = null;
  /** Counts the strikes, so that others notice a new one. */
  count = 0;
  private wait = 2;
  private age = 0;
  /** Beginning and strength of each stroke of the flash. */
  private strokes: [at: number, strength: number][] = [];
  private readonly coming: { left: number; thunder: Thunder }[] = [];

  constructor(private readonly random: () => number = Math.random) {}

  /** `share` is the strength of the storm. Returns thunder that can be heard from now on. */
  update(dt: number, share: number): Thunder[] {
    const { random } = this;
    this.wait -= dt * share;
    if (share > 0.01 && this.wait <= 0) this.begin();
    this.age += dt;
    this.light = this.glow = 0;
    this.grown = Math.min(1, this.age / LEADER);
    for (const [at, strength] of this.strokes) {
      const t = this.age - at;
      if (t < 0) continue;
      this.light += strength * Math.exp(-t / 0.06);
      // Deep in the cloud the light is thrown back and forth, and it dies away slowly.
      this.glow += strength * (0.72 * Math.exp(-t / 0.08) + 0.28 * Math.exp(-t / 0.42));
    }
    if (this.strike && this.age < LEADER) {
      this.light = 0.035 * this.strike.strength;
      this.glow = 0.05 * this.strike.strength * this.grown;
    }
    if (this.strokes.length && this.glow < 0.002 && this.age > 1) {
      this.strokes = [];
      this.strike = null;
    }
    const now: Thunder[] = [];
    for (const c of this.coming) {
      c.left -= dt;
      if (c.left <= 0) now.push(c.thunder);
    }
    if (now.length) this.coming.splice(0, Infinity, ...this.coming.filter((c) => c.left > 0));
    // A group stays in one part of the sky; the long pauses between groups keep the mean.
    if (this.wait <= 0) {
      const long = (BETWEEN - AGAIN * (0.7 + SOON / 2)) / (1 - AGAIN);
      this.wait =
        random() < AGAIN
          ? 0.7 + SOON * random()
          : 0.8 - Math.log(Math.max(1e-3, random())) * (long - 0.8);
    }
    return now;
  }

  private last: { way: number; angle: number } | null = null;

  private begin(): void {
    const { random } = this;
    const near = this.age < 3.5 ? this.last : null;
    // Somewhat more of them near by than their share of the land: those are the ones to remember.
    let way = NEAREST + (FARTHEST - NEAREST) * random() ** 0.85;
    let angle = random() * 2 * Math.PI;
    if (near) {
      way = Math.max(NEAREST, near.way + (random() - 0.5) * 2600);
      angle = near.angle + ((random() - 0.5) * 2600) / near.way;
    }
    this.last = { way, angle };
    const strength = 0.6 + 0.4 * random();
    const [x, z] = [Math.sin(angle) * way, Math.cos(angle) * way];
    this.strike = { x, z, strength, bolt: random() < 0.6 };
    this.count++;
    this.age = 0;
    this.strokes = [[LEADER, strength]];
    let at = LEADER;
    for (let k = 0; k < 3 && random() < 0.65; k++) {
      at += 0.05 + 0.11 * random();
      this.strokes.push([at, strength * (0.35 + 0.6 * random())]);
    }
    if (way < HEARD) {
      const thunder = { way, strength, x, z };
      this.coming.push({ left: LEADER + way / SOUND_SPEED, thunder });
    }
  }
}
