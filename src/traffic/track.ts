import type { Point } from './ways.ts';

/** A smooth line through points, measured along itself, m. */
export class Track {
  readonly length: number;
  private readonly xs: number[] = [];
  private readonly ys: number[] = [];
  /** Way to each point. */
  private readonly ways: number[] = [];
  /** How sharply it bends at each point, 1/m, to the left positive. */
  private readonly bends: number[] = [];

  /** Corners are rounded with this radius as far as there is room. */
  constructor(points: readonly Point[], radius: number) {
    const p: Point[] = [];
    for (const q of points) {
      const l = p.at(-1);
      if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.05) p.push(q);
    }
    const put = (x: number, y: number, bend: number) => {
      const n = this.xs.length;
      const d = n ? Math.hypot(x - this.xs[n - 1]!, y - this.ys[n - 1]!) : 0;
      if (n && d < 1e-3) return;
      this.xs.push(x);
      this.ys.push(y);
      this.ways.push(n ? this.ways[n - 1]! + d : 0);
      this.bends.push(bend);
    };
    if (p.length) put(p[0]![0], p[0]![1], 0);
    for (let k = 1; k < p.length - 1; k++) {
      const [a, b, c] = [p[k - 1]!, p[k]!, p[k + 1]!];
      const [u, v] = [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1])];
      const [ux, uy] = [(b[0] - a[0]) / u, (b[1] - a[1]) / u];
      const [vx, vy] = [(c[0] - b[0]) / v, (c[1] - b[1]) / v];
      const turn = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      const half = Math.tan(Math.abs(turn) / 2);
      const cut = Math.min(radius * half, 0.49 * u, 0.49 * v);
      if (Math.abs(turn) < 0.01 || cut < 0.05) {
        put(b[0], b[1], 0);
        continue;
      }
      const r = cut / half;
      const bend = Math.sign(turn) / r;
      const n = Math.max(2, Math.ceil(Math.abs(turn) / 0.12));
      const side = Math.sign(turn);
      const [mx, my] = [b[0] - ux * cut - uy * r * side, b[1] - uy * cut + ux * r * side];
      const from = Math.atan2(b[1] - uy * cut - my, b[0] - ux * cut - mx);
      for (let i = 0; i <= n; i++) {
        const w = from + (turn * i) / n;
        put(mx + r * Math.cos(w), my + r * Math.sin(w), bend);
      }
    }
    if (p.length > 1) put(p.at(-1)![0], p.at(-1)![1], 0);
    this.length = this.ways.at(-1) ?? 0;
  }

  private find(s: number): number {
    let [lo, hi] = [0, this.ways.length - 2];
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.ways[m]! <= s) lo = m;
      else hi = m - 1;
    }
    return Math.max(0, lo);
  }

  /** The place at a way along the line; it goes on straight beyond both ends. */
  at(s: number): Point {
    const k = this.find(s);
    if (this.xs.length < 2) return [this.xs[0] ?? 0, this.ys[0] ?? 0];
    const f = (s - this.ways[k]!) / (this.ways[k + 1]! - this.ways[k]!);
    return [
      this.xs[k]! + (this.xs[k + 1]! - this.xs[k]!) * f,
      this.ys[k]! + (this.ys[k + 1]! - this.ys[k]!) * f,
    ];
  }

  /** Direction from the x axis to the left, rad, of a body that long whose middle is there. */
  turn(s: number, long = 0.5): number {
    const [a, b] = [this.at(s - long * 0.2), this.at(s + long)];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  }

  /** The sharpest bend between two ways, 1/m. */
  bend(from: number, to: number): number {
    let most = 0;
    for (let k = this.find(from); k < this.ways.length && this.ways[k]! <= to; k++) {
      if (this.ways[k]! >= from) most = Math.max(most, Math.abs(this.bends[k]!));
    }
    return most;
  }
  /** The bend at a way, with its side. */
  bendAt(s: number): number {
    const k = this.find(s);
    const [a, b] = [this.bends[k] ?? 0, this.bends[k + 1] ?? 0];
    return a && b ? a : 0;
  }
}
