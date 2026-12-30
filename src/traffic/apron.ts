import {
  type Edge,
  LANE,
  LEAD,
  type Point,
  RUNWAY,
  type Stand,
  TAXIWAY,
  type Ways,
} from './ways.ts';

/** What lies on the pavement: paint in four colors, oil and rubber. */
export const BLACK = 0;
export const YELLOW = 1;
export const RED = 2;
export const WHITE = 3;
export const OIL = 4;
export const RUBBER = 5;
/** Numbers for each stroke: both ends, half width, what it is, length of a dash and of a gap (-1: round ends). */
export const STROKE = 8;

/** Everything that is painted or spilled on the ground of one airport, in the space of the airport. */
export interface Apron {
  ident: string;
  strokes: Float32Array;
}

/** Letters and digits as strokes in a box of 4 x 6, four digits each: from x, y to x, y. */
const SIGNS: Readonly<Record<string, string>> = {
  ...{ '0': '0006 0646 4640 4000', '1': '2620 1030 1526', '2': '0545 4543 4303 0300 0040' },
  ...{ '3': '0646 4640 4000 1343', '4': '3602 0242 3630', '5': '4606 0603 0343 4340 4000' },
  ...{ '6': '4606 0600 0040 4043 4303', '7': '0646 4610', '8': '0006 0646 4640 4000 0343' },
  ...{ '9': '4303 0306 0646 4640 4000', '-': '0333', A: '0026 2640 1232' },
  ...{
    B: '0006 0636 3643 0343 4340 4000',
    C: '4606 0600 0040',
    D: '0006 0636 3644 4442 4230 3000',
  },
  ...{ E: '4606 0600 0040 0333', F: '4606 0600 0333', G: '4606 0600 0040 4043 4323' },
  ...{ H: '0006 4046 0343', J: '4640 4000 0002', K: '0006 0246 1440', L: '0600 0040' },
  ...{ M: '0006 0623 2346 4640', N: '0006 0640 4046', P: '0006 0646 4643 4303' },
  ...{
    Q: '0006 0646 4640 4000 2240',
    R: '0006 0646 4643 4303 2340',
    S: '4606 0603 0343 4340 4000',
  },
  ...{ T: '0646 2620', U: '0600 0040 4046', V: '0620 2046', W: '0610 1023 2330 3046' },
  ...{ X: '0046 0640', Y: '0623 4623 2320', Z: '0646 4600 0040' },
};

/** Where the nose wheel of a type stops, m ahead of the middle of the stand, by size of the stand. */
const STOPS: Readonly<Record<number, readonly (readonly [string, number])[]>> = {
  3: [
    ['737', 14.6],
    ['320', 12.6],
    ['E75', 11.3],
  ],
  4: [
    ['777', 28.8],
    ['350', 26],
    ['787', 23.5],
  ],
};
/** Half the span and the way from the middle to the tail, m; engines and main wheels beside the middle. */
const LARGE: Readonly<
  Record<number, { half: number; tail: number; engine: number; track: number }>
> = {
  3: { half: 17.9, tail: 21.5, engine: 4.9, track: 2.9 },
  4: { half: 32, tail: 38, engine: 9.8, track: 5.3 },
};
/** Space between a wing tip and the red line, m. */
const SPARE = 3;

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Collects strokes. */
class Pen {
  readonly out: number[] = [];

  stroke(a: Point, b: Point, wide: number, ink: number, on = 0, off = 0): void {
    this.out.push(a[0], a[1], b[0], b[1], wide / 2, ink, on, off);
  }
  /** A line through many points, without gaps at its bends. */
  line(points: readonly Point[], wide: number, ink: number): void {
    for (let k = 1; k < points.length; k++) {
      if (distance(points[k - 1]!, points[k]!) > 0.02)
        this.stroke(points[k - 1]!, points[k]!, wide, ink, 0, -1);
    }
  }
  /** A spot with soft edges. */
  spot(p: Point, size: number, ink: number): void {
    this.stroke(p, [p[0] + 0.01, p[1]], size, ink, 0, -1);
  }
}

/** The same curve with many more points, so that it looks bent and not broken. */
export function rounded(points: readonly Point[]): Point[] {
  if (points.length < 3) return [...points];
  const out: Point[] = [points[0]!];
  for (let k = 0; k < points.length - 1; k++) {
    const [b, c] = [points[k]!, points[k + 1]!];
    const long = distance(b, c);
    const a = points[k - 1] ?? b;
    const d = points[k + 2] ?? c;
    const n = Math.min(12, Math.ceil(long / 2));
    // Slopes at both ends, from the neighbors; long straight parts next to short ones do not swing out.
    const slope = (p: Point, q: Point, r: Point): Point => {
      const [u, v] = [distance(p, q), distance(q, r)];
      if (u < 0.01 || v < 0.01) return [r[0] - p[0], r[1] - p[1]];
      const m = [0, 1].map(
        (i) => (((q[i]! - p[i]!) / u) * v + ((r[i]! - q[i]!) / v) * u) / (u + v),
      ) as [number, number];
      return [m[0] * long, m[1] * long];
    };
    const [s, t] = [slope(a, b, c), slope(b, c, d)];
    for (let i = 1; i <= n; i++) {
      const f = i / n;
      const [f2, f3] = [f * f, f * f * f];
      const at = (j: 0 | 1) =>
        (2 * f3 - 3 * f2 + 1) * b[j] +
        (f3 - 2 * f2 + f) * s[j] +
        (3 * f2 - 2 * f3) * c[j] +
        (f3 - f2) * t[j];
      out.push([at(0), at(1)]);
    }
  }
  return out;
}

/** Whether a place lies on a runway, where no taxi line is painted. */
function onRunway(ways: Ways, p: Point): boolean {
  for (let k = 0; k < ways.ends.length; k += 2) {
    const e = ways.ends[k]!;
    const [dx, dy] = [p[0] - e.from[0], p[1] - e.from[1]];
    const s = dx * e.way[0] + dy * e.way[1];
    const t = dy * e.way[0] - dx * e.way[1];
    if (s > 0 && s < e.length && Math.abs(t) < e.width / 2) return true;
  }
  return false;
}

/** A line cut at the edges of the runways. */
function besideRunways(ways: Ways, points: readonly Point[]): Point[][] {
  const out: Point[][] = [];
  let now: Point[] = [];
  const end = () => {
    if (now.length > 1) out.push(now);
    now = [];
  };
  points.forEach((p, k) => {
    const a = points[k - 1];
    if (a) {
      const n = Math.ceil(distance(a, p) / 1.5);
      const touches = [0.25, 0.5, 0.75, 1].some((f) =>
        onRunway(ways, [a[0] + (p[0] - a[0]) * f, a[1] + (p[1] - a[1]) * f]),
      );
      // Only close to a runway small pieces are needed.
      if (touches || onRunway(ways, a)) {
        for (let i = 1; i < n; i++) {
          const q: Point = [a[0] + ((p[0] - a[0]) * i) / n, a[1] + ((p[1] - a[1]) * i) / n];
          if (onRunway(ways, q)) end();
          else now.push(q);
        }
      }
    }
    if (onRunway(ways, p)) end();
    else now.push(p);
  });
  end();
  return out;
}

/** Letters on the ground, to be read by somebody who comes along `turn`. `at` is their middle. */
function write(pen: Pen, words: string, at: Point, turn: number, high: number, ink: number): void {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const unit = high / 6;
  const step = unit * 5.6;
  [...words.toUpperCase()].forEach((sign, k) => {
    const middle = (k - (words.length - 1) / 2) * step;
    for (const part of (SIGNS[sign] ?? '').split(' ').filter(Boolean)) {
      const [x0, y0, x1, y1] = [...part].map(Number) as [number, number, number, number];
      const place = (x: number, y: number): Point => {
        const right = middle + (x - 2) * unit;
        const up = (y - 3) * unit;
        return [at[0] + up * c + right * s, at[1] + up * s - right * c];
      };
      pen.stroke(place(x0, y0), place(x1, y1), high * 0.15, ink, 0, -1);
    }
  });
}

/** A stand for airliners: yellow way in, marks for the nose wheel, red line around, the name. */
function large(pen: Pen, stand: Stand, spare: number): void {
  const { x, y, turn, name, place } = stand;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const at = (ahead: number, left: number): Point => [
    x + ahead * c - left * s,
    y + ahead * s + left * c,
  ];
  const size = LARGE[place]!;
  const stops = STOPS[place]!;
  const [first, last] = [stops[0]![1], stops.at(-1)![1]];
  const half = Math.min(size.half + SPARE, spare);
  const back = -size.tail;

  // Paint that keeps vehicles away.
  const nose = first + 5;
  const ring: Point[] = [
    at(nose, 4),
    at(first - 9, Math.min(half, 11)),
    at(first - 12, half),
    at(-6, half),
    at(back - 3, 8),
    at(back - 3, -8),
    at(-6, -half),
    at(first - 12, -half),
    at(first - 9, -Math.min(half, 11)),
    at(nose, -4),
    at(nose, 4),
  ];
  pen.line(ring, 0.3, RED);

  const line: Point[] = [at(first + 1.2, 0), at(back - 4, 0)];
  pen.line(line, 0.62, BLACK);
  pen.line(line, 0.3, YELLOW);
  for (const [type, ahead] of stops) {
    pen.stroke(at(ahead, 1.7), at(ahead, -1.7), 0.5, BLACK);
    pen.stroke(at(ahead, 1.6), at(ahead, -1.6), 0.26, YELLOW);
    write(pen, type, at(ahead, -2.9), turn, 0.75, YELLOW);
  }
  if (name && name.length < 5) {
    const middle = back - 9;
    pen.stroke(at(middle, 2.2 * name.length), at(middle, -2.2 * name.length), 5, BLACK);
    write(pen, name, at(middle, 0), turn, 3.4, YELLOW);
    write(pen, name, at(first + 3.2, 0), turn, 1.3, YELLOW);
  }

  // Where vehicles wait, beside the way in.
  const box = half + 1.2;
  if (spare > size.half + 7) {
    pen.stroke(at(first - 14, box), at(-4, box), 0.12, WHITE, 1, 1);
    pen.stroke(at(first - 14, -box), at(-4, -box), 0.12, WHITE, 1, 1);
  }

  // Oil drips below engines, nose and main wheels; wheels leave rubber on the way in.
  pen.spot(at((first + last) / 2, 0.3), 2.2, OIL);
  for (const side of [1, -1]) {
    pen.spot(at(3.5, side * size.engine), 3.6, OIL);
    pen.spot(at(-1.2, side * size.track), 2.6, OIL);
    pen.line([at(0, side * size.track), at(back - 14, side * size.track)], 1.5, RUBBER);
  }
  pen.line([at(first, 0), at(back - 14, 0)], 0.9, RUBBER);
}

/** A tie-down for small aircraft: a line for the nose wheel and one below the wings. */
function little(pen: Pen, { x, y, turn, place }: Stand): void {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const k = place ? 1.45 : 1;
  const at = (ahead: number, left: number): Point => [
    x + ahead * k * c - left * k * s,
    y + ahead * k * s + left * k * c,
  ];
  pen.stroke(at(2.2, 0), at(-4.6, 0), 0.12, YELLOW);
  pen.stroke(at(0.35, 3.1), at(0.35, -3.1), 0.12, YELLOW);
  for (const [a, l] of [
    [0.35, 2.7],
    [0.35, -2.7],
    [-4.4, 0],
  ] as const)
    pen.spot(at(a, l), 0.24, BLACK);
  pen.spot(at(1.9, 0.1), 0.9, OIL);
}

/** Everything painted on the ground of an airport. */
export function apronOf(ways: Ways): Apron {
  const pen = new Pen();
  const big = ways.stands.some((s) => s.place > 2);
  const wide = big ? 0.3 : 0.15;
  const taxi = (e: Edge) => {
    for (const part of besideRunways(ways, rounded(e.points))) {
      // Every nose wheel follows the line, and leaves something behind.
      if (e.kind === TAXIWAY) pen.line(part, big ? 1.6 : 0.8, RUBBER);
      if (big) pen.line(part, wide * 2, BLACK);
      pen.line(part, wide, YELLOW);
    }
  };
  // Aircraft that only wait in a lane, or behind a gate, have no painted stand.
  const lanes = ways.edges.filter((e) => e.kind === LANE || e.kind === TAXIWAY);
  const jets = ways.stands.filter((s) => {
    if (s.place < 3) return false;
    if (s.name) return true;
    const at: Point = [s.x, s.y];
    const near = LARGE[s.place]!.half * 0.7;
    return (
      !ways.stands.some((o) => o.name && distance(at, [o.x, o.y]) < 48) &&
      !lanes.some((e) => e.points.some((p) => distance(at, p) < near))
    );
  });
  for (const e of ways.edges) {
    if (e.kind === RUNWAY) continue;
    // Small aircraft roll to their place without a line.
    if (e.kind === LEAD && !jets.some((s) => s.node === e.a || s.node === e.b)) continue;
    if (e.kind === LEAD || e.kind === LANE || e.kind === TAXIWAY) taxi(e);
  }
  for (const stand of ways.stands) {
    if (stand.place < 3) {
      little(pen, stand);
      continue;
    }
    if (!jets.includes(stand)) {
      pen.spot([stand.x, stand.y], 4, OIL);
      continue;
    }
    // Red lines of neighbors may touch, but not cross.
    let spare = 99;
    for (const other of jets) {
      if (other === stand) continue;
      const beside = Math.abs(
        (other.y - stand.y) * Math.cos(stand.turn) - (other.x - stand.x) * Math.sin(stand.turn),
      );
      const ahead = Math.abs(
        (other.x - stand.x) * Math.cos(stand.turn) + (other.y - stand.y) * Math.sin(stand.turn),
      );
      if (ahead < 45) spare = Math.min(spare, beside / 2 - 0.4);
    }
    large(pen, stand, Math.max(spare, 12));
  }
  return { ident: ways.ident, strokes: new Float32Array(pen.out) };
}
