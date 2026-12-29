import { CARDINAL_LANDING } from '../data/aircraft/cessna-177b-landing.ts';
import type { Landed } from '../game/flight-watch.ts';
import { scoreLanding } from '../game/landing.ts';
import { aimOf, angleTo, onStrip, pathAbove, type Strip } from '../game/runways.ts';
import type { FlightModel } from '../sim/flight/model.ts';
import { DEG } from '../sim/math/geo.ts';
import type { Avionics } from '../sim/nav/avionics.ts';
import type { Instruments } from '../sim/systems/instruments.ts';
import type { Systems } from '../sim/systems/systems.ts';

const FT = 0.3048;
const KNOT = 0.514444;
const STALLED = 4.3 * DEG;
/** Kilograms in a gallon of aviation fuel. */
export const GALLON = 2.7216;

export interface Watched {
  model: FlightModel;
  systems: Systems;
  avionics: Avionics;
  instruments: Instruments;
  landings: readonly Landed[];
  /** Seconds since the wheels touched, for a landing that is still under way as well. */
  sinceTouch: number | null;
  /** What stands on the display. */
  gauge: { speedKt: number; altitudeFt: number; headingDeg: number; climbFpm: number };
  /** Position of the power lever, 0 to 1, and how hard the brakes are held. */
  power: number;
  brake: number;
  propeller: number;
  cowl: number;
  /** Runway of the lesson. */
  strip: Strip | null;
  /** In the cockpit; close to a dial; how far the view is turned to the side, rad. */
  inside: boolean;
  leaning: boolean;
  look: number;
  /** The place with the sign stands in the middle of the picture. */
  seen: boolean;
}

const near = (deg: number) => (((((deg % 360) + 540) % 360) + 360) % 360) - 180;

/** Turns a flight into the numbers that the rules of a lesson look at. */
export class LessonWatch {
  /** All turns added up, degrees, right positive. */
  private turned = 0;
  private last = NaN;
  private readonly wet = { liquid: 0, spreadK: 0 };

  measure(w: Watched): Record<string, number> {
    const { model: m, gauge, avionics, strip } = w;
    const { bank, pitch, heading } = m.euler;
    if (!Number.isNaN(this.last)) this.turned += angleTo(this.last, heading) / DEG;
    this.last = heading;
    m.world.moisture(m.position, m.time, this.wet);
    const [nav] = avionics.nav;
    const [needle] = avionics.indicators;
    const down = m.wheels.some((x) => x.onGround);
    const standing = Math.max(...m.data.wheels.map((x) => x.at.z)) - m.mass.cg.z - 0.05;
    const out: Record<string, number> = {
      speedKt: gauge.speedKt,
      heightFt: gauge.altitudeFt,
      headingDeg: gauge.headingDeg,
      climbFpm: gauge.climbFpm,
      aglFt: Math.max(0, m.heightOverGround - standing) / FT,
      bankDeg: bank / DEG,
      pitchDeg: pitch / DEG,
      turnDeg: this.turned,
      power: w.power * 100,
      brake: w.brake,
      propeller: w.propeller,
      cowl: w.cowl,
      rpm: w.instruments.readings.rpm,
      intake: w.instruments.readings.manifoldInHg,
      flapsDeg: m.flaps / DEG,
      groundKt: Math.hypot(m.velocity.x, m.velocity.z) / KNOT,
      down: +down,
      // This wing does not break off: close to its largest angle it sinks away, and the nose drops.
      stall: +(!down && m.wing.stallMargin < STALLED && gauge.climbFpm < -250),
      cloud: +(this.wet.liquid > 0.05),
      inside: +w.inside,
      leaning: +w.leaning,
      lookDeg: near(w.look / DEG),
      seen: +w.seen,
      navMhz: nav.frequency / 1000,
      landed: w.landings.length,
      fuelGal: (w.systems.fuel.leftKg + w.systems.fuel.rightKg) / GALLON,
    };
    if (needle.good) {
      Object.assign(out, { needle: needle.needle, toFrom: needle.to });
      out['beamOff'] = near(gauge.headingDeg - needle.course / DEG);
      if (needle.glideGood) out['glide'] = needle.glide;
    }
    if (avionics.distance) out['dmeNm'] = avionics.distance.nm;
    if (strip) {
      const at = onStrip(strip, m.position);
      Object.assign(out, {
        pastFt: at.past / FT,
        sideFt: at.side / FT,
        courseOff: angleTo(strip.course, heading) / DEG,
        // Where it moves counts, in wind the nose points somewhere else.
        trackOff: angleTo(strip.course, Math.atan2(m.velocity.x, -m.velocity.z)) / DEG,
        // Behind the aiming point there is no path any more.
        pathFt: at.past < 0 ? (at.above - standing - pathAbove(at.past, strip.length)) / FT : 0,
      });
    }
    if (w.sinceTouch !== null) out['sinceTouch'] = w.sinceTouch;
    const last = w.landings.at(-1)?.landing;
    if (last) {
      out['onRunway'] = +(
        !strip ||
        (last.airport === strip.airport && last.runway === strip.name && !last.left)
      );
      out['onField'] = +(!strip || last.airport === strip.airport);
      Object.assign(out, { sinkFpm: (last.sink / FT) * 60, crabDeg: last.crab });
      out['onAny'] = +(last.runway !== null && !last.left);
      out['points'] = scoreLanding(last, CARDINAL_LANDING)?.total ?? 0;
      out['touchSideFt'] = last.side / FT;
      if (strip) out['markFt'] = (last.past - aimOf(strip.length)) / FT;
    }
    return out;
  }
}
