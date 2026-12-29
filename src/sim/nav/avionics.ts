import { DEG, type Geo } from '../math/geo.ts';
import type { FlightModel } from '../flight/model.ts';
import type { Systems } from '../systems/systems.ts';
import { Autopilot, type Sensed } from './autopilot.ts';
import { Gps } from './gps.ts';
import { CourseIndicator } from './indicator.ts';
import { Receiver } from './receiver.ts';
import { type Ils, NO_STATIONS, type StationList } from './stations.ts';
import { geoOf, NM, wayTo } from './waves.ts';

/** Bank and pitch, rad. */
export interface Attitude {
  bank: number;
  pitch: number;
}

export type Transponder = 'off' | 'standby' | 'on' | 'altitude';
/** Lowest and highest frequency of each kind of radio, kHz, and the space between two channels. */
export const BANDS = {
  nav: { from: 108_000, to: 117_950, step: 50 },
  com: { from: 118_000, to: 135_975, step: 25 },
} as const;

/** Radios, their needles, the distance reader and the autopilot. */
export class Avionics {
  stations: StationList = NO_STATIONS;
  readonly nav = [new Receiver(115_800, NO_STATIONS), new Receiver(113_900, NO_STATIONS)] as const;
  readonly com: [number, number] = [119_000, 122_800];
  readonly indicators = [new CourseIndicator(), new CourseIndicator()] as const;
  readonly autopilot = new Autopilot();
  readonly gps = new Gps();
  /** What leads the first course indicator, and with it the autopilot. */
  source: 'nav' | 'gps' = 'nav';
  gpsOn = true;
  /** A portable unit runs on without the aircraft. */
  gpsOwnBattery = false;
  readonly transponder = { mode: 'standby' as Transponder, code: [1, 2, 0, 0], ident: 0 };
  /** Which radio the distance reader listens to; `off` is dark. */
  dme: 'off' | 0 | 1 = 0;
  /** Distance, nautical miles, and how fast it changes, knots; null without an answer. */
  distance: { nm: number; kt: number } | null = null;
  /** The needle to the station of the second radio, against the nose, rad. Silent, it lies to the right. */
  pointer = Math.PI / 2;
  private before: number | null = null;
  private heard = 0;
  private time = 0;
  /** Current that the transponder gets, 0 to 1. */
  private fed = 1;

  use(stations: StationList): void {
    this.stations = stations;
    for (const r of this.nav) r.use(stations);
  }

  /** As a pilot leaves them: nothing engaged. In a dark aircraft the GPS was off as well. */
  reset(dark = false): void {
    this.autopilot.off();
    this.distance = this.before = null;
    this.transponder.ident = 0;
    this.gps.reset(dark);
    this.source = 'nav';
  }

  /** What the autopilot sees: the instruments, right or wrong. `feet` is the height on them. */
  sensed(model: FlightModel, systems: Systems, altitudeFt: number): Sensed {
    const { euler, velocity } = model;
    const { error } = systems.gyros;
    const [first] = this.indicators;
    return {
      bank: euler.bank + error.bank,
      pitch: euler.pitch + error.pitch,
      heading: euler.heading + error.heading,
      altitudeFt,
      climb: velocity.y,
      speed: model.airspeed,
      course: first.course,
      needle: first.needle,
      good: first.good,
      glide: first.glide,
      glideGood: first.glideGood,
      beam: this.source === 'nav' && this.nav[0].signal.station?.kind === 'ils',
    };
  }

  /** Bank and pitch that the servos bring about, true angles, or null while they are off. */
  steer(model: FlightModel, systems: Systems, altitudeFt: number, dt: number): Attitude | null {
    const { autopilot } = this;
    if (!autopilot.on) return null;
    const stands = model.wheels.some((w) => w.onGround);
    const dead = systems.electrical.at('autopilot') < 0.5;
    if (stands || dead || Math.abs(model.euler.bank) > 1.1) {
      autopilot.off();
      const why = dead ? ': it has no current' : ': it cannot hold the aircraft';
      autopilot.news.push(`Autopilot off${stands ? '' : why}`);
      return null;
    }
    const goal = autopilot.step(this.sensed(model, systems, altitudeFt), dt);
    if (!goal) return null;
    const { error } = systems.gyros;
    return { bank: goal.bank - error.bank, pitch: goal.pitch - error.pitch };
  }

  /** The direction gyro is what everything on the panel steers by. */
  step(model: FlightModel, systems: Systems, dt: number): void {
    const { panel, electrical, gyros } = systems;
    systems.piloted = this.autopilot.on;
    this.time += dt;
    // The starter takes the voltage away from the radios.
    const fed = (c: 'radio1' | 'radio2' | 'radio3' | 'radio4') =>
      panel.starter ? 0 : electrical.at(c);
    const ground = (p: Geo) => model.world.groundHeight(p);
    this.gpsOn = this.gpsOwnBattery || electrical.at('radio5') > 0.4;
    this.gps.deaf = systems.failures.has('gps');
    this.gps.step(model.position, model.velocity, this.gpsOn, dt);
    this.nav.forEach((r, k) => {
      r.update(model.position, ground, fed(k ? 'radio2' : 'radio1'), dt);
      if (k === 0 && this.source === 'gps') this.lead(gyros.field.declination, dt);
      else this.indicators[k]!.update(r.signal, dt);
    });
    this.transponder.ident = Math.max(0, this.transponder.ident - dt);
    this.fed = fed('radio4');
    this.measure(fed('radio3'), dt);
    const second = this.nav[1].signal;
    const { station } = second;
    let goal = Math.PI / 2;
    if (station?.kind === 'vor' && this.indicators[1].good) {
      const heading = model.euler.heading + gyros.error.heading;
      goal = second.radial + Math.PI - heading;
    }
    const off = goal - this.pointer;
    const way = dt <= 0 ? 1 : 1 - Math.exp(-dt / 0.5);
    this.pointer += Math.atan2(Math.sin(off), Math.cos(off)) * way;
  }

  /** The first course indicator shows the leg of the plan: a full needle is one nautical mile. */
  private lead(declination: number, dt: number): void {
    const [first] = this.indicators;
    const { leg } = this.gps;
    const good = this.gpsOn && leg !== null;
    if (good) first.course = leg.course - declination;
    first.show(good ? -leg.cross : 0, good ? (leg.passed ? -1 : 1) : 0, good, dt);
  }

  private measure(power: number, dt: number): void {
    const nm = this.dme === 'off' || power < 0.4 ? null : this.nav[this.dme].signal.dmeNm;
    if (nm === null) {
      this.distance = this.before = null;
      this.heard = 0;
      return;
    }
    this.heard += dt;
    const kt = this.distance?.kt ?? 0;
    // It needs a while until it knows how fast the distance shrinks.
    const now = this.before === null || dt <= 0 ? 0 : (Math.abs(nm - this.before) / dt) * 3600;
    this.before = nm;
    this.distance = {
      nm,
      kt: kt + (Math.min(600, now) - kt) * (1 - Math.exp(-dt / Math.min(4, 0.3 + this.heard))),
    };
  }

  /** A question of the radar on the ground, every few seconds: the small lamp blinks. */
  get answers(): boolean {
    const { mode, ident } = this.transponder;
    if (this.fed < 0.4 || (mode !== 'on' && mode !== 'altitude')) return false;
    return ident > 0 || this.time % 4.8 < 0.18;
  }

  /** The landing system that lies ahead of an aircraft on its way in. `heading` is true. */
  ahead(p: Geo, heading: number): Ils | null {
    const fits = this.stations.ils.flatMap((ils) => {
      const way = wayTo(geoOf(ils.at), p);
      const off = way.bearing - (ils.course + 180) * DEG;
      const side = Math.abs(way.over * Math.sin(off));
      const before = Math.cos(off) > 0.9 && Math.cos(ils.course * DEG - heading) > 0.85;
      return before && way.over < 14 * NM && side < 3000 ? [{ ils, side }] : [];
    });
    // Of parallel runways the one whose line is closer.
    return fits.toSorted((a, b) => a.side - b.side)[0]?.ils ?? null;
  }

  /** Tunes a landing system and sets its course, in the way of the panel: magnetic. */
  setUp(ils: Ils, declination: number, k: 0 | 1 = 0): void {
    if (k === 0) this.source = 'nav';
    this.nav[k].tune(ils.khz);
    this.indicators[k].course = ils.course * DEG - declination;
  }
}
