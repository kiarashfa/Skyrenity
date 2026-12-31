import { DEG } from '../sim/math/geo.ts';

/** The ground of one airport for traffic, see scripts/pipeline/ways.py. */
export interface FieldFile {
  ident: string;
  at: number[];
  runways: (number | string)[][];
  nodes: number[][];
  edges: (number | string | number[])[][];
  strips: number[];
  holds: number[][];
  stands: (number | string)[][];
}

export type Point = readonly [x: number, y: number];

export const TAXIWAY = 0;
export const LANE = 1;
export const RUNWAY = 2;
export const LEAD = 3;

export interface Edge {
  a: number;
  b: number;
  kind: number;
  name: string;
  /** Runways whose protected strip it lies in, one bit each. */
  strip: number;
  points: Point[];
  length: number;
}

/** A runway in one direction. */
export interface End {
  name: string;
  /** Number of the runway in the file. */
  runway: number;
  /** Begin of the pavement, direction and length, m. */
  from: Point;
  way: Point;
  length: number;
  width: number;
  /** Landings begin this far behind the edge of the pavement, m. */
  displaced: number;
  /** Direction from the x axis to the left, rad; and from true north, degrees. */
  turn: number;
  course: number;
  /** Heights of its near and far end above the sea, m. */
  heights: [number, number];
}

export interface Stand {
  node: number;
  x: number;
  y: number;
  /** Direction of the nose from the x axis to the left, rad. */
  turn: number;
  /** Number in the list of places: small, twin, business, jet, heavy. */
  place: number;
  /** Number of its aircraft in the airport's file, -1 for none. */
  craft: number;
  name: string;
  /** Chooses the aircraft that stands there at first. */
  chance: number;
}

/** One edge in one direction. */
export interface Step {
  edge: number;
  back: boolean;
}

/** Sharpest turn from one way into the next. */
const SHARPEST = 118 * DEG;
/** Ways that count as longer than they are, by kind. */
const COST = [1, 1.15, 1, 1];
const TURN_COST = 45;
const CROSS_COST = 260;

const between = (a: number, b: number) => {
  const d = (b - a) % (2 * Math.PI);
  return Math.abs(d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d);
};

/** The smallest key first. */
class Heap {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(key: number, value: number): void {
    let i = this.keys.push(key) - 1;
    this.values.push(value);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (this.keys[up]! <= key) break;
      this.keys[i] = this.keys[up]!;
      this.values[i] = this.values[up]!;
      i = up;
    }
    this.keys[i] = key;
    this.values[i] = value;
  }
  pop(): [number, number] {
    const out: [number, number] = [this.keys[0]!, this.values[0]!];
    const key = this.keys.pop()!;
    const value = this.values.pop()!;
    const n = this.keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= n) break;
        if (k + 1 < n && this.keys[k + 1]! < this.keys[k]!) k++;
        if (this.keys[k]! >= key) break;
        this.keys[i] = this.keys[k]!;
        this.values[i] = this.values[k]!;
        i = k;
      }
      this.keys[i] = key;
      this.values[i] = value;
    }
    return out;
  }
}

/** Taxiways, runways and stands of an airport as a network. */
export class Ways {
  readonly ident: string;
  readonly at: { latDeg: number; lonDeg: number; headingDeg: number };
  readonly nodes: Point[];
  readonly edges: Edge[];
  readonly ends: End[];
  readonly stands: Stand[];
  /** Runways that an aircraft at this node has to wait for, one bit each. */
  readonly holds = new Map<number, number>();
  /** Edges at each node. */
  readonly links: Step[][];

  constructor(f: FieldFile) {
    this.ident = f.ident;
    const [latDeg, lonDeg, headingDeg] = f.at as [number, number, number];
    this.at = { latDeg, lonDeg, headingDeg };
    this.nodes = f.nodes.map(([x, y]) => [x! / 10, y! / 10]);
    this.edges = f.edges.map((e, k) => {
      const [a, b, kind, name, mid] = e as [number, number, number, string, number[]];
      const points: Point[] = [this.nodes[a]!];
      for (let i = 0; i < mid.length; i += 2) points.push([mid[i]! / 10, mid[i + 1]! / 10]);
      points.push(this.nodes[b]!);
      let length = 0;
      for (let i = 1; i < points.length; i++) {
        length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
      }
      return { a, b, kind, name, strip: f.strips[k]!, points, length };
    });
    this.links = this.nodes.map(() => []);
    this.edges.forEach((e, edge) => {
      this.links[e.a]!.push({ edge, back: false });
      this.links[e.b]!.push({ edge, back: true });
    });
    for (const [n, r] of f.holds) this.holds.set(n!, (this.holds.get(n!) ?? 0) | (1 << r!));
    this.ends = f.runways.flatMap((row, runway) => {
      const v = row as number[];
      const [a, b]: Point[] = [
        [v[0]! / 10, v[1]! / 10],
        [v[2]! / 10, v[3]! / 10],
      ];
      return [0, 1].map((k): End => {
        const [from, to] = k ? [b!, a!] : [a!, b!];
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        const turn = Math.atan2(to[1] - from[1], to[0] - from[0]);
        return {
          name: row[5 + k] as string,
          runway,
          from,
          way: [Math.cos(turn), Math.sin(turn)],
          length,
          width: v[4]! / 10,
          displaced: v[7 + k]! / 10,
          turn,
          course: (((headingDeg - turn / DEG) % 360) + 360) % 360,
          heights: [v[9 + k]! / 10, v[10 - k]! / 10],
        };
      });
    });
    this.stands = f.stands.map((s) => {
      const v = s as number[];
      const [node, x, y, turn, place, craft] = v as [
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      const [name, chance] = [s[6] as string, v[7]!];
      return { node, x: x / 10, y: y / 10, turn: turn * DEG, place, craft, name, chance };
    });
  }

  /** Pieces of all ways on which somebody may come by, without those to the stands. */
  lanes(): [[number, number], [number, number]][] {
    return this.edges
      .filter((e) => e.kind !== LEAD && e.kind !== RUNWAY)
      .flatMap(({ points }) =>
        points.slice(1).map((b, k): [[number, number], [number, number]] => {
          const a = points[k]!;
          return [
            [a[0], a[1]],
            [b[0], b[1]],
          ];
        }),
      );
  }

  /** Ways on which somebody rolls out of a stand with the nose first, because the lane lies ahead; by stand. */
  ahead(): Map<number, readonly Point[]> {
    const out = new Map<number, readonly Point[]>();
    this.stands.forEach((s, k) => {
      const lead = this.links[s.node]!.find((l) => this.edges[l.edge]!.kind === LEAD);
      if (!lead) return;
      const off = this.turnAt(lead, false) - s.turn;
      if (Math.cos(off) > Math.cos(0.8)) out.set(k, this.points(lead));
    });
    return out;
  }

  /** Where a step begins and ends, and its directions there. */
  from(s: Step): number {
    const e = this.edges[s.edge]!;
    return s.back ? e.b : e.a;
  }
  to(s: Step): number {
    const e = this.edges[s.edge]!;
    return s.back ? e.a : e.b;
  }
  points(s: Step): Point[] {
    const { points } = this.edges[s.edge]!;
    return s.back ? [...points].reverse() : points;
  }
  turnAt(s: Step, end: boolean): number {
    const { points } = this.edges[s.edge]!;
    const n = points.length;
    // The two points at that end, in the order in which they are passed.
    const last = end !== s.back;
    const [p, q] = last ? [points[n - 2]!, points[n - 1]!] : [points[0]!, points[1]!];
    return Math.atan2(q[1] - p[1], q[0] - p[0]) + (s.back ? Math.PI : 0);
  }

  /** Way along a runway to a node on it, or null beside it. */
  along(end: End, node: number): number | null {
    const [x, y] = this.nodes[node]!;
    const [dx, dy] = [x - end.from[0], y - end.from[1]];
    const s = dx * end.way[0] + dy * end.way[1];
    return Math.abs(dy * end.way[0] - dx * end.way[1]) < 4 && s > -6 && s < end.length + 6
      ? s
      : null;
  }

  /**
   * The best way from a node to one of several goals, each with a cost of its own. `dear` makes
   * edges more expensive, for example those with traffic the other way. Runways are crossed but never
   * followed, and lines to stands are only used at both ends.
   */
  route(
    start: number,
    goals: ReadonlyMap<number, number>,
    more: {
      /** Direction in which the aircraft arrives at the start, rad. */
      turn?: number;
      dear?: (s: Step) => number;
      /** Whether the last step may end like this. */
      ends?: (s: Step) => boolean;
    } = {},
  ): Step[] | null {
    const count = 2 * this.edges.length;
    const best = new Float64Array(count).fill(Infinity);
    const before = new Int32Array(count).fill(-1);
    const heap = new Heap();
    const step = (id: number): Step => ({ edge: id >> 1, back: (id & 1) === 1 });
    const go = (node: number, cost: number, turn: number | undefined, last: number) => {
      for (const s of this.links[node]!) {
        const e = this.edges[s.edge]!;
        if (e.kind === RUNWAY) continue;
        const to = this.to(s);
        if (e.kind === LEAD && last >= 0 && !goals.has(to)) continue;
        const bend = turn === undefined ? 0 : between(turn, this.turnAt(s, false));
        if (bend > SHARPEST) continue;
        const crossing = this.holds.has(node) && e.strip ? CROSS_COST : 0;
        const c =
          cost +
          e.length * COST[e.kind]! * (more.dear?.(s) ?? 1) +
          (bend > 0.7 ? TURN_COST * bend : 0) +
          crossing;
        const id = 2 * s.edge + (s.back ? 1 : 0);
        if (c < best[id]!) {
          best[id] = c;
          before[id] = last;
          heap.push(c, id);
        }
      }
    };
    go(start, 0, more.turn, -1);
    let found = -1;
    let least = Infinity;
    while (heap.size) {
      const [c, id] = heap.pop();
      if (c >= least) break;
      if (c > best[id]!) continue;
      const s = step(id);
      const to = this.to(s);
      const extra = goals.get(to);
      if (extra !== undefined && c + extra < least && (more.ends?.(s) ?? true)) {
        least = c + extra;
        found = id;
      }
      go(to, c, this.turnAt(s, true), id);
    }
    if (found < 0) return null;
    const out: Step[] = [];
    for (let id = found; id >= 0; id = before[id]!) out.push(step(id));
    return out.reverse();
  }
}
