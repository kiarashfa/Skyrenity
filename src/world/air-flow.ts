import { DEG, EARTH_A, type Geo, type Vec3 } from '../sim/math/geo.ts';
import type { Weather } from './weather.ts';

/** The part of the weather that moves the air. */
export type Winds = Pick<
  Weather,
  | ('windE' | 'windS' | 'aloftE' | 'aloftS' | 'highE' | 'highS' | 'gust' | 'thermals')
  | ('cover' | 'baseM' | 'tall' | 'rain' | 'showers' | 'storm')
>;

/** Clouds over a place: how thick they stand there against the rest of the sky, and rain out of them. */
export interface Overhead {
  /** Zero is the mean of the sky, 1 the middle of a cloud, below zero the gaps. */
  heap: number;
  /** Rain out of single clouds, 0 to 1. */
  rain: number;
}

/** What the air flows over and under. Answers at once, from memory. */
export interface Scene {
  ground(lat: number, lon: number): number;
  water(lat: number, lon: number): boolean;
  /** Null while the clouds are not known yet. */
  over(p: Geo): Overhead | null;
  /** Sine of the height of the sun. */
  sun(): number;
}

/** Heights over the ground for which the weather names a wind, m. */
export const WIND_HEIGHTS = [10, 900, 3000] as const;
/** Roughness of open ground, m: the wind ends this far above it. */
const ROUGH = 0.03;
const MODES = 48;
/** Longest and shortest eddy, and the size that holds the most energy, m. */
const EDDIES = { long: 1500, short: 13, main: 420 };
/** How often the surroundings are looked at, s, and how fast the air takes that on, s. */
const LOOK = 0.08;
const EASE = 0.5;
/** Strongest thermal of a good day, m/s. */
const LIFT = 2.6;
/** Cells of thermals without clouds, m, and how long one lives, s. */
const CELL = 2300;
const LIFE = 900;

const share = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (a: number, b: number, v: number) => {
  const t = share((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Mean wind at a height over the ground. Near the ground it grows with the logarithm of the height, from
 * there to 900 m it turns and grows into the wind aloft in the same way, and above it changes evenly.
 */
export function windAt(w: Winds, over: number, out: { x: number; z: number }): void {
  const h = Math.max(over, 0.4);
  const [low, mid, top] = WIND_HEIGHTS;
  if (h <= low) {
    const k = Math.max(0, Math.log(h / ROUGH) / Math.log(low / ROUGH));
    out.x = w.windE * k;
    out.z = w.windS * k;
  } else if (h <= mid) {
    const k = Math.log(h / low) / Math.log(mid / low);
    out.x = w.windE + (w.aloftE - w.windE) * k;
    out.z = w.windS + (w.aloftS - w.windS) * k;
  } else {
    const k = Math.min(1.5, (h - mid) / (top - mid));
    out.x = w.aloftE + (w.highE - w.aloftE) * k;
    out.z = w.aloftS + (w.highS - w.aloftS) * k;
  }
}

/** A thermal without a cloud: cells on a grid, each with one column that rises for a while. */
function blue(x: number, z: number, time: number): number {
  const [i, j] = [Math.floor(x / CELL), Math.floor(z / CELL)];
  let best = 0;
  for (let b = -1; b <= 1; b++) {
    for (let a = -1; a <= 1; a++) {
      const luck = (n: number) => chance(i + a, j + b, n);
      const age = time / LIFE + luck(3);
      const turn = Math.floor(age) * 7;
      const cx = (i + a + 0.15 + 0.7 * luck(1 + turn)) * CELL;
      const cz = (j + b + 0.15 + 0.7 * luck(2 + turn)) * CELL;
      const wide = 210 + 190 * luck(4 + turn);
      const alive = smooth(0, 0.2, age % 1) * (1 - smooth(0.75, 1, age % 1));
      const r2 = ((x - cx) ** 2 + (z - cz) ** 2) / wide ** 2;
      best = Math.max(best, alive * (0.55 + 0.45 * luck(5 + turn)) * Math.exp(-r2));
    }
  }
  // What rises in a few places sinks slowly in all others.
  return best - 0.12;
}

/** A number from 0 to 1 that belongs to a cell. */
function chance(i: number, j: number, n: number): number {
  let h = Math.imul(i, 1597334677) ^ Math.imul(j, 3812015801 | 0) ^ Math.imul(n, 2798796415 | 0);
  h = Math.imul(h ^ (h >>> 15), 2246822519 | 0);
  h = Math.imul(h ^ (h >>> 13), 3266489917 | 0);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Gusts as a field in space that the wind carries along: a sum of waves of many lengths, each at a right
 * angle to its own way, so that air is neither made nor lost. Strengths follow the spectrum of von Karman.
 * Each of the three directions has a mean square of one.
 */
export class Eddies {
  readonly wave: Float64Array;
  readonly push: Float64Array;
  readonly phase: Float64Array;
  /** Length of the wave number of each, 1/m. */
  readonly k: Float64Array;
  /** How much of its rise and fall is left close to the ground. */
  readonly rise: Float64Array;

  constructor(seed = 17, count = MODES) {
    this.wave = new Float64Array(count * 3);
    this.push = new Float64Array(count * 3);
    this.phase = new Float64Array(count);
    this.k = new Float64Array(count);
    this.rise = new Float64Array(count).fill(1);
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed + 0.5) / 4294967296;
    };
    for (let n = 0; n < 20; n++) random();
    const { long, short, main } = EDDIES;
    const strength = new Float64Array(count);
    let sum = 0;
    for (let n = 0; n < count; n++) {
      const length = long * (short / long) ** ((n + random()) / count);
      const k = (2 * Math.PI) / length;
      this.k[n] = k;
      this.phase[n] = 2 * Math.PI * random();
      // Directions evenly over the ball: one after the other along a spiral.
      const up = 1 - (2 * ((n * 0.618034) % 1) + (random() - 0.5) * 0.04);
      const flat = Math.sqrt(Math.max(0, 1 - up * up));
      const a = n * 2.399963 + random();
      const way = [flat * Math.cos(a), up, flat * Math.sin(a)] as const;
      // Any direction across that way.
      const b = 2 * Math.PI * random();
      const helper = Math.abs(way[1]) < 0.8 ? ([0, 1, 0] as const) : ([1, 0, 0] as const);
      const s = unit(cross(way, helper));
      const t = cross(way, s);
      const kl = (k * main) / 1.339 / (2 * Math.PI) ** 0.5;
      // Energy per octave: the lengths are spread evenly over the octaves.
      strength[n] = (kl ** 5 / (1 + kl * kl) ** (17 / 6)) ** 0.5;
      sum += strength[n]! ** 2;
      for (let d = 0; d < 3; d++) {
        this.wave[3 * n + d] = way[d]! * k;
        this.push[3 * n + d] = s[d]! * Math.cos(b) + t[d]! * Math.sin(b);
      }
    }
    const each = Math.sqrt(6 / sum);
    for (let n = 0; n < count; n++) {
      for (let d = 0; d < 3; d++) this.push[3 * n + d]! *= strength[n]! * each;
    }
  }

  /** The ground stops rising and falling air, large eddies far above it and small ones close to it. */
  settle(over: number): void {
    const { k, rise } = this;
    for (let n = 0; n < k.length; n++) rise[n] = 1 - Math.exp(-0.9 * k[n]! * Math.max(0.5, over));
  }

  at(x: number, y: number, z: number, out: Vec3): void {
    const { wave, push, phase, rise } = this;
    let [a, b, c] = [0, 0, 0];
    for (let n = 0, m = 0; n < phase.length; n++, m += 3) {
      const s = Math.cos(wave[m]! * x + wave[m + 1]! * y + wave[m + 2]! * z + phase[n]!);
      a += push[m]! * s;
      b += push[m + 1]! * s * rise[n]!;
      c += push[m + 2]! * s;
    }
    out.x = a;
    out.y = b;
    out.z = c;
  }
}

type Triple = readonly [number, number, number];
const cross = (a: Triple, b: Triple): Triple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Triple): Triple => {
  const k = 1 / Math.hypot(...a);
  return [a[0] * k, a[1] * k, a[2] * k];
};

/** What the surroundings do to the air at a place. */
interface Bent {
  /** Height of the ground, m. */
  ground: number;
  /** Share of the mean wind that is left behind a hill. */
  open: number;
  /** Air that rises over slopes, in thermals and clouds, and sinks in rain, m/s. */
  up: number;
  /** Air that runs away from under a shower, m/s to the east and south. */
  outE: number;
  outS: number;
  /** Strength of the gusts, m/s. */
  rough: number;
}
const FLAT: Bent = { ground: 0, open: 1, up: 0, outE: 0, outS: 0, rough: 0 };

/**
 * The movement of the air, the same for wings, windsocks and numbers on the screen. The mean wind follows
 * the weather by height. Gusts are carried along by it. Slopes, thermals, clouds and showers bend it.
 *
 * Simplifications: hills act through the slope and the height within 2.5 km, not through a real flow; all
 * gusts travel with one wind; other aircraft leave no wake yet.
 */
export class AirFlow {
  /** Share of gusts, and of all else that makes flying hard, that is let through. */
  ease = 1;
  /** Nothing moves: for finding steady flight. */
  still = false;
  readonly bent: Bent = { ...FLAT };
  private readonly goal: Bent = { ...FLAT };
  private readonly eddies = new Eddies();
  private readonly mean = { x: 0, z: 0 };
  private readonly swirl: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly spot: Geo = { lat: 0, lon: 0, height: 0 };
  /** The same for places away from the aircraft. */
  private readonly elsewhere = { eddies: new Eddies(), bent: { ...FLAT }, mean: { x: 0, z: 0 } };
  /** Way that the air has gone, m. */
  private readonly gone = { x: 0, z: 0 };
  private time = NaN;
  private looked = -Infinity;
  /** Meters per radian of longitude, the same for a whole flight: the pattern must not slide. */
  private across = 0;

  constructor(
    readonly winds: () => Winds,
    private readonly scene: Scene,
  ) {}

  /** Call when the aircraft is put somewhere else. */
  reset(): void {
    this.time = NaN;
  }

  /** Wind over the ground at a place, m/s to the east, up and to the south. */
  at(p: Geo, time: number, out: Vec3): void {
    if (this.still) {
      out.x = out.y = out.z = 0;
      return;
    }
    if (time !== this.time) this.go(p, time);
    const { bent: b, mean, swirl, gone, ease } = this;
    this.eddies.at(p.lon * this.across - gone.x, p.height, -p.lat * EARTH_A - gone.z, swirl);
    const gusts = b.rough * ease;
    out.x = mean.x + gusts * swirl.x;
    out.y = b.up + gusts * swirl.y;
    out.z = mean.z + gusts * swirl.z;
  }

  /**
   * The air at any other place, some seconds from now or ago. The flight goes on as if nobody had asked.
   * Gusts and clouds go on with the wind until then, the weather stays as it is.
   */
  probe(p: Geo, ahead: number, out: Vec3): void {
    const { eddies, bent: b, mean } = this.elsewhere;
    this.across ||= EARTH_A * Math.cos(p.lat);
    this.bend(p, this.time || 0, b, eddies, ahead);
    this.blend(p, b, mean);
    const { gone, ease } = this;
    const go = { x: gone.x + this.mean.x * ahead, z: gone.z + this.mean.z * ahead };
    eddies.at(p.lon * this.across - go.x, p.height, -p.lat * EARTH_A - go.z, out);
    const gusts = b.rough * ease;
    out.x = mean.x + gusts * out.x;
    out.y = b.up + gusts * out.y;
    out.z = mean.z + gusts * out.z;
  }

  /** The wind at the last place without its gusts: what an instrument would show after a while. */
  get steady(): { x: number; z: number } {
    return this.mean;
  }

  private go(p: Geo, time: number): void {
    const dt = time - this.time;
    const fresh = !(dt >= 0 && dt < 1);
    this.time = time;
    this.across ||= EARTH_A * Math.cos(p.lat);
    const { bent: b, goal, mean } = this;
    if (fresh || time - this.looked > LOOK || time < this.looked) {
      this.looked = time;
      this.bend(p, time, goal, this.eddies);
    }
    const s = fresh ? 1 : 1 - Math.exp(-dt / EASE);
    for (const k of Object.keys(b) as (keyof Bent)[]) b[k] += (goal[k] - b[k]) * s;
    this.blend(p, b, mean);
    if (fresh) return;
    this.gone.x += mean.x * dt;
    this.gone.z += mean.z * dt;
  }

  /** Wind without gusts, as the land and the showers leave it. */
  private blend(p: Geo, b: Bent, mean: { x: number; z: number }): void {
    const { ease } = this;
    windAt(this.winds(), p.height - b.ground, mean);
    // A gentler day also has less wind, or a landing across it would stay as hard.
    const less = b.open * (0.55 + 0.45 * ease);
    mean.x = mean.x * less + b.outE * ease;
    mean.z = mean.z * less + b.outS * ease;
  }

  /** Looks at the land and the sky around, and works out what they do to the air here. */
  private bend(p: Geo, time: number, goal: Bent, eddies: Eddies, ahead = 0): void {
    const { scene, spot } = this;
    const w = this.winds();
    const across = EARTH_A * Math.cos(p.lat);
    const ground = (x: number, z: number) => scene.ground(p.lat - z / EARTH_A, p.lon + x / across);
    const here = ground(0, 0);
    const over = Math.max(0.5, p.height - here);
    goal.ground = here;
    eddies.settle(over);
    const water = scene.water(p.lat, p.lon);

    // Over hills: the air follows the slope, less and less with height.
    const wind = this.swirl;
    windAt(w, over + 40, wind);
    const speed = Math.hypot(wind.x, wind.z);
    let [up, lee] = [0, 0];
    if (over < 2500) {
      for (const [far, part] of [
        [140, 0.5],
        [420, 0.5],
      ] as const) {
        const e = (ground(far, 0) - ground(-far, 0)) / (2 * far);
        const s = (ground(0, far) - ground(0, -far)) / (2 * far);
        up += part * (wind.x * e + wind.z * s) * Math.exp(-over / (far * 2.2));
      }
      if (speed > 1) {
        for (const far of [250, 600, 1200, 2400]) {
          const high = ground((-wind.x / speed) * far, (-wind.z / speed) * far);
          // Behind a crest, below it and a little above.
          const behind = (high - p.height) / far + 0.06;
          lee = Math.max(lee, smooth(0, 0.2, behind) * smooth(25, 90, high - here));
        }
      }
    }
    goal.open = 1 - 0.45 * lee;

    // Thermals: under the clouds that are seen, or on their own where there are none.
    const sun = share(1.7 * scene.sun());
    const base = Math.max(250, w.baseM - here);
    const deep = over / base;
    // Clouds that will stand here in some seconds are still upwind.
    const back = { x: 0, z: 0 };
    if (ahead) windAt(w, w.baseM + 300, back);
    const above = (x: number, z: number) => {
      spot.height = p.height;
      spot.lat = p.lat - (z - back.z * ahead) / EARTH_A;
      spot.lon = p.lon + (x - back.x * ahead) / across;
      return scene.over(spot);
    };
    const sky = w.cover > 0.02 ? above(0, 0) : null;
    // Under a closed sky no place is warmer than another, but thunderclouds draw air all the same.
    const apart = Math.max(smooth(1, 0.85, w.cover), Math.min(1, 2 * w.storm));
    const heap = sky ? Math.min(1, sky.heap) * apart : 0;
    const warm = (w.thermals * (water ? 0.2 : 1) + 1.8 * w.storm) * LIFT;
    const { lat, lon } = p;
    const drift = this.gone;
    const [east, south] = [lon * this.across - drift.x, -lat * EARTH_A - drift.z];
    const own = blue(east - back.x * ahead, south - back.z * ahead, time + ahead) * sun;
    const free = own * share(1.35 * deep ** 0.4) * (1 - smooth(0.75, 1.05, deep));
    // Clouds that are there keep on drawing air even when the sun is low.
    const shape = Math.max(-0.28, Math.min(1, heap)) * (0.35 + 0.65 * sun);
    const top = 1 + (1.1 * w.tall * 2560 * Math.max(0.15, heap)) / base;
    const drawn = deep < 1 ? share(1.35 * deep ** 0.4) : 1 + 0.7 * w.tall * smooth(1, top, deep);
    const rising = shape * drawn * (1 - smooth(top * 0.8, top * 1.1, deep));
    up += warm * (w.cover > 0.02 && sky ? rising : free);

    // Rain takes the air down with it, and at the ground that has to run away to the sides.
    const falls = sky ? sky.rain * w.showers : 0;
    const beat = 2.2 + 7 * w.storm;
    up -= beat * falls * smooth(20, 500, over) * (1 - smooth(1, 1.4, deep));
    goal.outE = goal.outS = 0;
    if (w.showers > 0 && over < 900) {
      const rain = (x: number, z: number) => (above(x, z)?.rain ?? 0) * w.showers;
      const run = (2.5 + 9 * w.storm) * Math.exp(-over / 350);
      goal.outE = run * (rain(-450, 0) - rain(450, 0));
      goal.outS = run * (rain(0, -450) - rain(0, 450));
    }
    goal.up =
      Math.max(-14, Math.min(14, up)) * (1 - Math.exp(-over / 45)) * (0.4 + 0.6 * this.ease);

    // Gusts: from rough ground, behind crests, from warm air and inside clouds.
    const near = Math.hypot(w.windE, w.windS);
    const fromGround = (w.gust / 3 + 0.045 * near) * (water ? 0.65 : 1) * Math.exp(-over / 1100);
    const behind = 0.2 * speed * lee;
    const bubbles = 0.34 * warm * sun * share(2 * deep ** 0.4) * (1 - smooth(0.9, 1.3, deep));
    const within = deep > 0.97 && deep < (w.cover > 0.95 ? Math.max(top, 1.5) : top);
    const denser = Math.max(smooth(-0.1, 0.35, heap), w.cover > 0.95 ? 0.6 : 0);
    const inside = sky && within ? denser : 0;
    const cloud = inside * (0.35 + 1.5 * Math.max(0, w.tall - 0.25) + 3.4 * w.storm);
    const front = 1.3 * w.storm + 1.1 * falls;
    goal.rough = Math.hypot(fromGround, behind, bubbles, cloud, front, 0.03 * speed);
  }
}

/** Wind as people say it: where it comes from, degrees, and how fast it is, m/s. */
export function windFrom(x: number, z: number): { from: number; speed: number } {
  const from = Math.atan2(-x, z) / DEG;
  return { from: (from + 360) % 360, speed: Math.hypot(x, z) };
}
