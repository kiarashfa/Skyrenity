/** A flash of lightning: where, seen from the listener, and how strong. */
export interface Strike {
  /** East and south of the listener, m. */
  x: number;
  z: number;
  strength: number;
  /** It reaches the ground; otherwise it stays inside the cloud. */
  bolt: boolean;
  /** Any number, for its shape. */
  seed: number;
}

/** Thunder that arrives now. */
export interface Thunder {
  /** Way that it has traveled, m. */
  way: number;
  strength: number;
}

const SOUND_SPEED = 340;
/** Seconds between two flashes on average, in the strongest storm. */
const BETWEEN = 6;
const NEAREST = 900;
const FARTHEST = 15_000;
/** Thunder is not heard from farther away. */
const HEARD = 13_000;

/** Makes lightning by chance, and lets the thunder follow after the time that sound needs. */
export class Storm {
  /** Light of the present flash, 0 to about 1. */
  light = 0;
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
    if (share > 0.01 && this.wait <= 0) {
      this.wait = -Math.log(Math.max(1e-3, random())) * BETWEEN + 0.4;
      this.begin();
    }
    this.age += dt;
    this.light = 0;
    for (const [at, strength] of this.strokes) {
      const t = this.age - at;
      if (t >= 0) this.light += strength * Math.exp(-t / 0.07);
    }
    if (this.strokes.length && this.light < 0.002 && this.age > 1) {
      this.strokes = [];
      this.strike = null;
    }
    const now: Thunder[] = [];
    for (const c of this.coming) {
      c.left -= dt;
      if (c.left <= 0) now.push(c.thunder);
    }
    if (now.length) this.coming.splice(0, Infinity, ...this.coming.filter((c) => c.left > 0));
    return now;
  }

  private begin(): void {
    const { random } = this;
    // The same number of flashes for each piece of land.
    const way = Math.sqrt(NEAREST ** 2 + random() * (FARTHEST ** 2 - NEAREST ** 2));
    const a = random() * 2 * Math.PI;
    const strength = 0.6 + 0.4 * random();
    const bolt = random() < 0.6;
    this.strike = { x: Math.sin(a) * way, z: Math.cos(a) * way, strength, bolt, seed: random() };
    this.count++;
    this.age = 0;
    this.strokes = [[0, strength]];
    let at = 0;
    for (let k = 0; k < 3 && random() < 0.65; k++) {
      at += 0.05 + 0.11 * random();
      this.strokes.push([at, strength * (0.35 + 0.6 * random())]);
    }
    if (way < HEARD) this.coming.push({ left: way / SOUND_SPEED, thunder: { way, strength } });
  }
}
