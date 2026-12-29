import {
  type Attitude,
  bodyMatrix,
  type Quat,
  attitudeToQuat,
  quatToAttitude,
  turn,
} from '../math/frames.ts';
import { EARTH_A, EARTH_E2, type Geo, type Vec3 } from '../math/geo.ts';
import { type AirSample, density, type FlightWorld, G, RHO0, soundSpeed } from './air.ts';
import { neutralControls, type AircraftData, type Controls, type LoadItem } from './aircraft.ts';
import { PistonEngine } from './engine.ts';
import { Wheel } from './gear.ts';
import { Propeller } from './propeller.ts';
import { Sums } from './sums.ts';
import { Downwash, LiftingSurface } from './surface.ts';

export interface MassState {
  kg: number;
  cg: Vec3;
  xx: number;
  yy: number;
  zz: number;
  xz: number;
}

/** Adds loads as points to the empty aircraft. */
export function weigh(data: AircraftData, load: LoadItem[]): MassState {
  const m = data.mass;
  const parts = [{ kg: m.emptyKg, at: m.emptyAt }, ...load];
  const kg = parts.reduce((s, p) => s + p.kg, 0);
  const mean = (axis: 'x' | 'y' | 'z') => parts.reduce((s, p) => s + p.kg * p.at[axis], 0) / kg;
  const cg = { x: mean('x'), y: mean('y'), z: mean('z') };
  const out: MassState = { kg, cg, ...m.inertia };
  for (const p of parts) {
    const [x, y, z] = [p.at.x - cg.x, p.at.y - cg.y, p.at.z - cg.z];
    out.xx += p.kg * (y * y + z * z);
    out.yy += p.kg * (x * x + z * z);
    out.zz += p.kg * (x * x + y * y);
    out.xz += p.kg * x * z;
  }
  return out;
}

/** What the outside may read after each step. Values are the truth, not what instruments show. */
export interface AircraftSnapshot {
  time: number;
  position: Geo;
  /** Over the ground, local axes (x east, y up, z south). */
  velocity: Vec3;
  attitude: Quat;
  /** Body rates: roll right, pitch up, yaw right, rad/s. */
  rates: Vec3;
  /** Lift in units of weight: 1 in level flight. */
  loadFactor: number;
  trueAirspeed: number;
  calibratedAirspeed: number;
  indicatedAirspeed: number;
  angleOfAttack: number;
  sideslip: number;
  surfaces: Record<string, number>;
  engines: {
    rpm: number;
    intakeInHg: number;
    powerW: number;
    thrustN: number;
    bladeAngle: number;
    fuelKgS: number;
  }[];
  gear: { name: string; compression: number; loadN: number; onGround: boolean; slide: number }[];
  /** Lift per area (N/m2) and attached share of each wing strip, left to right. */
  strips: Float32Array;
  /** Angle left before the wing starts to stall, rad. */
  stallMargin: number;
  struck: string | null;
  /** Shaking, jolts from the wheels in units of weight, sink speed at touchdown, and more. */
  feel: { buffet: number; bump: number; touchdown: number; gust: number; roughness: number };
}

const KNOT = 0.514444;
/** From this height on a point may meet the unevenness of the ground, m. */
const NEAR = 0.1;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Calibrated airspeed to what the instrument shows, in m/s both ways. */
export function indicated(data: AircraftData, calibrated: number): number {
  const t = data.airspeed;
  const kt = calibrated / KNOT;
  if (t.length < 2) return calibrated;
  let k = 0;
  while (k < t.length - 2 && kt > t[k + 1]![1]) k++;
  const [a, b] = [t[k]!, t[k + 1]!];
  return Math.max(0, a[0] + ((kt - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) * KNOT;
}

/**
 * An aircraft as a rigid body with six degrees of freedom. It knows nothing about any type: shape,
 * masses, engine and wheels come from the data.
 *
 * Simplifications: the ground under the aircraft counts as flat and not turning, so there are no
 * Coriolis forces; gravity is the same everywhere; the fin does not feel the wake of the wing, and
 * wing and tail do not feel the body's wake beyond a fixed loss.
 */
export class FlightModel {
  readonly position: Geo = { lat: 0, lon: 0, height: 0 };
  readonly velocity: Vec3 = { x: 0, y: 0, z: 0 };
  attitude: Quat = { x: 0, y: 0, z: 0, w: 1 };
  /** Roll, pitch and yaw rate in body axes. */
  readonly rates: Vec3 = { x: 0, y: 0, z: 0 };
  time = 0;
  mass!: MassState;
  readonly wing: LiftingSurface;
  readonly tailplane: LiftingSurface;
  readonly fin: LiftingSurface;
  readonly propeller: Propeller | null;
  readonly engine: PistonEngine | null;
  readonly wheels: Wheel[];
  /** Angles of the moving parts, rad. */
  flaps = 0;
  aileronLeft = 0;
  aileronRight = 0;
  rudder = 0;
  /** Tailplane or elevator angle, trailing edge down positive. */
  elevator = 0;
  struck: string | null = null;
  /** What the systems on board leave of engine, wing and flap motor. All of it without systems. */
  readonly service = {
    fire: true,
    breath: 1,
    work: 1,
    flapPower: 1,
    ice: 0,
    starter: 0,
    stuck: false,
  };
  /** Torque of the starter on a standing engine, N m, and the speed at which it gives none, rad/s. */
  starter = { torque: 0, free: 1 };
  /** What the hands did in the last step. */
  controls: Controls = neutralControls();

  alpha = 0;
  beta = 0;
  airspeed = 0;
  loadFactor = 1;
  heightOverGround = Infinity;
  readonly sums = new Sums();
  readonly air: AirSample = { temperatureK: 288.15, pressurePa: 101325 };
  private rho = RHO0;

  private readonly downwash: Downwash;
  /** Downwash on its way from wing to tail, one row for each step. */
  private readonly wake: Float64Array;
  private wakeAt = 0;
  private readonly m = new Float64Array(9);
  private readonly aft: Float64Array;
  /** Wind in body axes: at the center, then its change per meter along x and y. */
  private readonly gust = new Float64Array(9);
  /** Movement of the air over the ground at the center, local axes, m/s. */
  readonly wind: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly spot: Geo = { lat: 0, lon: 0, height: 0 };
  private readonly normal: Vec3 = { x: 0, y: 1, z: 0 };
  private readonly at: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly speedAt: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly ahead: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly windAt: Vec3 = { x: 0, y: 0, z: 0 };
  private loaded: LoadItem[] = [];
  private center: Vec3 = { x: 0, y: 0, z: 0 };
  private touchdown = 0;
  private bump = 0;
  /** Push of the ground, smoothed: a bump is what differs from it. */
  private carried = 0;
  private lastGust = 0;
  private gustFeel = 0;
  private roughness = 0;
  private wasDown = false;

  private static readonly WAKE = 256;

  constructor(
    readonly data: AircraftData,
    readonly world: FlightWorld,
    load: LoadItem[] = [],
  ) {
    this.wing = new LiftingSurface(data.wing);
    this.tailplane = new LiftingSurface(data.tailplane);
    this.fin = new LiftingSurface(data.fin);
    this.downwash = new Downwash(this.wing, this.tailplane);
    this.wake = new Float64Array(FlightModel.WAKE * this.tailplane.count);
    this.aft = new Float64Array(this.tailplane.count);
    this.propeller = data.propeller ? new Propeller(data.propeller) : null;
    this.engine = data.engine ? new PistonEngine(data.engine) : null;
    this.wheels = data.wheels.map((w) => new Wheel(w));
    this.load(load);
  }

  load(items: LoadItem[]): void {
    this.loaded = items;
    this.mass = weigh(this.data, items);
    this.center = { ...this.mass.cg };
  }

  /**
   * Changes of the load in flight: fuel that is gone, ice. The balance keeps its place along the
   * aircraft, because everything that is drawn is fixed to it; only a heavier wing is felt.
   */
  carry(changes: LoadItem[]): void {
    this.mass = weigh(this.data, [...this.loaded, ...changes]);
    this.mass.cg.x = this.center.x;
    this.mass.cg.z = this.center.z;
  }

  /** Puts the aircraft somewhere, moving straight ahead through still air. */
  place(at: Geo, attitude: Attitude, speed: number, climb = 0, rpm = 0): void {
    Object.assign(this.position, at);
    this.attitude = attitudeToQuat(attitude);
    const level = Math.sqrt(Math.max(0, speed * speed - climb * climb));
    this.velocity.x = level * Math.sin(attitude.heading);
    this.velocity.y = climb;
    this.velocity.z = -level * Math.cos(attitude.heading);
    this.rates.x = this.rates.y = this.rates.z = 0;
    this.struck = null;
    this.touchdown = this.bump = this.carried = this.gustFeel = 0;
    this.wasDown = false;
    for (const w of this.wheels) w.lift();
    this.propeller?.spin(rpm);
    if (this.propeller) this.propeller.inflow = 0;
    for (const s of [this.wing, this.tailplane, this.fin]) {
      s.circulation.fill(0);
      s.attached.fill(1);
    }
    this.wake.fill(0);
  }

  /** Turns the whole aircraft with its movement to another heading. */
  face(heading: number): void {
    const by = heading - this.euler.heading;
    const { x, z } = this.velocity;
    this.velocity.x = x * Math.cos(by) - z * Math.sin(by);
    this.velocity.z = z * Math.cos(by) + x * Math.sin(by);
    this.attitude = attitudeToQuat({ ...this.euler, heading });
  }

  /**
   * Still air begins to move: the aircraft goes along with it. Its nose turns into the wind, so that the way
   * over the ground stays the same.
   */
  meetWind(wind: { x: number; z: number }): void {
    const { heading } = this.euler;
    const aside = wind.x * Math.cos(heading) + wind.z * Math.sin(heading);
    const speed = Math.max(1, Math.hypot(this.velocity.x, this.velocity.z));
    this.face(heading - Math.asin(clamp(aside / speed, -0.8, 0.8)));
    this.velocity.x += wind.x;
    this.velocity.z += wind.z;
  }

  /** Lets the airflow settle around an aircraft that is held in place. */
  settle(controls: Controls, seconds = 1, dt = 1 / 240): void {
    for (let t = 0; t < seconds; t += dt) this.forces(controls, dt);
  }

  get euler(): Attitude {
    return quatToAttitude(this.attitude);
  }

  get calibrated(): number {
    return this.airspeed * Math.sqrt(this.rho / RHO0);
  }

  step(controls: Controls, dt: number): void {
    this.controls = controls;
    this.moveControls(controls, dt);
    this.forces(controls, dt);
    const { sums, mass, rates, velocity: vel, position: pos, m } = this;
    const k = dt / mass.kg;
    vel.x += (m[0]! * sums.fx + m[1]! * sums.fy + m[2]! * sums.fz) * k;
    vel.y += (m[3]! * sums.fx + m[4]! * sums.fy + m[5]! * sums.fz) * k - G * dt;
    vel.z += (m[6]! * sums.fx + m[7]! * sums.fy + m[8]! * sums.fz) * k;

    // Turning: the body and the spinning propeller both resist a change of their axis.
    const { x: p, y: q, z: r } = rates;
    const spin = this.propeller ? this.propeller.speed * this.propeller.data.inertia : 0;
    const hx = mass.xx * p - mass.xz * r + spin;
    const hy = mass.yy * q;
    const hz = mass.zz * r - mass.xz * p;
    const mx = sums.mx - (q * hz - r * hy);
    const my = sums.my - (r * hx - p * hz);
    const mz = sums.mz - (p * hy - q * hx);
    const det = mass.xx * mass.zz - mass.xz * mass.xz;
    rates.x += ((mass.zz * mx + mass.xz * mz) / det) * dt;
    rates.y += (my / mass.yy) * dt;
    rates.z += ((mass.xz * mx + mass.xx * mz) / det) * dt;
    this.attitude = turn(this.attitude, rates.x, rates.y, rates.z, dt);

    const s = Math.sin(pos.lat);
    const n = EARTH_A / Math.sqrt(1 - EARTH_E2 * s * s);
    const alongMeridian = (n * (1 - EARTH_E2)) / (1 - EARTH_E2 * s * s);
    pos.lat += (-vel.z * dt) / (alongMeridian + pos.height);
    pos.lon += (vel.x * dt) / ((n + pos.height) * Math.cos(pos.lat));
    pos.height += vel.y * dt;
    this.time += dt;
  }

  private moveControls(c: Controls, dt: number): void {
    const d = this.data.controls;
    const roll = clamp(c.roll, -1, 1);
    // A wheel turned to the right lifts the right aileron.
    this.aileronRight = roll > 0 ? -roll * d.aileronUp : -roll * d.aileronDown;
    this.aileronLeft = roll > 0 ? roll * d.aileronDown : roll * d.aileronUp;
    this.aileronRight -= d.rig.aileron;
    this.aileronLeft += d.rig.aileron;
    this.rudder = clamp(c.yaw, -1, 1) * d.rudder + d.rig.rudder;
    const t = clamp(c.trim, -1, 1);
    const mid = (d.trim[0] + d.trim[1]) / 2;
    const neutral = mid - (t * (d.trim[1] - d.trim[0])) / 2;
    const moving = this.data.tailplane.allMoving;
    const up = moving ? moving.up : d.elevatorUp;
    const down = moving ? moving.down : d.elevatorDown;
    const pull = clamp(c.pitch, -1, 1);
    this.elevator = pull > 0 ? neutral + pull * (-up - neutral) : neutral - pull * (down - neutral);
    const goal = clamp(c.flaps, 0, 1) * d.flapsMax;
    const step = d.flapRate * dt * this.service.flapPower;
    this.flaps += clamp(goal - this.flaps, -step, step);
  }

  /** Velocity of a body point through the air, written to `speedAt` in body axes. */
  private flow(x: number, y: number, z: number): void {
    const { rates: w, gust: g, speedAt: v } = this;
    v.x = this.ub + w.y * z - w.z * y - (g[3]! * x + g[6]! * y);
    v.y = this.vb + w.z * x - w.x * z - (g[4]! * x + g[7]! * y);
    v.z = this.wb + w.x * y - w.y * x - (g[5]! * x + g[8]! * y);
  }

  private ub = 0;
  private vb = 0;
  private wb = 0;

  /** Reads the wind at the center, one wing and the tail, as the aircraft lies in the air now. */
  private feelWind(): void {
    const { m, windAt: w, gust: g, position: p, spot } = this;
    const read = (x: number, y: number, k: number) => {
      const east = m[0]! * x + m[1]! * y;
      const up = m[3]! * x + m[4]! * y;
      const south = m[6]! * x + m[7]! * y;
      spot.lat = p.lat - south / EARTH_A;
      spot.lon = p.lon + east / (EARTH_A * Math.cos(p.lat));
      spot.height = p.height + up;
      this.world.wind(spot, this.time, w);
      g[k] = m[0]! * w.x + m[3]! * w.y + m[6]! * w.z;
      g[k + 1] = m[1]! * w.x + m[4]! * w.y + m[7]! * w.z;
      g[k + 2] = m[2]! * w.x + m[5]! * w.y + m[8]! * w.z;
    };
    const reachX = this.data.tailplane.root.x - this.mass.cg.x;
    const reachY = this.data.wing.halfSpan * 0.7;
    read(0, 0, 0);
    Object.assign(this.wind, w);
    read(reachX, 0, 3);
    read(0, reachY, 6);
    for (let k = 0; k < 3; k++) {
      g[3 + k] = (g[3 + k]! - g[k]!) / reachX;
      g[6 + k] = (g[6 + k]! - g[k]!) / reachY;
    }
  }

  private forces(c: Controls, dt: number): void {
    const { sums, mass, velocity: vel, position: pos, m, gust: g } = this;
    sums.clear();
    bodyMatrix(this.attitude, m);
    this.world.air(pos, this.air);
    const rho = (this.rho = density(this.air));
    this.feelWind();
    const [vx, vy, vz] = [vel.x, vel.y, vel.z];
    this.ub = m[0]! * vx + m[3]! * vy + m[6]! * vz - g[0]!;
    this.vb = m[1]! * vx + m[4]! * vy + m[7]! * vz - g[1]!;
    this.wb = m[2]! * vx + m[5]! * vy + m[8]! * vz - g[2]!;
    this.airspeed = Math.hypot(this.ub, this.vb, this.wb);
    this.alpha = Math.atan2(this.wb, this.ub);
    this.beta = this.airspeed > 1 ? Math.asin(clamp(this.vb / this.airspeed, -1, 1)) : 0;
    this.heightOverGround = pos.height - this.world.groundHeight(pos);

    this.wing.ice = this.tailplane.ice = this.service.ice;
    this.power(c, dt);
    this.body(c, rho);
    this.surfaces(rho, dt);
    const aloft = sums.fz;
    this.ground(c, dt);
    this.loadFactor = -sums.fz / (mass.kg * G);

    const jolt = (sums.fz - aloft) / (mass.kg * G);
    this.carried += (jolt - this.carried) * Math.min(1, dt * 5);
    this.bump += (Math.abs(jolt - this.carried) - this.bump) * Math.min(1, dt * 20);
    const change = Math.abs(g[2]! - this.lastGust) / dt;
    this.lastGust = g[2]!;
    this.gustFeel += (change - this.gustFeel) * Math.min(1, dt * 5);
  }

  private power(c: Controls, dt: number): void {
    const { propeller, engine, sums, mass, speedAt: v } = this;
    if (!propeller) return;
    const { hub } = propeller.data;
    this.flow(hub.x - mass.cg.x, hub.y - mass.cg.y, hub.z - mass.cg.z);
    let shaft = 0;
    if (engine) {
      const { pressurePa, temperatureK } = this.air;
      const onrush = 0.5 * this.rho * Math.max(0, v.x) ** 2;
      const { speed } = propeller;
      const throttle = clamp(c.throttle, 0, 1);
      const { fire, breath, work } = this.service;
      const burning = c.ignition && fire;
      engine.step(throttle, burning, speed, pressurePa, temperatureK, onrush, breath, work);
      const { starter, service } = this;
      const pull = starter.torque * Math.max(0, 1 - speed / starter.free) * service.starter;
      // Without fire the cylinders push back; a slow engine then stops for good.
      const drags = service.stuck ? 420 : !burning && !service.starter && speed < 30 ? 9 : 0;
      const slow = drags * Math.min(1, speed / 2);
      shaft = engine.torque + pull - slow;
      sums.moment(-shaft, 0, 0);
    }
    const air = { rho: this.rho, sound: soundSpeed(this.air) };
    propeller.step(sums, mass.cg, air, v.x, v.y, v.z, shaft, clamp(c.propeller, 0, 1), dt);
  }

  /**
   * Fuselage: lift of a slender body where it grows, which turns the nose away from the flow, and
   * drag across it. Everything else that only costs speed is one drag area.
   */
  private body(c: Controls, rho: number): void {
    const { sums, mass, speedAt: v } = this;
    const { cg } = mass;
    const { stations, crossDrag, dragAt } = this.data.body;
    let before = 0;
    for (let k = 0; k < stations.length; k++) {
      const s = stations[k]!;
      const next = stations[k + 1] ?? s;
      const last = stations[k - 1] ?? s;
      const length = Math.abs(last.x - next.x) / 2;
      const [x, z] = [s.x - cg.x, s.z - cg.z];
      this.flow(x, -cg.y, z);
      const area = (Math.PI / 4) * s.width * s.height;
      const grown = area - before;
      before = area;
      // Behind the widest place the flow follows the body only in part.
      const lift = rho * Math.max(0, v.x) * grown * (grown > 0 ? 1 : 0.35);
      const cross = 0.5 * rho * crossDrag * Math.hypot(v.y, v.z) * length;
      const fy = -lift * v.y - cross * s.height * v.y;
      const fz = -lift * v.z - cross * s.width * v.z;
      sums.force(x, -cg.y, z, 0, fy, fz);
    }
    const [dx, dy, dz] = [dragAt.x - cg.x, dragAt.y - cg.y, dragAt.z - cg.z];
    this.flow(dx, dy, dz);
    const area = this.data.body.dragArea + this.data.body.cowlFlapArea * clamp(c.cowlFlaps, 0, 1);
    const wet = this.propeller ? this.data.body.dragInStream : 0;
    const fast = v.x + (this.propeller?.streamSpeed ?? 0);
    const outside = -0.5 * rho * area * (1 - wet) * Math.hypot(v.x, v.y, v.z);
    const inside = -0.5 * rho * area * wet * Math.hypot(fast, v.y, v.z);
    const both = outside + inside;
    sums.force(dx, dy, dz, outside * v.x + inside * fast, both * v.y, both * v.z);
  }

  /** Fills the airflow at each strip: movement, wind, slipstream and the flow around the body. */
  private approach(s: LiftingSurface, stream: number, around: boolean): void {
    const { propeller: prop, speedAt: v } = this;
    const { cg } = this.mass;
    const { stations } = this.data.body;
    for (let i = 0; i < s.count; i++) {
      const [x, y, z] = [s.x[i]!, s.y[i]!, s.z[i]!];
      this.flow(x - cg.x, y - cg.y, z - cg.z);
      let { x: u, y: side, z: w } = v;
      if (prop) {
        const { hub } = prop.data;
        const [dy, dz] = [y - hub.y, z - hub.z];
        const r = Math.hypot(dy, dz);
        const edge = 0.12 * prop.data.diameter;
        const inside = clamp((prop.streamRadius + edge / 2 - r) / edge, 0, 1);
        if (inside > 0) {
          u += inside * prop.streamSpeed;
          // The air turns with the propeller, (y, z) moving toward (-z, y); the strip meets it.
          const turnRate = (inside * stream * prop.swirl) / prop.streamRadius;
          side += turnRate * dz;
          w -= turnRate * dy;
        }
      }
      if (around) {
        // Air passing sideways over a round body rises on one side and sinks on the other.
        let widest = stations[0]!;
        for (const b of stations) if (Math.abs(b.x - x) < Math.abs(widest.x - x)) widest = b;
        const a2 = (widest.width * widest.height) / 4;
        const [dy, dz] = [y, z - widest.z];
        const r2 = Math.max(a2, dy * dy + dz * dz);
        w += (-2 * v.y * a2 * dy * dz) / (r2 * r2);
      }
      s.u[i] = u;
      s.v[i] = side;
      s.w[i] = w;
    }
  }

  private surfaces(rho: number, dt: number): void {
    const { data, wing, tailplane: tail, fin, sums, m } = this;
    const { cg } = this.mass;
    const { WAKE } = FlightModel;
    const upright = m[5]! < -0.2;
    const height = (z: number) =>
      upright ? this.heightOverGround + (cg.z - z) * -m[5]! : Infinity;

    data.wing.flaps.forEach((f, k) => {
      if (f.control === 'flaps') wing.setFlap(k, this.flaps);
    });
    wing.setAilerons(this.aileronLeft, this.aileronRight);
    this.approach(wing, 0.5, true);
    const wingHeight = height(data.wing.root.z);
    wing.step(sums, cg, rho, dt, wingHeight);

    // The tail meets the downwash that left the wing a moment ago.
    const n = tail.count;
    this.downwash.at(this.alpha, this.wake, this.wakeAt * n);
    const way = data.wing.root.x - data.tailplane.root.x;
    const late = Math.min(WAKE - 1, Math.round(way / Math.max(1, this.ub) / dt));
    const row = ((this.wakeAt - late + WAKE) % WAKE) * n;
    this.wakeAt = (this.wakeAt + 1) % WAKE;
    // The ground flattens the wake.
    const h = (16 * Math.max(0.1, wingHeight)) / (2 * data.wing.halfSpan);
    const free = wingHeight === Infinity ? 1 : (h * h) / (1 + h * h);
    this.approach(tail, 0.5, false);
    for (let i = 0; i < n; i++) {
      this.aft[i] = this.wake[row + i]! * free;
      // Downwash moves the air down, so the tail seems to move up through it.
      tail.w[i] = tail.w[i]! - this.aft[i]!;
    }
    if (data.tailplane.allMoving) tail.pitchAngle = this.elevator;
    data.tailplane.flaps.forEach((f, k) => {
      if (f.control === 'elevator') tail.setFlap(k, this.elevator);
    });
    tail.step(sums, cg, rho, dt, height(data.tailplane.root.z));

    this.approach(fin, 0.5, false);
    data.fin.flaps.forEach((f, k) => {
      if (f.control === 'rudder') fin.setFlap(k, this.rudder);
    });
    fin.step(sums, cg, rho, dt, Infinity);
  }

  private ground(c: Controls, dt: number): void {
    const { data, sums, m, mass, rates: w, velocity: vel, position: p, spot } = this;
    const { cg } = mass;
    this.roughness = 0;
    let down = false;
    const reach = Math.hypot(data.wing.halfSpan, 3);
    if (this.heightOverGround < reach) {
      const { at, speedAt: v, ahead, normal } = this;
      ahead.x = m[0]!;
      ahead.y = m[3]!;
      ahead.z = m[6]!;
      const touch = (q: Vec3): number => {
        const [x, y, z] = [q.x - cg.x, q.y - cg.y, q.z - cg.z];
        at.x = m[0]! * x + m[1]! * y + m[2]! * z;
        at.y = m[3]! * x + m[4]! * y + m[5]! * z;
        at.z = m[6]! * x + m[7]! * y + m[8]! * z;
        const vx = w.y * z - w.z * y;
        const vy = w.z * x - w.x * z;
        const vz = w.x * y - w.y * x;
        v.x = vel.x + m[0]! * vx + m[1]! * vy + m[2]! * vz;
        v.y = vel.y + m[3]! * vx + m[4]! * vy + m[5]! * vz;
        v.z = vel.z + m[6]! * vx + m[7]! * vy + m[8]! * vz;
        spot.lat = p.lat - at.z / EARTH_A;
        spot.lon = p.lon + at.x / (EARTH_A * Math.cos(p.lat));
        spot.height = p.height + at.y;
        const under = this.world.groundHeight(spot) - spot.height;
        if (under <= -NEAR) return under;
        this.world.groundNormal(spot, normal);
        return under * normal.y;
      };
      const push = (q: Vec3, f: Vec3) =>
        sums.force(
          q.x - cg.x,
          q.y - cg.y,
          q.z - cg.z,
          m[0]! * f.x + m[3]! * f.y + m[6]! * f.z,
          m[1]! * f.x + m[4]! * f.y + m[7]! * f.z,
          m[2]! * f.x + m[5]! * f.y + m[8]! * f.z,
        );
      for (const wheel of this.wheels) {
        const { data: d } = wheel;
        const flat = touch(d.at);
        const brake = d.brake === 'left' ? c.brakeLeft : d.brake === 'right' ? c.brakeRight : 0;
        // Close to the ground the wheel meets what the map does not know.
        const surface = flat > -NEAR ? this.world.surface(spot) : 'asphalt';
        const deep = flat > -NEAR ? flat + this.world.bumps(spot, surface) : flat;
        const steer = clamp(c.yaw, -1, 1) * d.steer;
        const before = wheel.onGround;
        wheel.step(deep, normal, v, ahead, steer, clamp(brake, 0, 1), surface, dt);
        if (!wheel.onGround) continue;
        down = true;
        push(d.at, wheel.force);
        if (!before && !this.wasDown) this.touchdown = Math.max(this.touchdown, -v.y);
        const paved = surface === 'asphalt' || surface === 'concrete';
        this.roughness = Math.max(this.roughness, (paved ? 0.15 : 1) * Math.hypot(v.x, v.z));
      }
      for (const s of data.strikePoints) {
        const deep = touch(s.at);
        if (deep <= 0) continue;
        this.struck ??= s.name;
        // Hard, rough contact: enough to stop the point from sinking in.
        const load = Math.max(0, 1.2e5 * deep - 8e3 * v.y);
        const slide = Math.hypot(v.x, v.z);
        const k = (-0.4 * load) / Math.max(0.3, slide);
        push(s.at, { x: k * v.x, y: load, z: k * v.z });
      }
    }
    if (!down) this.touchdown *= Math.exp(-dt / 2);
    this.wasDown = down;
  }

  /**
   * Shaking by air that has torn off the wing, 0 to 1. The first patch, near the body, already beats
   * on the tail, so it grows fast at the beginning.
   */
  get buffet(): number {
    const { wing } = this;
    let loose = 0;
    for (let i = 0; i < wing.count; i++) loose += 1 - wing.attached[i]!;
    const torn = Math.min(1, (3 * loose) / wing.count) ** 0.6;
    return torn < 0.02 ? 0 : torn * Math.min(1, (this.calibrated / 25) ** 2);
  }

  snapshot(): AircraftSnapshot {
    const { wing, propeller: p, engine: e, calibrated } = this;
    const strips = new Float32Array(wing.count * 2);
    for (let i = 0; i < wing.count; i++) {
      strips[2 * i] = wing.lift[i]! / (wing.chord[i]! * wing.width);
      strips[2 * i + 1] = wing.attached[i]!;
    }
    return {
      time: this.time,
      position: { ...this.position },
      velocity: { ...this.velocity },
      attitude: { ...this.attitude },
      rates: { ...this.rates },
      loadFactor: this.loadFactor,
      trueAirspeed: this.airspeed,
      calibratedAirspeed: calibrated,
      indicatedAirspeed: indicated(this.data, calibrated),
      angleOfAttack: this.alpha,
      sideslip: this.beta,
      surfaces: {
        flaps: this.flaps,
        aileronLeft: this.aileronLeft,
        aileronRight: this.aileronRight,
        rudder: this.rudder,
        elevator: this.elevator,
      },
      engines: p
        ? [
            {
              rpm: (p.speed * 30) / Math.PI,
              intakeInHg: e?.intake ?? 0,
              powerW: e?.powerW ?? 0,
              thrustN: p.thrust,
              bladeAngle: p.angle,
              fuelKgS: e?.fuelKgS ?? 0,
            },
          ]
        : [],
      gear: this.wheels.map((w) => ({
        name: w.data.name,
        compression: w.compression,
        loadN: w.load,
        onGround: w.onGround,
        slide: w.slide,
      })),
      strips,
      stallMargin: wing.stallMargin,
      struck: this.struck,
      feel: {
        buffet: this.buffet,
        bump: this.bump,
        touchdown: this.touchdown,
        gust: this.gustFeel,
        roughness: this.roughness,
      },
    };
  }
}
