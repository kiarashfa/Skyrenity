import { onStrip, pathAbove, type Strip } from '../../../src/game/runways.ts';
import type { LessonRun } from '../../../src/game/lesson.ts';
import type { Wishes } from '../../../src/sim/flight/assist.ts';
import type { FlightModel } from '../../../src/sim/flight/model.ts';
import { DEG, EARTH_A, type Geo } from '../../../src/sim/math/geo.ts';
import type { Avionics } from '../../../src/sim/nav/avionics.ts';
import { geoOf, wayTo } from '../../../src/sim/nav/waves.ts';

const FT = 0.3048;
const limit = (v: number, most = 1) => Math.max(-most, Math.min(most, v));
const swing = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** What a student tries to do now. Whatever is not named stays as it is. */
export interface Aim {
  /** Climb with the nose, ft/min; or a speed with the nose, kt; or a height with the nose, ft. */
  climb?: number;
  noseKt?: number;
  height?: number;
  /** Hands on the nose key itself. */
  pitch?: number;
  bank?: number;
  /** True heading, degrees. */
  heading?: number;
  /** To a place, or to the next ring or sign of the step. */
  to?: Geo | 'ring' | 'sign';
  /** Down to the runway of the lesson, with this speed. */
  path?: number;
  /** After the needles of the ILS. */
  needles?: boolean;
  power?: number;
  /** A speed with the power, kt. */
  powerKt?: number;
  flaps?: number;
  propeller?: number;
  cowl?: number;
  brake?: number;
  yaw?: number;
  /** Steering on the ground, true heading, degrees. */
  steer?: number;
  inside?: boolean;
  leaning?: boolean;
  look?: number;
  seen?: boolean;
  tune?: string;
}

export interface Seen {
  model: FlightModel;
  strip: Strip | null;
  declination: number;
  run: LessonRun;
}

/** Turns what a student wants into sticks and levers. The same hands fly in the real simulator. */
export class StudentHands {
  private sum = 0;

  constructor(private readonly s: Seen & { avionics: Avionics; wish: Wishes }) {}

  do(
    aim: Aim,
    m: Readonly<Record<string, number>>,
    dt: number,
  ): { pitch: number; roll: number; yaw: number; brake: number } {
    const { model, strip, declination, run, avionics, wish } = this.s;
    const a = model.euler;
    const v = Math.max(20, model.airspeed);
    let bank = aim.bank !== undefined ? aim.bank * DEG : 0;
    const track = Math.atan2(model.velocity.x, -model.velocity.z);
    let goal: number | undefined = aim.heading === undefined ? undefined : aim.heading * DEG;
    const place =
      aim.to === 'ring'
        ? run.rings[0]?.at
        : aim.to === 'sign'
          ? run.places.targets[run.n]?.at
          : aim.to;
    let climb = aim.climb;
    if (place) {
      const north = (place.lat - model.position.lat) * EARTH_A;
      const east = (place.lon - model.position.lon) * EARTH_A * Math.cos(place.lat);
      goal = Math.atan2(east, north) + swing(track, a.heading);
      if (aim.to === 'ring' && !model.wheels.some((w) => w.onGround)) {
        const far = Math.max(150, Math.hypot(north, east));
        climb = limit((((place.height - model.position.height) / far) * v * 60) / FT, 700);
      }
    }
    if (aim.path !== undefined && strip) {
      const on = onStrip(strip, model.position);
      goal = strip.course + limit(-on.side * 0.0035, 0.35) + swing(track, a.heading);
      const off = on.above - 1.2 - pathAbove(on.past, strip.length);
      if (aim.pitch === undefined) climb ??= limit(((-v * 0.0524 - off * 0.09) * 60) / FT, 1400);
    }
    if (aim.needles) {
      goal = avionics.indicators[0].course + declination + limit(m['needle']! * 0.35, 0.3);
      goal += swing(track, a.heading);
      climb =
        m['glide'] === undefined ? 0 : limit((-v * 0.0524 * 60) / FT + m['glide'] * 500, 1100);
    }
    if (goal !== undefined) bank = limit(swing(a.heading, goal) * 1.1, 25 * DEG);
    if (aim.height !== undefined) climb = limit((aim.height - m['heightFt']!) * 6, 600);
    let pitch = aim.pitch ?? 0;
    if (aim.noseKt !== undefined)
      climb = limit((m['speedKt']! - aim.noseKt) * 90 + m['climbFpm']!, 1500);
    if (climb !== undefined) {
      const more = ((climb - m['climbFpm']!) * FT) / 60 / v;
      pitch = limit(6 * more - 1.5 * model.rates.y);
    }
    const lean = bank - a.bank - 0.35 * model.rates.x;
    let yaw = aim.yaw ?? 0;
    if (aim.steer !== undefined)
      yaw = limit(6 * swing(a.heading, aim.steer * DEG) - 1.2 * model.rates.z);
    const keys = { pitch, roll: limit(4 * lean), yaw, brake: aim.brake ?? 0 };
    if (aim.power !== undefined) {
      const by = 0.45 * dt;
      wish.throttle += limit(aim.power - wish.throttle, by);
    } else if (aim.powerKt !== undefined) {
      const off = aim.powerKt - m['speedKt']!;
      this.sum = limit(this.sum + off * 0.0004, 0.6);
      wish.throttle = Math.max(0, Math.min(1, 0.35 + this.sum + off * 0.03));
    }
    if (aim.flaps !== undefined) wish.flaps = aim.flaps;
    if (aim.propeller !== undefined)
      wish.propeller += limit(aim.propeller - wish.propeller, 0.3 * dt);
    if (aim.cowl !== undefined) wish.cowlFlaps = aim.cowl;
    if (aim.tune) {
      const vor = avionics.stations.vors.find((x) => x.id === aim.tune)!;
      avionics.nav[0].tune(vor.khz);
      const { bearing } = wayTo(geoOf(vor.at), model.position);
      avionics.indicators[0].course = Math.round((bearing + Math.PI) / DEG - vor.variation) * DEG;
    }
    return keys;
  }
}
