/** A place on the ground with a direction, rad, from the x axis to the left. */
export interface Spot {
  x: number;
  y: number;
  turn: number;
}

/** One part of a way: straight on, or along a circle to the left (1) or right (-1). */
export interface Piece {
  bend: -1 | 0 | 1;
  long: number;
  /** In reverse: the vehicle looks the other way. */
  back?: boolean;
}

const TAU = Math.PI * 2;
const full = (a: number) => ((a % TAU) + TAU) % TAU;

/** Where one is after a part of a way of `long` m. */
function after(s: Spot, p: Piece, long: number, radius: number): Spot {
  const way = p.back ? -long : long;
  if (!p.bend)
    return { x: s.x + Math.cos(s.turn) * way, y: s.y + Math.sin(s.turn) * way, turn: s.turn };
  const turn = s.turn + (p.bend * way) / radius;
  const r = radius * p.bend;
  return {
    x: s.x + r * (Math.sin(turn) - Math.sin(s.turn)),
    y: s.y - r * (Math.cos(turn) - Math.cos(s.turn)),
    turn,
  };
}

/** Mean speed while driving, m/s, and what each stop costs, s. */
const SPEED = 3.4;
const STOP = 2.4;

/** A way that somebody drives: it begins and ends at rest and also stops before going the other way. */
export class Drive {
  readonly long: number;
  /** How long it takes, s. */
  readonly seconds: number;
  readonly end: Spot;
  private readonly rows: { from: number; at: Spot; piece: Piece }[] = [];
  /** Parts without a stop: way and time at both ends. */
  private readonly runs: { from: number; to: number; begin: number; end: number; back: boolean }[] =
    [];

  constructor(
    readonly start: Spot,
    pieces: readonly Piece[],
    readonly radius: number,
  ) {
    let at = start;
    let from = 0;
    let time = 0;
    for (const piece of pieces) {
      if (piece.long < 1e-6) continue;
      this.rows.push({ from, at, piece });
      at = after(at, piece, piece.long, radius);
      const back = !!piece.back;
      const run = this.runs.at(-1);
      const to = from + piece.long;
      if (run?.back === back) run.to = to;
      else this.runs.push({ from, to, begin: 0, end: 0, back });
      from = to;
    }
    for (const r of this.runs) {
      r.begin = time;
      time += STOP + (r.to - r.from) / SPEED;
      r.end = time;
    }
    this.long = from;
    this.seconds = time;
    this.end = at;
  }

  /** The place after so many meters; before the beginning and behind the end it goes straight on. */
  at(way: number): Spot {
    if (!this.rows.length || way <= 0)
      return after(this.start, { bend: 0, long: 0, back: !!this.rows[0]?.piece.back }, way, 1);
    let k = this.rows.length - 1;
    while (k > 0 && this.rows[k]!.from > way) k--;
    const { from, at, piece } = this.rows[k]!;
    if (way <= from + piece.long) return after(at, piece, way - from, this.radius);
    return after(this.end, { bend: 0, long: 0, back: !!piece.back }, way - this.long, 1);
  }

  /** How it bends there: 1 to the left as sharply as it can, -1 to the right. */
  bend(way: number): number {
    const row = this.rows.findLast((r) => r.from <= way);
    return row && way < row.from + row.piece.long ? row.piece.bend : 0;
  }

  /** Meters driven after so many seconds, and how far the wheels have rolled ahead. */
  after(seconds: number): { way: number; rolled: number } {
    let rolled = 0;
    for (const r of this.runs) {
      const t = Math.min(1, Math.max(0, (seconds - r.begin) / (r.end - r.begin)));
      // Gently on and off, with an even speed between.
      const share = t < 0.2 ? (t * t) / 0.32 : t > 0.8 ? 1 - (1 - t) ** 2 / 0.32 : (t - 0.1) / 0.8;
      const way = (r.to - r.from) * share;
      rolled += r.back ? -way : way;
      if (t < 1) return { way: r.from + way, rolled };
    }
    return { way: this.long, rolled };
  }
}

/** All ways forward from one place to another with turns of one radius, the shortest first. */
export function waysTo(a: Spot, b: Spot, radius: number): Piece[][] {
  const [dx, dy] = [(b.x - a.x) / radius, (b.y - a.y) / radius];
  const d = Math.hypot(dx, dy);
  const way = Math.atan2(dy, dx);
  const [u, v] = [full(a.turn - way), full(b.turn - way)];
  const [su, cu, sv, cv] = [Math.sin(u), Math.cos(u), Math.sin(v), Math.cos(v)];
  const c = Math.cos(u - v);
  const out: { bends: [1 | -1, 0 | 1 | -1, 1 | -1]; t: number; p: number; q: number }[] = [];
  const lsl = 2 + d * d - 2 * c + 2 * d * (su - sv);
  if (lsl >= 0) {
    const g = Math.atan2(cv - cu, d + su - sv);
    out.push({ bends: [1, 0, 1], t: full(g - u), p: Math.sqrt(lsl), q: full(v - g) });
  }
  const rsr = 2 + d * d - 2 * c + 2 * d * (sv - su);
  if (rsr >= 0) {
    const g = Math.atan2(cu - cv, d - su + sv);
    out.push({ bends: [-1, 0, -1], t: full(u - g), p: Math.sqrt(rsr), q: full(g - v) });
  }
  const lsr = -2 + d * d + 2 * c + 2 * d * (su + sv);
  if (lsr >= 0) {
    const p = Math.sqrt(lsr);
    const g = Math.atan2(-cu - cv, d + su + sv) - Math.atan2(-2, p);
    out.push({ bends: [1, 0, -1], t: full(g - u), p, q: full(g - v) });
  }
  const rsl = -2 + d * d + 2 * c - 2 * d * (su + sv);
  if (rsl >= 0) {
    const p = Math.sqrt(rsl);
    const g = Math.atan2(cu + cv, d - su - sv) - Math.atan2(2, p);
    out.push({ bends: [-1, 0, 1], t: full(u - g), p, q: full(v - g) });
  }
  const rlr = (6 - d * d + 2 * c + 2 * d * (su - sv)) / 8;
  if (Math.abs(rlr) <= 1) {
    const p = full(TAU - Math.acos(rlr));
    const t = full(u - Math.atan2(cu - cv, d - su + sv) + p / 2);
    out.push({ bends: [-1, 1, -1], t, p, q: full(u - v - t + p) });
  }
  const lrl = (6 - d * d + 2 * c + 2 * d * (sv - su)) / 8;
  if (Math.abs(lrl) <= 1) {
    const p = full(TAU - Math.acos(lrl));
    const t = full(-u - Math.atan2(cu - cv, d + su - sv) + p / 2);
    out.push({ bends: [1, -1, 1], t, p, q: full(v - u - t + p) });
  }
  return out
    .sort((x, y) => x.t + x.p + x.q - y.t - y.p - y.q)
    .map(({ bends, t, p, q }) =>
      [t, p, q].map((long, k) => ({ bend: bends[k]!, long: long * radius })),
    );
}
