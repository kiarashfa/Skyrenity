import { DEG, EARTH_A, type Geo } from '../sim/math/geo.ts';

/** One moment of a recorded run. Angles in rad, flaps from 0 to 1, seconds since the run began. */
export interface GhostPoint {
  t: number;
  at: Geo;
  heading: number;
  pitch: number;
  bank: number;
  flaps: number;
}

/** What is kept of a moment, and how finely: 0.2 m along the ground, 0.1 m up, half a degree. */
const FINE = [0.2, 0.2, 0.1, 0.5 * DEG, 0.5 * DEG, 0.5 * DEG, 0.05] as const;
const CHANNELS = FINE.length;
const VERSION = 1;
/** Steps of time are counted in tenths of a second. */
const TENTH = 0.1;
/** Longest run that is read: an hour at half-second steps. */
const MOST = 7200;
/** Pauses between two kept moments, s, the longest first, and how far the way in between may be off. */
const STEPS = [4, 2, 1, 0.5] as const;
const NEAR = { meters: 0.8, angle: 3 * DEG };

const turn = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * A run somebody has flown, kept as places and not as what the hands did: another browser calculates a
 * little differently, and the same hands would end up somewhere else.
 */
export class Ghost {
  /** One list of whole numbers for each channel. */
  private constructor(
    private readonly step: number,
    private readonly begin: number,
    private readonly origin: Geo,
    private readonly rows: readonly Int32Array[],
  ) {}

  /** Seconds at which the run ends. */
  get end(): number {
    return this.begin + (this.rows[0]!.length - 1) * this.step;
  }

  /** Keeps a run as coarsely as it can be without being seen. Null when there is too little of it. */
  static of(points: readonly GhostPoint[]): Ghost | null {
    let last: Ghost | null = null;
    for (const step of STEPS) {
      const g = Ghost.every(points, step);
      if (g && g.follows(points)) return g;
      last = g ?? last;
    }
    return last;
  }

  private static every(points: readonly GhostPoint[], step: number): Ghost | null {
    const [first, final] = [points[0], points.at(-1)];
    if (!first || !final) return null;
    const begin = Math.round(first.t / TENTH) * TENTH;
    // The last moment is the one that counts; the step before it may be a little shorter.
    const count = Math.ceil((final.t - begin) / step) + 1;
    if (count < 3 || count > MOST) return null;
    const { lat, lon } = first.at;
    const origin = { lat: micro(lat) * 1e-6 * DEG, lon: micro(lon) * 1e-6 * DEG, height: 0 };
    const rows = FINE.map(() => new Int32Array(count));
    let [k, heading] = [0, first.heading];
    for (let n = 0; n < count; n++) {
      const t = begin + n * step;
      while (k < points.length - 1 && points[k]!.t < t - 1e-6) k++;
      const p = mixed(points[Math.max(0, k - 1)]!, points[k]!, t);
      // Around the compass without a jump from 360 to 0.
      heading += turn(p.heading - heading);
      const east = (p.at.lon - origin.lon) * EARTH_A * Math.cos(origin.lat);
      const north = (p.at.lat - origin.lat) * EARTH_A;
      [north, east, p.at.height, heading, p.pitch, p.bank, p.flaps].forEach((v, c) => {
        rows[c]![n] = Math.round(v / FINE[c]!);
      });
    }
    return new Ghost(step, begin, origin, rows);
  }

  private follows(points: readonly GhostPoint[]): boolean {
    return points.every((p) => {
      const g = this.at(Math.min(p.t, this.end));
      if (!g || p.t < this.begin) return true;
      const north = (g.at.lat - p.at.lat) * EARTH_A;
      const east = (g.at.lon - p.at.lon) * EARTH_A * Math.cos(p.at.lat);
      const off = Math.hypot(north, east, g.at.height - p.at.height);
      const angles = [turn(g.heading - p.heading), g.pitch - p.pitch, turn(g.bank - p.bank)];
      return off < NEAR.meters && angles.every((a) => Math.abs(a) < NEAR.angle);
    });
  }

  /** Where the ghost is after so many seconds, or null before its run. After the end it stays there. */
  at(t: number): GhostPoint | null {
    if (t < this.begin) return null;
    const last = this.rows[0]!.length - 1;
    const x = Math.min(last, (t - this.begin) / this.step);
    const k = Math.min(last - 1, Math.floor(x));
    const f = x - k;
    const v = this.rows.map((row, c) => {
      const [b, d] = [row[k]!, row[k + 1]!];
      // Beyond the ends the way goes on straight.
      const a = k ? row[k - 1]! : 2 * b - d;
      const e = k + 2 <= last ? row[k + 2]! : 2 * d - b;
      const smooth =
        b + 0.5 * f * (d - a + f * (2 * a - 5 * b + 4 * d - e + f * (3 * (b - d) + e - a)));
      return (c === CHANNELS - 1 ? b + (d - b) * f : smooth) * FINE[c]!;
    }) as [number, number, number, number, number, number, number];
    const [north, east, height, heading, pitch, bank, flaps] = v;
    const { lat, lon } = this.origin;
    const at = {
      lat: lat + north / EARTH_A,
      lon: lon + east / (EARTH_A * Math.cos(lat)),
      height,
    };
    return { t, at, heading, pitch, bank, flaps: Math.max(0, Math.min(1, flaps)) };
  }

  /** As few bytes as possible. A steady flight changes little, so only the changes of changes are written. */
  bytes(): Uint8Array {
    const out: number[] = [VERSION];
    const write = (v: number) => {
      // Small numbers of either sign take one byte.
      let z = v < 0 ? -2 * v - 1 : 2 * v;
      while (z > 127) {
        out.push((z % 128) + 128);
        z = Math.floor(z / 128);
      }
      out.push(z);
    };
    write(Math.round(this.step / TENTH));
    write(Math.round(this.begin / TENTH));
    write(micro(this.origin.lat));
    write(micro(this.origin.lon));
    write(this.rows[0]!.length);
    for (const row of this.rows) {
      let [before, change] = [0, 0];
      row.forEach((v, n) => {
        const now = v - before;
        write(n > 1 ? now - change : now);
        [before, change] = [v, now];
      });
    }
    return Uint8Array.from(out);
  }

  /** Reads what `bytes` has written; null when it is damaged or was made up. */
  static read(bytes: Uint8Array): Ghost | null {
    let k = 1;
    const read = (): number => {
      let [z, unit] = [0, 1];
      for (;;) {
        const b = bytes[k++];
        if (b === undefined || unit > 2 ** 42) throw new RangeError('It ends too early');
        z += (b % 128) * unit;
        if (b < 128) break;
        unit *= 128;
      }
      return z % 2 ? -(z + 1) / 2 : z / 2;
    };
    try {
      if (bytes[0] !== VERSION) return null;
      const step = read() * TENTH;
      const begin = read() * TENTH;
      const [lat, lon] = [read(), read()].map((v) => v * 1e-6 * DEG) as [number, number];
      const count = read();
      const sane =
        step > 0 && step <= 10 && begin >= 0 && begin < 86_400 && count > 2 && count <= MOST;
      if (!sane || Math.abs(lat) > 89 * DEG || Math.abs(lon) > 180 * DEG) return null;
      const rows = FINE.map(() => {
        const row = new Int32Array(count);
        let [before, change] = [0, 0];
        for (let n = 0; n < count; n++) {
          const now = n > 1 ? change + read() : read();
          const v = before + now;
          // Nobody flies that far in one go: the numbers mean nothing.
          if (Math.abs(v) > 1e7) throw new RangeError('It is too far away');
          row[n] = v;
          [before, change] = [v, now];
        }
        return row;
      });
      return k === bytes.length ? new Ghost(step, begin, { lat, lon, height: 0 }, rows) : null;
    } catch {
      return null;
    }
  }
}

const micro = (rad: number): number => Math.round((rad / DEG) * 1e6);

/** Between two moments that lie close together; past the later one it stays there. */
function mixed(a: GhostPoint, b: GhostPoint, t: number): GhostPoint {
  const f = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1;
  const mix = (x: number, y: number) => x + (y - x) * f;
  return {
    t,
    at: {
      lat: mix(a.at.lat, b.at.lat),
      lon: mix(a.at.lon, b.at.lon),
      height: mix(a.at.height, b.at.height),
    },
    heading: a.heading + turn(b.heading - a.heading) * f,
    pitch: mix(a.pitch, b.pitch),
    bank: a.bank + turn(b.bank - a.bank) * f,
    flaps: mix(a.flaps, b.flaps),
  };
}
