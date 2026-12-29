import { type Geo, LocalFrame, type Vec3 } from '../math/geo.ts';
import type { AirportSpot, Spot, StationList, Vor } from './stations.ts';
import { geoOf, NM, wayTo } from './waves.ts';

/** Somewhere to fly to. */
export interface Place {
  id: string;
  name: string;
  at: Spot;
  /** A point is only a spot on the map. */
  kind: 'airport' | 'vor' | 'point';
}

/** How the flight stands against the leg that is flown now. Directions are true, rad. */
export interface Leg {
  to: Place;
  nm: number;
  /** Straight to the place, and along the leg. */
  bearing: number;
  course: number;
  /** Distance beside the leg, nautical miles, right positive. */
  cross: number;
  /** Seconds until it is reached, or null while nothing gets closer. */
  seconds: number | null;
  /** The place lies behind. */
  passed: boolean;
}

/** What comes at the place ahead, told a little earlier. Directions are true, rad. */
export interface Alert {
  /** Where the way goes on, or null when the plan ends at `at`. */
  to: Place | null;
  at: Place;
  course: number;
  /** Change of course, right positive. */
  turn: number;
  /** Seconds until the turn begins, or null once it has begun. */
  seconds: number | null;
}

/** Radius of a turn of three degrees a second for each m/s of speed, m. */
const WIDE = 60 / Math.PI;
/** A turn never begins earlier than this many seconds before a place. */
const EARLY = 60;
/** An alert comes this many seconds before a turn, and stays until the new course is this close, rad. */
const WARNS = 20;
const ROUND = 12 * (Math.PI / 180);
/** Seconds of listening until each satellite is heard, and how many it takes to find a position. */
const HEARD = [3, 6, 11, 18, 22, 27, 33, 41] as const;
export const NEEDED = 4;
/** After a short break, s, it still knows where the satellites are and is this much faster. */
const BREAK = 60;
const FASTER = 5;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** How long before a place the turn onto the next leg begins, m. `turn` is the change of course, rad. */
export function turnLead(speed: number, turn: number): number {
  const half = Math.min(Math.abs(wrap(turn)), 3) / 2;
  return Math.min(speed * WIDE * Math.tan(half), speed * EARLY);
}

/** Satellite navigation: where the aircraft is, and the way along a plan of places. */
export class Gps {
  readonly plan: Place[] = [];
  /** Number of the place in the plan that is flown to. */
  index = 0;
  leg: Leg | null = null;
  /** Way over the ground: direction (true, rad) and speed, m/s. */
  track = 0;
  speed = 0;
  readonly here: Geo = { lat: 0, lon: 0, height: 0 };
  /** Where the leg that is flown now began. */
  from: Geo | null = null;
  alert: Alert | null = null;
  /** Its antenna is broken: too few satellites are heard. */
  deaf = false;
  /** Seconds that it has listened for satellites, and that it was off before. */
  private listened = Infinity;
  private asleep = 0;
  private turning = 0;

  /** How well each satellite is heard, 0 to 1. */
  get signals(): number[] {
    return HEARD.map((s) => Math.max(0, Math.min(1, 1 + (this.listened - s) / 4)));
  }

  get satellites(): number {
    return HEARD.filter((s) => s <= this.listened).length;
  }

  /** It knows where it is. */
  get found(): boolean {
    return this.satellites >= NEEDED;
  }

  /** Ready at once, or as after a night without current. */
  reset(dark: boolean): void {
    this.clear();
    this.listened = dark ? 0 : Infinity;
    this.asleep = dark ? Infinity : 0;
  }

  /** Straight from here to a place. One of the plan goes on with the plan from there. */
  direct(place: Place): void {
    const known = this.plan.findIndex((p) => p.id === place.id && p.kind === place.kind);
    if (known < 0) this.plan.splice(0, Infinity, place);
    this.index = Math.max(0, known);
    this.begin();
  }

  /** Puts a place at the end. The first one is flown to at once. */
  add(place: Place): void {
    const last = this.plan.at(-1);
    if (last?.id === place.id && last.kind === place.kind) return;
    this.plan.push(place);
    if (this.plan.length === 1) this.direct(place);
  }

  remove(index: number): void {
    const flown = index === this.index;
    this.plan.splice(index, 1);
    if (index < this.index) this.index--;
    this.index = Math.min(this.index, Math.max(0, this.plan.length - 1));
    if (flown) this.begin();
    else this.measure();
  }

  /** A new leg from here, or from where it finds itself later. */
  private begin(): void {
    this.from = this.found ? { ...this.here } : null;
    this.alert = null;
    this.measure();
  }

  clear(): void {
    this.plan.length = this.index = 0;
    this.leg = this.from = this.alert = null;
  }

  /** `on` is whether it has current. */
  step(at: Geo, velocity: Vec3, on = true, dt = 0): void {
    this.listen(on, dt);
    if (!this.found) {
      this.leg = this.alert = null;
      this.speed = 0;
      return;
    }
    Object.assign(this.here, at);
    this.speed = Math.hypot(velocity.x, velocity.z);
    // Standing still it does not know which way it faces.
    if (this.speed > 1.5) this.track = Math.atan2(velocity.x, -velocity.z);
    if (this.plan.length) this.from ??= { ...this.here };
    this.measure();
    if (this.leg) this.look(this.leg, dt);
  }

  private listen(on: boolean, dt: number): void {
    if (!on) {
      this.listened = 0;
      this.asleep += dt;
      return;
    }
    this.listened += dt * (this.asleep > BREAK ? 1 : FASTER);
    if (this.deaf) this.listened = Math.min(this.listened, HEARD[1]);
    if (this.found) this.asleep = 0;
  }

  /** Looks ahead to the end of the leg: tells about it, and goes on with the next one in time. */
  private look(leg: Leg, dt: number): void {
    const next = this.plan[this.index + 1] ?? null;
    const course = next ? wayTo(geoOf(leg.to.at), geoOf(next.at)).bearing : leg.course;
    const turn = wrap(course - leg.course);
    const along = leg.nm * NM * Math.cos(leg.bearing - leg.course);
    const left = along - (next ? Math.max(150, turnLead(this.speed, turn)) : 0);
    if (next && (leg.passed || left < 0)) {
      this.from = geoOf(leg.to.at);
      this.index++;
      this.measure();
      this.alert = { to: next, at: leg.to, course, turn, seconds: null };
      this.turning = 0;
      return;
    }
    if (this.alert?.seconds === null) {
      // A turn that has begun is told until it is flown, or clearly is not.
      this.turning += dt;
      const flown = Math.abs(wrap(this.track - this.alert.course)) < ROUND;
      if (this.turning < 5 || (!flown && this.turning < 45)) return;
    }
    const closing = this.speed * Math.cos(this.track - leg.course);
    const seconds = closing > 3 ? left / closing : Infinity;
    const soon = !leg.passed && seconds < WARNS;
    this.alert = soon ? { to: next, at: leg.to, course, turn, seconds } : null;
  }

  private measure(): void {
    const to = this.plan[this.index];
    if (!to || !this.from || !this.found) {
      this.leg = null;
      return;
    }
    // Seen from the place itself: x east, z south.
    const frame = new LocalFrame({ ...geoOf(to.at), height: 0 });
    const flat = (p: Geo) => frame.toLocal({ ...p, height: 0 });
    const [here, from] = [flat(this.here), flat(this.from)];
    const over = Math.hypot(here.x, here.z);
    const long = Math.hypot(from.x, from.z);
    const bearing = Math.atan2(-here.x, here.z);
    const course = long > 50 ? Math.atan2(-from.x, from.z) : bearing;
    const [s, c] = [Math.sin(course), Math.cos(course)];
    const closing = this.speed * Math.cos(this.track - bearing);
    this.leg = {
      to,
      nm: over / NM,
      bearing,
      course,
      cross: (here.x * c + here.z * s) / NM,
      seconds: closing > 3 ? over / closing : null,
      passed: here.x * s - here.z * c > 0,
    };
  }
}

/** Everything that a pilot can fly to in a region. */
export function placesOf(list: StationList): Place[] {
  const airport = ({ id, name, at }: AirportSpot): Place => ({ id, name, at, kind: 'airport' });
  const vor = ({ id, name, at }: Vor): Place => ({ id, name, at, kind: 'vor' });
  return [...list.airports.map(airport), ...list.vors.map(vor)];
}
