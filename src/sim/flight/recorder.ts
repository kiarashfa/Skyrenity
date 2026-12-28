import { DEG, EARTH_A, type Geo } from '../math/geo.ts';
import type { Wishes } from './assist.ts';
import { type FlightModel, indicated } from './model.ts';

const KNOT = 0.514444;

/** What is written down, with the number of decimals in the file. */
const COLUMNS = [
  ['timeS', 3],
  ['northM', 2],
  ['eastM', 2],
  ['heightM', 2],
  ['aboveGroundM', 2],
  ['indicatedKt', 1],
  ['trueKt', 1],
  ['climbMps', 2],
  ['headingDeg', 2],
  ['pitchDeg', 2],
  ['bankDeg', 2],
  ['rollRateDegS', 2],
  ['pitchRateDegS', 2],
  ['yawRateDegS', 2],
  ['attackDeg', 2],
  ['slipDeg', 2],
  ['load', 3],
  ['stallMarginDeg', 2],
  ['handPitch', 3],
  ['handRoll', 3],
  ['handYaw', 3],
  ['elevatorDeg', 2],
  ['aileronDeg', 2],
  ['rudderDeg', 2],
  ['throttle', 3],
  ['rpm', 0],
  ['flapsDeg', 1],
  ['wheelsDown', 0],
  ['windEastMps', 2],
  ['windSouthMps', 2],
  ['windUpMps', 2],
] as const;

export interface FlightEvent {
  timeS: number;
  kind: 'start' | 'help' | 'mark' | 'touchdown' | 'end';
  text: string;
}

export interface FlightFile {
  format: 'skyrenity-flight';
  version: 1;
  aircraft: string;
  massKg: number;
  /** Help for the pilot at the end; changes on the way are events. */
  help: string;
  /** North and east are counted from here. */
  origin: { latDeg: number; lonDeg: number };
  perSecond: number;
  events: FlightEvent[];
  columns: string[];
  rows: number[][];
}

/**
 * Writes down a flight at a steady pace. It keeps the latest part and forgets the oldest, so it can
 * always run and a flight can be saved after something interesting has happened.
 */
export class FlightRecorder {
  private readonly width = COLUMNS.length;
  private readonly rows: Float64Array;
  private count = 0;
  private time = 0;
  private due = 0;
  private origin: Geo | null = null;
  private events: FlightEvent[] = [];
  private marks = 0;
  private aloft = false;

  constructor(
    readonly perSecond = 30,
    private readonly capacity = perSecond * 60 * 20,
  ) {
    this.rows = new Float64Array(this.capacity * this.width);
  }

  /** Call after each step of the model. */
  step(m: FlightModel, wish: Pick<Wishes, 'pitch' | 'roll' | 'yaw'>, dt: number): void {
    this.time += dt;
    const down = m.wheels.reduce((n, w) => n + (w.onGround ? 1 : 0), 0);
    if (down > 0 && this.aloft) {
      const sink = Math.max(0, -m.velocity.y);
      const kt = indicated(m.data, m.calibrated) / KNOT;
      this.note('touchdown', `${sink.toFixed(2)} m/s down at ${kt.toFixed(0)} kt`);
    }
    // A short hop on the runway is not a new landing.
    if (down > 0) this.aloft = false;
    else if (m.heightOverGround > 5) this.aloft = true;
    if (this.time < this.due) return;
    this.due = Math.max(this.due + 1 / this.perSecond, this.time);
    this.write(m, wish, down);
  }

  private write(
    m: FlightModel,
    wish: Pick<Wishes, 'pitch' | 'roll' | 'yaw'>,
    wheels: number,
  ): void {
    this.origin ??= { ...m.position };
    const o = this.origin;
    const p = m.position;
    const a = m.euler;
    const values = [
      this.time,
      (p.lat - o.lat) * EARTH_A,
      (p.lon - o.lon) * EARTH_A * Math.cos(o.lat),
      p.height,
      m.heightOverGround,
      indicated(m.data, m.calibrated) / KNOT,
      m.airspeed / KNOT,
      m.velocity.y,
      a.heading / DEG,
      a.pitch / DEG,
      a.bank / DEG,
      m.rates.x / DEG,
      m.rates.y / DEG,
      m.rates.z / DEG,
      // Standing still, the direction of the airflow means nothing.
      m.airspeed > 5 ? m.alpha / DEG : 0,
      m.airspeed > 5 ? m.beta / DEG : 0,
      m.loadFactor,
      m.airspeed > 5 ? m.wing.stallMargin / DEG : 0,
      wish.pitch,
      wish.roll,
      wish.yaw,
      m.elevator / DEG,
      (m.aileronLeft - m.aileronRight) / 2 / DEG,
      m.rudder / DEG,
      m.controls.throttle,
      ((m.propeller?.speed ?? 0) * 30) / Math.PI,
      m.flaps / DEG,
      wheels,
      m.wind.x,
      m.wind.z,
      m.wind.y,
    ];
    this.rows.set(values, (this.count % this.capacity) * this.width);
    this.count++;
  }

  note(kind: FlightEvent['kind'], text: string): void {
    this.events.push({ timeS: +this.time.toFixed(3), kind, text });
  }

  /** Marks this moment and returns its number. */
  mark(): number {
    this.marks++;
    this.note('mark', `Moment ${this.marks}`);
    return this.marks;
  }

  get seconds(): number {
    return Math.min(this.count, this.capacity) / this.perSecond;
  }

  file(aircraft: string, massKg: number, help: string): FlightFile {
    const kept = Math.min(this.count, this.capacity);
    const first = this.count - kept;
    const rows: number[][] = [];
    for (let n = 0; n < kept; n++) {
      const at = ((first + n) % this.capacity) * this.width;
      rows.push(COLUMNS.map(([, digits], c) => +this.rows[at + c]!.toFixed(digits)));
    }
    // What happened just before the oldest row still belongs to it.
    const from = (rows[0]?.[0] ?? 0) - 1 / this.perSecond;
    return {
      format: 'skyrenity-flight',
      version: 1,
      aircraft,
      massKg: Math.round(massKg),
      help,
      origin: {
        latDeg: +((this.origin?.lat ?? 0) / DEG).toFixed(6),
        lonDeg: +((this.origin?.lon ?? 0) / DEG).toFixed(6),
      },
      perSecond: this.perSecond,
      events: this.events.filter((e) => e.timeS >= from),
      columns: COLUMNS.map(([name]) => name),
      rows,
    };
  }
}
