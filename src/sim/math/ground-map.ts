import { EARTH_A, EARTH_E2, type LocalFrame, meridian, type Vec3 } from './geo.ts';
import { latToV, vToLat } from './mercator.ts';

const DEGREE = 6;
/** Half the north to south range over which the fit is made: about 190 km at middle latitudes. */
const RANGE = 0.0375;

/**
 * Map coordinates to local space as a short polynomial that a vertex shader can evaluate.
 *
 * Every terrain vertex uses the same function of its map position, whatever the size of its tile,
 * so tiles of different levels meet exactly. The east to west part is a plain rotation around the
 * earth's axis; only the two meridian curves need a fit, and it is exact at the anchor.
 */
export class GroundMap {
  /** Coefficients for t = v / RANGE: distance from the axis, and distance along the axis. */
  readonly q = new Float64Array(DEGREE);
  readonly p = new Float64Array(DEGREE);
  readonly u0: number;
  readonly v0: number;
  /** Curvature of the ellipsoid at the anchor, east to west and north to south, in 1/m. */
  readonly bendEast: number;
  readonly bendNorth: number;
  static readonly range = RANGE;
  static readonly degree = DEGREE;

  constructor(readonly frame: LocalFrame) {
    this.u0 = frame.anchor.lon;
    this.v0 = latToV(frame.anchor.lat);
    const w = 1 - EARTH_E2 * frame.sin ** 2;
    this.bendEast = Math.sqrt(w) / EARTH_A;
    this.bendNorth = w ** 1.5 / (EARTH_A * (1 - EARTH_E2));
    const rows: number[][] = [];
    for (const k of [-3, -2, -1, 1, 2, 3]) {
      const t = k / 3;
      const m = meridian(vToLat(this.v0 + t * RANGE));
      const row = Array.from({ length: DEGREE }, (_, i) => t ** (i + 1));
      rows.push([...row, m.q - frame.q0, m.p - frame.p0]);
    }
    solve(rows);
    for (let i = 0; i < DEGREE; i++) {
      this.q[i] = rows[i]![DEGREE]!;
      this.p[i] = rows[i]![DEGREE + 1]!;
    }
  }

  /** The same steps as the shader, for tests and for work on the processor. */
  toLocal(u: number, v: number, height: number): Vec3 {
    const f = this.frame;
    const du = u - this.u0;
    const t = (v - this.v0) / RANGE;
    let dq = 0;
    let dp = 0;
    for (let i = DEGREE - 1; i >= 0; i--) {
      dq = (dq + this.q[i]!) * t;
      dp = (dp + this.p[i]!) * t;
    }
    const q = f.q0 + dq;
    const u2 = du * du;
    const x = q * du * (1 - (u2 / 6) * (1 - u2 / 20));
    const out = dq - q * u2 * (0.5 - u2 / 24);
    const y = f.cos * out + f.sin * dp;
    const z = f.sin * out - f.cos * dp;
    // Up leans away from the anchor's up with distance.
    return {
      x: x * (1 + height * this.bendEast),
      y: y + height,
      z: z * (1 + height * this.bendNorth),
    };
  }
}

/** Gauss-Jordan elimination in place; the last columns become the solutions. */
function solve(m: number[][]): void {
  const n = m.length;
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) {
      if (Math.abs(m[r]![c]!) > Math.abs(m[best]![c]!)) best = r;
    }
    [m[c], m[best]] = [m[best]!, m[c]!];
    const pivot = m[c]![c]!;
    for (let k = c; k < m[c]!.length; k++) m[c]![k]! /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]!;
      for (let k = c; k < m[r]!.length; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
}
