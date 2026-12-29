import type { SectionData, SurfaceData } from './aircraft.ts';
import type { Sums } from './sums.ts';

const FOUR_PI = 4 * Math.PI;

/** Section lift without lag: attached and separated flow, mixed by how much of it is attached. */
function mixedLift(slope: number, alpha: number, zero: number, attached: number): number {
  return attached * slope * Math.sin(alpha - zero) + (1 - attached) * 1.1 * Math.sin(2 * alpha);
}

const attachedShare = (alpha: number, top: number, bottom: number, soft: number): number =>
  1 / ((1 + Math.exp((alpha - top) / soft)) * (1 + Math.exp((bottom - alpha) / soft)));

/** How far past `clMax / slope` the flow must separate so that the lift curve peaks at clMax. */
function stallMargin(s: SectionData, clMax: number): number {
  let lo = -0.1;
  let hi = 0.3;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    const top = s.zeroLift + clMax / s.liftSlope + mid;
    let peak = 0;
    for (let a = 0; a < top + 0.1; a += 0.002) {
      const f = attachedShare(a, top, -1, s.softness);
      peak = Math.max(peak, mixedLift(s.liftSlope, a, s.zeroLift, f));
    }
    if (peak < clMax) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * A wing, tailplane or fin, cut into strips. Each strip has its own airflow, lift, drag and stall.
 * The strips feel each other through the vortex sheet they leave behind (a lifting line with
 * straight trailing vortices), so induced drag, damping and the spread of a stall come from the
 * shape alone.
 *
 * Simplifications: the trailing vortices run straight back along the body axis; sweep only moves
 * strips, it does not change their section; compressibility is left out, so this holds to about
 * Mach 0.4.
 */
export class LiftingSurface {
  readonly count: number;
  /** Quarter-chord points from the datum, body axes. */
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly chord: Float64Array;
  /** Position along the span, from the middle (or root) outward, right side positive. */
  readonly along: Float64Array;
  readonly width: number;
  /** Air velocity at each strip before the surface itself disturbs it. Filled by the caller. */
  readonly u: Float64Array;
  readonly v: Float64Array;
  readonly w: Float64Array;
  /** Results of the last step, for displays and tests. */
  readonly circulation: Float64Array;
  readonly attached: Float64Array;
  readonly lift: Float64Array;
  /** Angle that is left before each strip starts to stall, in the closer direction, rad. */
  readonly margin: Float64Array;
  /** Smallest angle that is left before a strip starts to stall, rad. */
  stallMargin = 1;
  /** Added incidence of an all-moving surface. */
  pitchAngle = 0;

  private readonly incidence: Float64Array;
  /** Direction of "up" for each strip (across chord and span), before incidence. */
  readonly upY: Float64Array;
  readonly upZ: Float64Array;
  private readonly influence: Float64Array;
  private readonly slope: Float64Array;
  private readonly zero: Float64Array;
  private readonly top: Float64Array;
  private readonly bottom: Float64Array;
  private readonly soft: Float64Array;
  /** How much ice has spoiled the shape, 0 to 1. */
  ice = 0;
  private readonly cd0: Float64Array;
  private readonly cdLift: Float64Array;
  private readonly cm0: Float64Array;
  /** How much of each strip a flap covers, with the sign of its movement for this side. */
  private readonly cover: Float64Array[];
  private readonly angles: Float64Array;
  private readonly wash: Float64Array;

  constructor(readonly data: SurfaceData) {
    const d = data;
    const sides = d.mirrored ? 2 : 1;
    const n = (this.count = d.strips * sides);
    this.width = d.halfSpan / d.strips;
    const make = () => new Float64Array(n);
    this.x = make();
    this.y = make();
    this.z = make();
    this.chord = make();
    this.along = make();
    this.u = make();
    this.v = make();
    this.w = make();
    this.circulation = make();
    this.attached = make().fill(1);
    this.lift = make();
    this.margin = make().fill(1);
    this.incidence = make();
    this.upY = make();
    this.upZ = make();
    this.slope = make();
    this.zero = make();
    this.top = make();
    this.bottom = make();
    this.soft = make();
    this.cd0 = make();
    this.cdLift = make();
    this.cm0 = make();
    this.wash = make();
    this.cover = d.flaps.map(make);
    this.angles = new Float64Array(d.flaps.length);
    const [a, b] = [d.rootSection, d.tipSection];
    const [marginA, marginB] = [stallMargin(a, a.clMax), stallMargin(b, b.clMax)];
    const [cos, sin] = [Math.cos(d.dihedral), Math.sin(d.dihedral)];
    for (let i = 0; i < n; i++) {
      const s = (d.mirrored ? i - d.strips : i) * this.width + this.width / 2;
      const side = Math.sign(s);
      const t = Math.abs(s) / d.halfSpan;
      const mix = (p: number, q: number) => p + (q - p) * t;
      this.along[i] = s;
      this.x[i] = d.root.x - d.sweepBack * t;
      this.y[i] = d.root.y + s * cos;
      this.z[i] = d.root.z - Math.abs(s) * sin;
      this.chord[i] = mix(d.rootChord, d.tipChord);
      this.incidence[i] = mix(d.rootIncidence, d.tipIncidence);
      this.upY[i] = -side * sin;
      this.upZ[i] = -cos;
      this.slope[i] = mix(a.liftSlope, b.liftSlope);
      this.zero[i] = mix(a.zeroLift, b.zeroLift);
      const margin = mix(marginA, marginB);
      this.top[i] = this.zero[i]! + mix(a.clMax, b.clMax) / this.slope[i]! + margin;
      this.bottom[i] = this.zero[i]! - mix(a.clMin, b.clMin) / this.slope[i]! - margin;
      this.soft[i] = mix(a.softness, b.softness);
      this.cd0[i] = mix(a.cd0, b.cd0);
      this.cdLift[i] = mix(a.cdLift, b.cdLift);
      this.cm0[i] = mix(a.cm0, b.cm0);
      const [inner, outer] = [t - 0.5 / d.strips, t + 0.5 / d.strips];
      d.flaps.forEach((f, k) => {
        const part = Math.max(0, Math.min(outer, f.to) - Math.max(inner, f.from)) * d.strips;
        this.cover[k]![i] = part;
      });
    }
    this.influence = new Float64Array(n * n);
    const half = this.width / 2;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const [at, from] = [this.along[j]!, this.along[i]!];
        let k = 1 / (at - from + half) - 1 / (at - from - half);
        // The body at the root acts as a mirror: a second, reflected set of vortices.
        if (!d.mirrored) k += d.endPlate * (1 / (at + from + half) - 1 / (at + from - half));
        this.influence[j * n + i] = k / FOUR_PI;
      }
    }
  }

  /** Sets a flap angle, positive when its trailing edge moves toward the lower side. */
  setFlap(index: number, angle: number): void {
    this.angles[index] = angle;
  }

  private left = 0;
  private right = 0;

  /** One angle for each side, trailing edge down positive. */
  setAilerons(left: number, right: number): void {
    this.left = left;
    this.right = right;
  }

  private angle(k: number, i: number): number {
    if (this.data.flaps[k]!.control !== 'aileron') return this.angles[k]!;
    return this.along[i]! < 0 ? this.left : this.right;
  }

  /**
   * Moves the flow on by `dt` and adds the forces. `heightOverGround` is the height of the surface
   * over the ground along its own upward direction; pass Infinity to leave out ground effect.
   */
  step(
    sums: Sums,
    cg: { x: number; y: number; z: number },
    rho: number,
    dt: number,
    heightOverGround: number,
  ): void {
    const { count: n, circulation: g, influence, wash, along, width } = this;
    const half = width / 2;
    const near = heightOverGround < 2 * this.data.halfSpan;
    const gap = near ? (2 * Math.max(0.1, heightOverGround)) ** 2 : 0;
    for (let j = 0; j < n; j++) {
      let sum = 0;
      const row = j * n;
      for (let i = 0; i < n; i++) sum += influence[row + i]! * g[i]!;
      if (near) {
        // Vortices mirrored in the ground push up on the surface.
        let up = 0;
        const at = along[j]!;
        for (let i = 0; i < n; i++) {
          const p = at - along[i]! + half;
          const q = p - width;
          up += g[i]! * (p / (p * p + gap) - q / (q * q + gap));
        }
        sum -= up / FOUR_PI;
      }
      wash[j] = sum;
    }
    this.stallMargin = 1;
    // Ice roughens the front: the flow lets go sooner, and drag grows.
    const early = this.ice * 0.075;
    const rough = this.ice * 0.022;
    const share = this.data.flowShare;
    const root = Math.sqrt(share);
    for (let i = 0; i < n; i++) {
      const tilt = this.incidence[i]! + this.pitchAngle;
      const [ci, si] = [Math.cos(tilt), Math.sin(tilt)];
      const [uy, uz] = [this.upY[i]!, this.upZ[i]!];
      // Chord direction (forward) and the direction across it (upward).
      const cx = ci;
      const cy = si * uy;
      const cz = si * uz;
      const nx = -si;
      const ny = ci * uy;
      const nz = ci * uz;
      const [vx, vy, vz] = [this.u[i]! * root, this.v[i]! * root, this.w[i]! * root];
      const along_ = vx * cx + vy * cy + vz * cz;
      const across = -(vx * nx + vy * ny + vz * nz) - wash[i]!;
      const speed = Math.hypot(along_, across);
      const c = this.chord[i]!;
      if (speed < 0.5) {
        g[i] = g[i]! * 0.98;
        this.lift[i] = 0;
        continue;
      }
      const alpha = Math.atan2(across, along_);

      let shift = 0;
      let more = 0;
      let cd = this.cd0[i]! + rough;
      let cm = this.cm0[i]!;
      for (let k = 0; k < this.cover.length; k++) {
        const part = this.cover[k]![i]!;
        if (part === 0) continue;
        const f = this.data.flaps[k]!;
        const angle = this.angle(k, i);
        shift += part * f.alpha * angle;
        more += part * f.clMax * angle;
        cd += part * f.cd * angle * angle;
        cm += part * f.cm * angle;
      }
      const slope = this.slope[i]!;
      const zero = this.zero[i]! - shift;
      const top = this.top[i]! - shift + more / slope - early;
      const bottom = this.bottom[i]! - shift + more / slope;

      if (top - alpha < this.stallMargin) this.stallMargin = top - alpha;
      this.margin[i] = Math.min(top - alpha, alpha - bottom);

      // Separation needs time to grow and longer to heal, measured in chords flown.
      const chords = (speed * dt) / c;
      const goal = attachedShare(alpha, top, bottom, this.soft[i]!);
      let f = this.attached[i]!;
      f += (goal - f) * (1 - Math.exp(-chords / (goal < f ? 3 : 6)));
      this.attached[i] = f;

      const cl = mixedLift(slope, alpha, zero, f);
      const wanted = 0.5 * speed * c * cl;
      // Lift follows the flow within about one chord. The divisor keeps neighbors from
      // overshooting each other when a strip flies far in one step.
      const k = 1 - Math.exp(-chords);
      const stiff = (c * slope) / (Math.PI * width);
      const now = g[i]! + ((wanted - g[i]!) * k) / (1 + k * stiff);
      g[i] = now;

      const q = 0.5 * rho * speed * speed * c * width;
      const lift = rho * speed * now * width;
      const s = Math.sin(alpha);
      const clNow = lift / q;
      cd += this.cdLift[i]! * clNow * clNow * f + (1 - f) * 1.9 * s * s;
      const drag = q * cd;
      this.lift[i] = lift;
      // Without attached flow the lift acts near the middle of the chord.
      cm = cm * f - (1 - f) * 0.2 * Math.sin(alpha) * 1.9;
      const moment = q * c * cm;

      const eu = along_ / speed;
      const ew = across / speed;
      const onChord = lift * ew - drag * eu;
      const onNormal = lift * eu + drag * ew;
      const fx = onChord * cx + onNormal * nx;
      const fy = onChord * cy + onNormal * ny;
      const fz = onChord * cz + onNormal * nz;
      sums.force(this.x[i]! - cg.x, this.y[i]! - cg.y, this.z[i]! - cg.z, fx, fy, fz);
      sums.moment(
        moment * (cy * nz - cz * ny),
        moment * (cz * nx - cx * nz),
        moment * (cx * ny - cy * nx),
      );
    }
  }
}

/**
 * Downwash of a wing at the strips of a tailplane, from the wing's bound and trailing vortices.
 * The wake is taken as a flat sheet that leaves along the airflow. Tables for a few angles of
 * attack are prepared once, because the tail moves out of the sheet as the angle grows.
 */
export class Downwash {
  private readonly tables: Float64Array[] = [];
  private static readonly FIRST = -0.2;
  private static readonly STEP = 0.1;
  private static readonly COUNT = 8;

  constructor(
    private readonly wing: LiftingSurface,
    private readonly tail: LiftingSurface,
  ) {
    const half = wing.width / 2;
    for (let t = 0; t < Downwash.COUNT; t++) {
      const alpha = Downwash.FIRST + t * Downwash.STEP;
      const table = new Float64Array(tail.count * wing.count);
      for (let j = 0; j < tail.count; j++) {
        for (let i = 0; i < wing.count; i++) {
          const back = wing.x[i]! - tail.x[j]!;
          const apart = tail.z[j]! - wing.z[i]! + back * Math.tan(alpha);
          const core = apart * apart + (0.15 * wing.chord[i]!) ** 2;
          const far = back * back + core;
          let sum = 0;
          for (const edge of [half, -half]) {
            const side = tail.y[j]! - wing.y[i]! + edge;
            const r = side * side + core;
            const reach = Math.sqrt(far + side * side);
            const leg = (side / r) * (1 + back / reach);
            const bound = (back / far) * (side / reach);
            sum += (edge > 0 ? 1 : -1) * (leg + bound);
          }
          table[j * wing.count + i] = sum / FOUR_PI;
        }
      }
      this.tables.push(table);
    }
  }

  /** Writes the downwash in m/s at each strip of the tail. */
  at(alpha: number, out: Float64Array, offset: number): void {
    const last = Downwash.COUNT - 1;
    const p = Math.max(0, Math.min(last - 1e-9, (alpha - Downwash.FIRST) / Downwash.STEP));
    const k = Math.floor(p);
    const t = p - k;
    const [a, b] = [this.tables[k]!, this.tables[k + 1]!];
    const { circulation, count } = this.wing;
    for (let j = 0; j < this.tail.count; j++) {
      let sum = 0;
      for (let i = 0; i < count; i++) {
        const m = j * count + i;
        sum += (a[m]! + (b[m]! - a[m]!) * t) * circulation[i]!;
      }
      out[offset + j] = sum;
    }
  }
}
