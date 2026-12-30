import type { Craft } from './craft.ts';

/** Values for each second of a plan: x, y, height over the ground of the airport, direction of the nose, nose up, bank. */
export const ROW = 6;
/** Seconds in one box around a part of a plan. */
const PART = 16;

export type Doing =
  | 'gate'
  | 'push'
  | 'taxi out'
  | 'hold'
  | 'takeoff'
  | 'climb'
  | 'approach'
  | 'landing'
  | 'taxi in'
  | 'pattern';

export interface Pose {
  x: number;
  y: number;
  /** Over the ground of the airport, m; 0 on its wheels. */
  up: number;
  /** Direction of the nose from the x axis to the left, rad. */
  turn: number;
  pitch: number;
  bank: number;
}

/** Where one aircraft is at every second from its first movement to its last. */
export class Plan {
  readonly rows: Float32Array;
  /** Smallest and largest x and y of each part. */
  private readonly boxes: Float32Array;
  readonly seconds: number;

  constructor(
    readonly craft: Craft,
    /** Time of the first row, s. */
    readonly start: number,
    rows: ArrayLike<number>,
    /** What it does from which second on. */
    readonly doing: readonly { from: number; what: Doing }[],
  ) {
    this.rows = Float32Array.from(rows);
    this.seconds = this.rows.length / ROW - 1;
    this.boxes = new Float32Array(4 * (Math.floor(this.seconds / PART) + 1));
    for (let k = 0; k < this.boxes.length / 4; k++) {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = k * PART; i <= Math.min(this.seconds, (k + 1) * PART); i++) {
        const [x, y] = [this.rows[i * ROW]!, this.rows[i * ROW + 1]!];
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      this.boxes.set([x0, y0, x1, y1], 4 * k);
    }
  }

  get end(): number {
    return this.start + this.seconds;
  }

  /** Whether it can be within `reach` of a place at that second. */
  near(time: number, x: number, y: number, reach: number): boolean {
    const i = time - this.start;
    if (i < 0 || i > this.seconds) return false;
    const k = 4 * Math.floor(i / PART);
    const b = this.boxes;
    return (
      x > b[k]! - reach && x < b[k + 2]! + reach && y > b[k + 1]! - reach && y < b[k + 3]! + reach
    );
  }

  /** The pose at a time, smooth between the seconds. Before and after the plan it stands still. */
  at(time: number): Pose {
    const t = Math.min(this.seconds, Math.max(0, time - this.start));
    const i = Math.min(Math.floor(t), Math.max(0, this.seconds - 1));
    const f = t - i;
    const r = this.rows;
    const own = (k: number, c: number) => r[k * ROW + c]!;
    // Beyond both ends it goes on as it was.
    const v = (k: number, c: number) =>
      k < 0
        ? 2 * own(0, c) - own(1, c)
        : k > this.seconds
          ? 2 * own(this.seconds, c) - own(this.seconds - 1, c)
          : own(k, c);
    // A curve through the seconds whose speed has no steps.
    const curve = (c: number) => {
      const [p, q] = [v(i, c), v(i + 1, c)];
      const [m, n] = [(q - v(i - 1, c)) / 2, (v(i + 2, c) - p) / 2];
      const [a, b] = [f * f * (3 - 2 * f), f * (1 - f) * (1 - f)];
      return p * (1 - a) + q * a + m * b - n * f * f * (1 - f);
    };
    const line = (c: number) => v(i, c) + (v(i + 1, c) - v(i, c)) * f;
    let d = (v(i + 1, 3) - v(i, 3)) % (2 * Math.PI);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    return {
      x: curve(0),
      y: curve(1),
      up: Math.max(0, curve(2)),
      turn: v(i, 3) + d * f,
      pitch: line(4),
      bank: line(5),
    };
  }

  whatAt(time: number): Doing {
    const t = time - this.start;
    let out = this.doing[0]!.what;
    for (const d of this.doing) if (d.from <= t) out = d.what;
    return out;
  }
}

/** Way between two lines from a to b and from c to d. */
function gap(
  ...[ax, ay, bx, by]: [number, number, number, number]
): (cx: number, cy: number, dx: number, dy: number) => number {
  const point = (px: number, py: number, x0: number, y0: number, x1: number, y1: number) => {
    const [ux, uy] = [x1 - x0, y1 - y0];
    const f = Math.min(1, Math.max(0, ((px - x0) * ux + (py - y0) * uy) / (ux * ux + uy * uy)));
    return Math.hypot(px - x0 - ux * f, py - y0 - uy * f);
  };
  return (cx, cy, dx, dy) => {
    const side = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) =>
      (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0);
    const cross =
      side(ax, ay, cx, cy, dx, dy) * side(bx, by, cx, cy, dx, dy) < 0 &&
      side(cx, cy, ax, ay, bx, by) * side(dx, dy, ax, ay, bx, by) < 0;
    if (cross) return 0;
    return Math.min(
      point(ax, ay, cx, cy, dx, dy),
      point(bx, by, cx, cy, dx, dy),
      point(cx, cy, ax, ay, bx, by),
      point(dx, dy, ax, ay, bx, by),
    );
  };
}

export interface Shape {
  craft: Craft;
  x: number;
  y: number;
  turn: number;
}

/** Half the widest measure of an aircraft around the middle of its wing. */
export const half = (c: Craft): number => Math.max(c.long - c.nose, c.nose, c.span / 2);

/** Hull and wing as lines: x, y, x, y. */
function lines({ craft: c, x, y, turn }: Shape): [number, number, number, number][] {
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const tail = c.long - c.nose;
  // The wing reaches back toward its tips.
  const [wx, wy, h] = [x - cos * c.span * 0.09, y - sin * c.span * 0.09, c.span / 2];
  return [
    [x + cos * c.nose, y + sin * c.nose, x - cos * tail, y - sin * tail],
    [wx - sin * h, wy + cos * h, wx + sin * h, wy - cos * h],
  ];
}

/** Half the width of the hull (0), and what the wing (1) reaches beside its line, m. */
const thick = (c: Craft, part: number): number =>
  c.place < 2 ? (part ? 0.1 : 0.4) : part ? 0.02 * c.span : 0.048 * c.long;

/** Way from a place to an aircraft, m. */
export const away = (g: Shape, x: number, y: number): number =>
  Math.min(...lines(g).map((l) => gap(...l)(x, y, x + 0.01, y)));

/** Free room between two aircraft on the ground, taken as a hull and a wing each, m. */
export function room(a: Shape, b: Shape): number {
  let least = Infinity;
  const others = lines(b);
  lines(a).forEach((p, i) => {
    const to = gap(...p);
    others.forEach((q, j) => {
      least = Math.min(least, to(...q) - thick(a.craft, i) - thick(b.craft, j));
    });
  });
  return least;
}
