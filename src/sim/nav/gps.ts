import { type Geo, LocalFrame, type Vec3 } from '../math/geo.ts';
import type { AirportSpot, Spot, StationList, Vor } from './stations.ts';
import { geoOf, NM, wayTo } from './waves.ts';

/** Somewhere to fly to. */
export interface Place {
  id: string;
  name: string;
  at: Spot;
  kind: 'airport' | 'vor';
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

/** Radius of a turn of three degrees a second for each m/s of speed, m. */
const WIDE = 60 / Math.PI;
/** A turn never begins earlier than this many seconds before a place. */
const EARLY = 60;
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

  /** Straight from here to a place. One of the plan goes on with the plan from there. */
  direct(place: Place): void {
    const known = this.plan.findIndex((p) => p.id === place.id && p.kind === place.kind);
    if (known < 0) this.plan.splice(0, Infinity, place);
    this.index = Math.max(0, known);
    this.from = { ...this.here };
    this.measure();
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
    if (flown) this.from = { ...this.here };
    this.measure();
  }

  clear(): void {
    this.plan.length = this.index = 0;
    this.leg = this.from = null;
  }

  step(at: Geo, velocity: Vec3): void {
    Object.assign(this.here, at);
    this.speed = Math.hypot(velocity.x, velocity.z);
    // Standing still it does not know which way it faces.
    if (this.speed > 1.5) this.track = Math.atan2(velocity.x, -velocity.z);
    this.measure();
    if (this.leg && this.turnsNow(this.leg)) {
      this.from = geoOf(this.leg.to.at);
      this.index++;
      this.measure();
    }
  }

  private turnsNow(leg: Leg): boolean {
    const next = this.plan[this.index + 1];
    if (!next) return false;
    if (leg.passed) return true;
    const here = geoOf(leg.to.at);
    const after = wayTo(here, geoOf(next.at)).bearing;
    const along = leg.nm * NM * Math.cos(leg.bearing - leg.course);
    return along < Math.max(150, turnLead(this.speed, after - leg.course));
  }

  private measure(): void {
    const to = this.plan[this.index];
    if (!to || !this.from) {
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
