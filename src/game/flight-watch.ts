import { type FlightModel, indicated } from '../sim/flight/model.ts';
import { DEG } from '../sim/math/geo.ts';
import { aimSpeed, type Landing, type LandingRules } from './landing.ts';
import { type Measures, shareOf } from './rules.ts';
import { angleTo, onStrip, pathAbove, type Strip, stripAhead } from './runways.ts';

const KNOT = 0.514444;
const G = 9.80665;
const NM = 1852;

/** One moment of an approach, seen from its runway. Meters, m/s, degrees; speed on the dial in kt. */
export interface Moment {
  t: number;
  past: number;
  side: number;
  above: number;
  kt: number;
  climb: number;
  power: number;
  turn: number;
  /** The nose above the horizon. */
  nose: number;
  flaps: number;
  down: boolean;
}

/** A landing with the way that led to it. The way is for the debrief only and is not kept. */
export interface Landed {
  landing: Landing;
  strip: Strip | null;
  way: Moment[];
}

/** Pause between two moments of the way, s, and the longest way that is remembered. */
const EACH = 0.25;
const MOST = 720;
/** From this way before the threshold on, a moment belongs to the approach. */
const FAR = 2.2 * NM;
/** Slower than this one taxis, m/s. */
const TAXI = 9;
/** Higher than this it is no bounce but a new flight, m. */
const AWAY = 12;

/** Sums of a flight, for the logbook. */
export interface Sums {
  /** Seconds since the start, and in the air. */
  seconds: number;
  aloft: number;
  meters: number;
  /** Highest above the sea, m, and fastest over the ground, m/s. */
  highest: number;
  fastest: number;
}

/** Follows a flight from the first step on: adds it up, and measures every landing. */
export class FlightWatch {
  sums: Sums = { seconds: 0, aloft: 0, meters: 0, highest: 0, fastest: 0 };
  readonly landings: Landed[] = [];
  private way: Moment[] = [];
  private due = 0;
  private strip: Strip | null = null;
  private flew = false;
  private edgeKt: number | null = null;
  private now: Landed | null = null;
  /** The last touch, also while it still rolls, and the second of the flight in which it came. */
  private last: Landed | null = null;
  /** Seconds since the wheels left the ground again. */
  private off = 0;
  private hop = 0;
  private counted = false;

  constructor(
    private readonly strips: readonly Strip[],
    private readonly rules: LandingRules,
    /** Largest weight, kg, and largest angle of the flaps, rad. */
    private readonly most: { kg: number; flaps: number },
    private readonly help: () => string,
    /** A landing is over: the aircraft taxis, or it has taken off again. */
    private readonly onLanded: (l: Landed) => void,
  ) {}

  reset(): void {
    this.sums = { seconds: 0, aloft: 0, meters: 0, highest: 0, fastest: 0 };
    this.landings.length = 0;
    this.way = [];
    this.due = this.off = this.hop = 0;
    this.strip = this.now = this.last = this.edgeKt = null;
    this.flew = this.counted = false;
  }

  /** Somebody has put the aircraft back into the air: what it was doing does not count any more. */
  lift(): void {
    this.way = [];
    this.strip = this.now = this.last = this.edgeKt = null;
    this.flew = true;
  }

  /** The landing under way or just done, and the seconds since the wheels touched. */
  get touched(): { landed: Landed; since: number } | null {
    const { last } = this;
    return last && { landed: last, since: this.sums.seconds - last.landing.t };
  }

  /** Call after each step of the model; `power` is the lever, 0 to 1. */
  step(m: FlightModel, power: number, dt: number): void {
    const { sums } = this;
    const over = Math.hypot(m.velocity.x, m.velocity.z);
    const down = m.wheels.some((w) => w.onGround);
    sums.seconds += dt;
    if (!down) sums.aloft += dt;
    sums.meters += over * dt;
    sums.highest = Math.max(sums.highest, m.position.height);
    sums.fastest = Math.max(sums.fastest, over);
    if (!down && m.heightOverGround > 5) this.flew = true;
    if (!down && !this.now && m.heightOverGround > 30) this.last = null;
    if (this.now) this.roll(m, down, over, dt);
    else if (down && this.flew) this.touch(m, over);
    if (sums.seconds >= this.due) {
      this.due = sums.seconds + EACH;
      this.look(m, power, down);
    }
  }

  private kt(m: FlightModel): number {
    return indicated(m.data, m.calibrated) / KNOT;
  }

  private look(m: FlightModel, power: number, down: boolean): void {
    const v = m.velocity;
    if (!this.now) {
      // High up nobody is landing yet.
      const track = Math.atan2(v.x, -v.z);
      const strip = m.heightOverGround < 600 ? stripAhead(this.strips, m.position, track) : null;
      if (strip !== this.strip) {
        this.strip = strip;
        this.way = [];
        this.edgeKt = null;
      }
    }
    const { strip } = this;
    if (!strip) return;
    const at = onStrip(strip, m.position);
    if (at.past < -FAR) return;
    // Where the last part begins: at the threshold, or at 50 ft when that comes first.
    if (this.edgeKt === null && (at.past >= 0 || at.above < 15.2 + 1.2)) this.edgeKt = this.kt(m);
    this.way.push({
      t: this.sums.seconds,
      ...at,
      kt: this.kt(m),
      climb: v.y,
      power,
      turn: m.euler.heading / DEG,
      nose: m.euler.pitch / DEG,
      flaps: m.flaps / DEG,
      down,
    });
    if (this.way.length > MOST) this.way.shift();
  }

  /** Force on the seat, in units of weight. */
  private load(m: FlightModel): number {
    return -m.sums.fz / (m.mass.kg * G);
  }

  private touch(m: FlightModel, over: number): void {
    const v = m.velocity;
    const track = Math.atan2(v.x, -v.z);
    // The last look was up to a quarter of a second ago; a turn close to the ground may change it.
    const strip = stripAhead(this.strips, m.position, track);
    const at = strip && onStrip(strip, m.position);
    const inside = !!at && Math.abs(at.side) < strip.width / 2 + 2 && at.past > -400;
    const course = strip?.course ?? track;
    const wind = { along: 0, across: 0 };
    // The wind blows toward x and z; from ahead is positive.
    wind.along = -(m.wind.x * Math.sin(course) - m.wind.z * Math.cos(course)) / KNOT;
    wind.across = (m.wind.x * Math.cos(course) + m.wind.z * Math.sin(course)) / KNOT;
    const kt = this.kt(m);
    const flapShare = Math.min(1, m.flaps / this.most.flaps);
    const aimKt = aimSpeed(this.rules, m.mass.kg / this.most.kg, flapShare, wind.along);
    const crab = over > 3 ? angleTo(track, m.euler.heading) / DEG : 0;
    const landing: Landing = {
      t: this.sums.seconds,
      airport: inside ? strip.airport : null,
      runway: inside ? strip.name : null,
      length: strip?.length ?? 0,
      width: strip?.width ?? 0,
      sink: Math.max(0, -v.y),
      load: 1,
      past: at?.past ?? 0,
      side: at?.side ?? 0,
      crab,
      drift: Math.abs(Math.sin(angleTo(course, track))) * over,
      pitch: m.euler.pitch / DEG,
      edgeKt: this.edgeKt ?? kt,
      touchKt: kt,
      aimKt,
      flaps: m.flaps / DEG,
      headwindKt: wind.along,
      crosswindKt: Math.abs(wind.across),
      ...{ bounces: 0, bounce: 0, wander: Math.abs(at?.side ?? 0), left: false, go: false },
      steady: this.steadiness(strip, aimKt),
      help: this.help(),
    };
    this.off = this.hop = 0;
    this.counted = false;
    this.now = this.last = { landing, strip: inside ? strip : null, way: this.way };
  }

  private steadiness(strip: Strip | null, aimKt: number): Landing['steady'] {
    const { steady } = this.rules;
    const low = this.way.filter((w) => w.above < 152 && w.past < 0);
    if (!strip || low.length < 20) return { speed: 0, path: 0, setup: 0 };
    const seen: Measures[] = low.map((w) => ({
      fast: w.kt - aimKt,
      high: w.above - pathAbove(w.past, strip.length),
      sink: -w.climb,
      flaps: w.flaps,
    }));
    return {
      speed: shareOf(steady.speed, seen),
      path: shareOf(steady.path, seen),
      setup: shareOf(steady.setup, seen),
    };
  }

  /** From the first touch until it taxis or flies again. */
  private roll(m: FlightModel, down: boolean, over: number, dt: number): void {
    const { landing: l, strip } = this.now!;
    l.load = Math.max(l.load, this.load(m));
    if (down) {
      if (this.off > 0.12 && this.hop > 0.05) l.sink = Math.max(l.sink, -m.velocity.y);
      this.off = this.hop = 0;
      this.counted = false;
    } else {
      this.off += dt;
      this.hop = Math.max(this.hop, m.heightOverGround - this.standing(m));
      // Wheels that lose the ground for a moment on a bump are no bounce.
      if (this.off > 0.25 && this.hop > 0.12) {
        if (!this.counted) l.bounces++;
        this.counted = true;
        l.bounce = Math.max(l.bounce, this.hop);
      }
      if (this.hop > AWAY) {
        // The last hop was the takeoff.
        l.bounces--;
        if (!l.bounces) l.bounce = 0;
        l.go = true;
        return this.finish(true);
      }
    }
    if (strip && down) {
      const at = onStrip(strip, m.position);
      l.wander = Math.max(l.wander, Math.abs(at.side));
      if (Math.abs(at.side) > strip.width / 2 + 1 || at.past > strip.length + 20) l.left = true;
    }
    if (down && over < TAXI) this.finish(false);
  }

  /** Height of the center of mass when all wheels stand. */
  private standing(m: FlightModel): number {
    return Math.max(...m.data.wheels.map((w) => w.at.z)) - m.mass.cg.z - 0.05;
  }

  private finish(aloft: boolean): void {
    const landed = { ...this.now!, way: this.way };
    this.now = null;
    this.way = [];
    this.edgeKt = null;
    this.strip = null;
    this.flew = aloft;
    this.landings.push(landed);
    this.onLanded(landed);
  }

  /** The flight ended while a landing was under way, for example in the water. */
  stop(): void {
    this.now = null;
  }
}
