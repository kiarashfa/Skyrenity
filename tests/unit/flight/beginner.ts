import { approachTo, STRIPS } from '../../../src/app/flight-plan.ts';
import type { Start } from '../../../src/app/start-places.ts';
import { AIRCRAFT, LOAD } from '../../../src/app/starts.ts';
import { CARDINAL_LANDING } from '../../../src/data/aircraft/cessna-177b-landing.ts';
import { FlightWatch, type Landed } from '../../../src/game/flight-watch.ts';
import { onStrip } from '../../../src/game/runways.ts';
import { flatWorld } from '../../../src/sim/flight/air.ts';
import { Assist, noWishes, settleInAir } from '../../../src/sim/flight/assist.ts';
import { HELP, type HelpLevel } from '../../../src/sim/flight/help.ts';
import { FlightModel } from '../../../src/sim/flight/model.ts';
import { DEG } from '../../../src/sim/math/geo.ts';
import { play } from './player.ts';
import { FT, STEP } from './pilot.ts';

const limit = (v: number, most: number) => Math.max(-most, Math.min(most, v));

export interface Habits {
  help: HelpLevel;
  /** Height at which the power goes, ft. */
  flareFt: number;
  /** How far the nose is raised for the touch, degrees. */
  nose: number;
  /** Power more or less than needed on the way down, 0 to 1. */
  power: number;
  /** Aims this far beside the line, m. */
  beside: number;
  /** Gives full power again after the touch. */
  again: boolean;
  /** Wind toward east and south, m/s. */
  wind: { x: number; z: number };
}

const USUAL: Habits = {
  ...{ help: 'assisted', flareFt: 15, nose: 4, power: 0, beside: 0, again: false },
  wind: { x: 0, z: 0 },
};

/**
 * Somebody who has never flown and does what the handbook says, no more: hands off down the path,
 * power away over the runway, then short taps until the nose is just above the horizon, waiting, and
 * the brakes. Bad habits can be added.
 */
export function beginner(
  airport: string,
  runway: string,
  habits: Partial<Habits> = {},
  at?: Start,
) {
  const h = { ...USUAL, ...habits };
  const strip = STRIPS.find((s) => s.airport === airport && s.name === runway)!;
  const start = at ?? approachTo(strip, 1500);
  const world = flatWorld({
    height: strip.threshold.height,
    wind: (_p, _t, out) => {
      Object.assign(out, { x: h.wind.x, y: 0, z: h.wind.z });
    },
  });
  const model = new FlightModel(AIRCRAFT, world, LOAD);
  const { heading, flying } = start;
  const { calibrated, climb, flaps } = flying!;
  model.place(start.at, { heading, pitch: 0, bank: 0 }, calibrated * 1.03, climb, 2300);
  const assist = new Assist();
  assist.help = HELP[h.help];
  const wish = { ...noWishes(), flaps };
  let throttle = Math.max(0, settleInAir(model, assist, flying!) + h.power);
  const landed: Landed[] = [];
  const most = { kg: AIRCRAFT.mass.maxKg, flaps: AIRCRAFT.controls.flapsMax };
  const watch = new FlightWatch(
    [...STRIPS],
    CARDINAL_LANDING,
    most,
    () => h.help,
    (l) => landed.push(l),
  );
  let [slow, edge, next] = [0, 0, 0];
  play(model, assist, wish, 200, (t) => {
    watch.step(model, throttle, STEP);
    const height = (model.heightOverGround - 1.2) / FT;
    const on = onStrip(strip, model.position);
    const down = model.wheels.some((w) => w.onGround);
    const going = Math.hypot(model.velocity.x, model.velocity.z);
    if (model.struck || (down && going < 0.5) || (h.again && landed.length)) return false;
    if (!edge && on.past > 0) edge = height;
    if (h.again && slow && (down || throttle > 0.5)) {
      return { throttle: (throttle = Math.min(1, throttle + 0.45 * STEP)), pitch: 0.4 };
    }
    if (height < h.flareFt) {
      slow ||= t;
      throttle = Math.max(0, throttle - 0.45 * STEP);
    }
    // Taps of a quarter of a second, about one each second.
    if (slow && !down && t > next && model.euler.pitch < h.nose * DEG) next = t + 0.9;
    const pitch = next - t > 0.65 ? 1 : 0;
    // Left or right for a moment when the runway is not straight ahead.
    const track = Math.atan2(model.velocity.x, -model.velocity.z) - strip.course;
    const wrong = Math.atan2(Math.sin(track), Math.cos(track));
    const off = wrong + limit((on.side - h.beside) * 0.005, 0.12);
    const lean = limit(-1.6 * off, 0.16) - model.euler.bank;
    const roll = Math.abs(lean) > 2 * DEG ? Math.sign(lean) : 0;
    return { throttle, pitch, roll: down ? 0 : roll, brake: down ? 1 : 0 };
  });
  return { model, landed, watch, strip, edge, stop: onStrip(strip, model.position).past };
}
