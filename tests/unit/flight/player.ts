import { AIRCRAFT, LOAD, STARTS } from '../../../src/app/starts.ts';
import { Assist, noWishes, settleInAir, type Wishes } from '../../../src/sim/flight/assist.ts';
import { type Help, HELP } from '../../../src/sim/flight/help.ts';
import { flatWorld } from '../../../src/sim/flight/air.ts';
import { FlightModel } from '../../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../../src/sim/math/geo.ts';
import { STEP } from './pilot.ts';

/** Someone with a keyboard: `keys` says each moment what is held down. */
export function play(
  model: FlightModel,
  assist: Assist,
  wish: Wishes,
  seconds: number,
  keys: (t: number) => Partial<Wishes> | false,
): number {
  const held = { pitch: 0, roll: 0, yaw: 0, brake: 0 };
  for (let t = 0; t < seconds; t += STEP) {
    const k = keys(t);
    if (k === false) return t;
    for (const name of ['pitch', 'roll', 'yaw', 'brake'] as const) {
      held[name] += ((k[name] ?? 0) - held[name]) * Math.min(1, 5 * STEP);
    }
    Object.assign(wish, held);
    if (k.throttle !== undefined) wish.throttle = k.throttle;
    if (k.flaps !== undefined) wish.flaps = k.flaps;
    if (k.trim !== undefined) wish.trim = k.trim;
    if (k.propeller !== undefined) wish.propeller = k.propeller;
    assist.update(model, wish, STEP);
    model.step(assist.controls, STEP);
  }
  return seconds;
}

export function standing(help: Help = HELP.assisted) {
  const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
  model.place(geoDeg(37.6, -122.3, 1.25), { heading: 298 * DEG, pitch: 0, bank: 0 }, 0, 0, 700);
  const assist = new Assist();
  assist.help = help;
  assist.reset(model);
  const wish = noWishes();
  play(model, assist, wish, 4, () => ({ brake: 1 }));
  return { model, assist, wish };
}

export function flying(place: 'bay' | 'gate' | 'final', help: Help = HELP.assisted) {
  const { at, heading, flying: aim } = STARTS[place];
  const model = new FlightModel(AIRCRAFT, flatWorld({ height: -3000 }), LOAD);
  model.place(at, { heading, pitch: 0, bank: 0 }, aim!.calibrated * 1.03, aim!.climb, 2300);
  const assist = new Assist();
  assist.help = help;
  const wish = { ...noWishes(), flaps: aim!.flaps };
  wish.throttle = settleInAir(model, assist, aim!);
  wish.propeller = assist.controls.propeller;
  wish.cowlFlaps = assist.controls.cowlFlaps;
  return { model, assist, wish, aim: aim! };
}
