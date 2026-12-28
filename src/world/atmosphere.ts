/**
 * The air as one set of numbers. The processor works out two small tables from it: how much light passes
 * through the air, and how much of it comes back after many turns. The sky on the graphics chip and the
 * light on the ground both read these tables, so they always belong together.
 */

export type Rgb = [number, number, number];

/** Share of light that one meter of air at sea level turns aside, by color. */
export const RAYLEIGH: Readonly<Rgb> = [5.802e-6, 13.558e-6, 33.1e-6];
/** Share that ozone swallows where it is densest. It makes the sky blue after sunset. */
export const OZONE: Readonly<Rgb> = [0.65e-6, 1.881e-6, 0.085e-6];
export const RAYLEIGH_TALL = 8000;
export const MIST_TALL = 1400;
/** Of the light that mist takes away, this part is only turned aside. */
export const MIST_WHITE = 0.9;
export const GROUND = 6360e3;
/** High enough for the last light of dusk, which comes from more than 80 km up. */
export const TOP = 6460e3;
/** Half the width of the sun on the sky, rad. */
const SUN_HALF = 0.00465;
/** Light that the land sends back. */
const LAND = 0.12;

/** What mist takes from light in one meter at sea level, from how far one can see through it, km. */
export function mistFor(seeKm: number): number {
  return Math.max(0, 3.912 / (seeKm * 1000) - RAYLEIGH[1]);
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Share of the disk of the sun that stands above the ground, for a sine of its height. */
export function aboveGround(r: number, mu: number): number {
  const edge = -Math.sqrt(Math.max(0, 1 - (GROUND / r) ** 2));
  const t = clamp((mu - edge + SUN_HALF) / (2 * SUN_HALF), 0, 1);
  return t * t * (3 - 2 * t);
}

const exitTop = (r: number, mu: number) =>
  -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + TOP * TOP));

/** What is met on a way through the air: plain air, mist and ozone, each as meters of full density. */
function density(h: number): Rgb {
  return [
    Math.exp(-h / RAYLEIGH_TALL),
    Math.exp(-h / MIST_TALL),
    Math.max(0, 1 - Math.abs(h - 25000) / 15000),
  ];
}

export const PASS_WIDE = 128;
export const PASS_TALL = 32;
export const TURNS_WIDE = 48;
export const TURNS_TALL = 12;

export class Atmosphere {
  /** Four numbers for each cell; rows from the ground up. */
  readonly pass = new Float32Array(PASS_WIDE * PASS_TALL * 4);
  readonly turns = new Float32Array(TURNS_WIDE * TURNS_TALL * 4);

  /** What mist takes from light in one meter at sea level. */
  readonly mist: number;

  constructor(mist: number) {
    this.mist = mist;
    this.fillPass();
    this.fillTurns();
  }

  /** Light left after the way from a place to the edge of the air, without the shadow of the earth. */
  through(r: number, mu: number): Rgb {
    const h = Math.sqrt(TOP * TOP - GROUND * GROUND);
    const rho = Math.sqrt(Math.max(0, r * r - GROUND * GROUND));
    const least = TOP - r;
    const x = clamp((exitTop(r, mu) - least) / Math.max(1, rho + h - least), 0, 1);
    return read(this.pass, PASS_WIDE, PASS_TALL, x, rho / h);
  }

  /** The same, and nothing where the ground stands before the sun. */
  sunlight(height: number, mu: number): Rgb {
    const r = GROUND + Math.max(0, height);
    const lit = aboveGround(r, mu);
    return lit > 0 ? (this.through(r, mu).map((v) => v * lit) as Rgb) : [0, 0, 0];
  }

  private fillPass(): void {
    const h = Math.sqrt(TOP * TOP - GROUND * GROUND);
    for (let j = 0; j < PASS_TALL; j++) {
      const rho = (j / (PASS_TALL - 1)) * h;
      const r = Math.min(TOP - 1, Math.sqrt(rho * rho + GROUND * GROUND));
      for (let i = 0; i < PASS_WIDE; i++) {
        const least = TOP - r;
        const way = least + (i / (PASS_WIDE - 1)) * (rho + h - least);
        const mu = way > 0 ? clamp((h * h - rho * rho - way * way) / (2 * r * way), -1, 1) : 1;
        const met: Rgb = [0, 0, 0];
        const n = 40;
        let last = 0;
        for (let k = 1; k <= n; k++) {
          const t = way * (k / n) ** 1.5;
          const at = (last + t) / 2;
          const d = density(Math.max(0, Math.sqrt(r * r + at * at + 2 * r * mu * at) - GROUND));
          for (let c = 0; c < 3; c++) met[c]! += d[c]! * (t - last);
          last = t;
        }
        const cell = (j * PASS_WIDE + i) * 4;
        for (let c = 0; c < 3; c++) {
          const sum = RAYLEIGH[c]! * met[0] + this.mist * met[1] + OZONE[c]! * met[2];
          this.pass[cell + c] = Math.exp(-sum);
        }
        this.pass[cell + 3] = 1;
      }
    }
  }

  /**
   * Light that was turned more than once. It comes from everywhere about equally, so one number for each
   * height and each place of the sun is enough; all further turns follow as a series.
   */
  private fillTurns(): void {
    const rays: [number, number][] = [];
    for (let k = 0; k < 24; k++) rays.push([1 - (2 * k + 1) / 24, k * 2.399963]);
    for (let j = 0; j < TURNS_TALL; j++) {
      const r = GROUND + 50 + (j / (TURNS_TALL - 1)) ** 2 * (TOP - GROUND - 100);
      for (let i = 0; i < TURNS_WIDE; i++) {
        const muSun = turnsSun(i / (TURNS_WIDE - 1));
        const flat = Math.sqrt(1 - muSun * muSun);
        const once: Rgb = [0, 0, 0];
        const again: Rgb = [0, 0, 0];
        for (const [mu, a] of rays) {
          const side = Math.sqrt(1 - mu * mu) * Math.cos(a);
          const ray = this.along(r, mu, muSun, side * flat + mu * muSun);
          for (let c = 0; c < 3; c++) {
            once[c]! += ray.light[c]! / rays.length;
            again[c]! += ray.turned[c]! / rays.length;
          }
        }
        const cell = (j * TURNS_WIDE + i) * 4;
        for (let c = 0; c < 3; c++) this.turns[cell + c] = once[c]! / (1 - again[c]!);
        this.turns[cell + 3] = 1;
      }
    }
  }

  /** Light toward a place from one direction after one turn, and the share of light turned on that way. */
  private along(r: number, mu: number, muSun: number, nu: number): { light: Rgb; turned: Rgb } {
    const down = r * r * (mu * mu - 1) + GROUND * GROUND;
    const hits = mu < 0 && down > 0;
    const way = hits ? -r * mu - Math.sqrt(down) : exitTop(r, mu);
    const left: Rgb = [1, 1, 1];
    const light: Rgb = [0, 0, 0];
    const turned: Rgb = [0, 0, 0];
    const n = 16;
    let last = 0;
    for (let k = 1; k <= n; k++) {
      const t = way * (k / n) ** 2;
      const dt = t - last;
      const at = last + dt / 2;
      last = t;
      const q = Math.sqrt(r * r + at * at + 2 * r * mu * at);
      const d = density(Math.max(0, q - GROUND));
      const sun = this.sunlight(q - GROUND, clamp((r * muSun + at * nu) / q, -1, 1));
      for (let c = 0; c < 3; c++) {
        const spread = RAYLEIGH[c]! * d[0] + this.mist * MIST_WHITE * d[1];
        const lost = RAYLEIGH[c]! * d[0] + this.mist * d[1] + OZONE[c]! * d[2];
        const step = Math.exp(-lost * dt);
        const part = (left[c]! * (1 - step) * spread) / Math.max(lost, 1e-12);
        light[c]! += (part * sun[c]!) / (4 * Math.PI);
        turned[c]! += part;
        left[c]! *= step;
      }
    }
    if (hits) {
      const mean = clamp((r * muSun + way * nu) / GROUND, -1, 1);
      const sun = this.sunlight(0, mean);
      for (let c = 0; c < 3; c++) {
        light[c]! += (left[c]! * sun[c]! * Math.max(0, mean) * LAND) / Math.PI;
      }
    }
    return { light, turned };
  }

  /** Color of the sky in one direction for a sun of strength one. `nu`: cosine of the angle to the sun. */
  sky(height: number, mu: number, muSun: number, nu: number): Rgb {
    const r = GROUND + Math.max(height, 50);
    const down = r * r * (mu * mu - 1) + GROUND * GROUND;
    const way = mu < 0 && down > 0 ? -r * mu - Math.sqrt(down) : exitTop(r, mu);
    const phaseR = 0.0596831 * (1 + nu * nu);
    const phaseM = mistPhase(nu);
    const left: Rgb = [1, 1, 1];
    const out: Rgb = [0, 0, 0];
    const n = 20;
    let last = 0;
    for (let k = 1; k <= n; k++) {
      const t = way * (k / n) ** 2;
      const dt = t - last;
      const at = last + dt / 2;
      last = t;
      const q = Math.sqrt(r * r + at * at + 2 * r * mu * at);
      const d = density(Math.max(0, q - GROUND));
      const m = clamp((r * muSun + at * nu) / q, -1, 1);
      const sun = this.sunlight(q - GROUND, m);
      const many = this.many(q, m);
      for (let c = 0; c < 3; c++) {
        const air = RAYLEIGH[c]! * d[0];
        const mist = this.mist * MIST_WHITE * d[1];
        const lost = air + this.mist * d[1] + OZONE[c]! * d[2];
        const step = Math.exp(-lost * dt);
        const got = sun[c]! * (air * phaseR + mist * phaseM) + many[c]! * (air + mist);
        out[c]! += (left[c]! * got * (1 - step)) / Math.max(lost, 1e-12);
        left[c]! *= step;
      }
    }
    return out;
  }

  private many(r: number, mu: number): Rgb {
    const y = Math.sqrt(clamp((r - GROUND) / (TOP - GROUND), 0, 1));
    return read(this.turns, TURNS_WIDE, TURNS_TALL, turnsX(mu), y);
  }

  /** Light of the whole sky on level ground, for a sun of strength one. */
  skyLight(height: number, muSun: number): Rgb {
    const sum: Rgb = [0, 0, 0];
    const flat = Math.sqrt(Math.max(0, 1 - muSun * muSun));
    const [rows, turn] = [5, 6];
    for (let j = 0; j < rows; j++) {
      // Rings that all count the same for level ground.
      const mu = Math.sqrt((j + 0.5) / rows);
      const side = Math.sqrt(1 - mu * mu);
      for (let i = 0; i < turn; i++) {
        // Both halves of the sky beside the sun are alike.
        const nu = side * flat * Math.cos(((i + 0.5) / turn) * Math.PI) + mu * muSun;
        const c = this.sky(height, mu, muSun, nu);
        for (let k = 0; k < 3; k++) sum[k]! += (c[k]! * Math.PI) / (rows * turn);
      }
    }
    return sum;
  }
}

/** More cells where the sun stands near the horizon. */
const turnsSun = (x: number) => {
  const s = x * 2 - 1;
  return clamp(Math.sign(s) * s * s, -1, 1);
};
const turnsX = (mu: number) => 0.5 + 0.5 * Math.sign(mu) * Math.sqrt(Math.abs(mu));

const G = 0.78;
export const mistPhase = (nu: number): number =>
  (0.0795775 * (1 - G * G)) / (1 + G * G - 2 * G * nu) ** 1.5;

function read(table: Float32Array, wide: number, tall: number, x: number, y: number): Rgb {
  const [fx, fy] = [clamp(x, 0, 1) * (wide - 1), clamp(y, 0, 1) * (tall - 1)];
  const [i, j] = [Math.min(wide - 2, Math.floor(fx)), Math.min(tall - 2, Math.floor(fy))];
  const [u, v] = [fx - i, fy - j];
  const at = (a: number, b: number, c: number) => table[(b * wide + a) * 4 + c]!;
  return [0, 1, 2].map(
    (c) =>
      (at(i, j, c) * (1 - u) + at(i + 1, j, c) * u) * (1 - v) +
      (at(i, j + 1, c) * (1 - u) + at(i + 1, j + 1, c) * u) * v,
  ) as Rgb;
}
