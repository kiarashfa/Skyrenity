import { expect, it } from 'vitest';
import { REGION } from '../../../src/data/map/index.ts';
import { AIRCRAFT, LOAD, STARTS } from '../../../src/app/starts.ts';
import { Assist, noWishes, settleInAir } from '../../../src/sim/flight/assist.ts';
import { HELP, type HelpLevel } from '../../../src/sim/flight/help.ts';
import { flatWorld } from '../../../src/sim/flight/air.ts';
import { FlightModel } from '../../../src/sim/flight/model.ts';
import { DEG } from '../../../src/sim/math/geo.ts';
import { play } from './player.ts';
import { FT } from './pilot.ts';

const RUNWAYS = {
  final: ['KSFO', '28R'],
  coast: ['KHAF', '30'],
} as const;

const limit = (v: number, most: number) => Math.max(-most, Math.min(most, v));
/** The nose just above the horizon, degrees. */
const NOSE = 4;

/**
 * Somebody who has never flown and does what the handbook says, no more: hands off down the path,
 * power away over the runway, then short taps until the nose is just above the horizon, waiting, and the brakes.
 */
function land(place: 'final' | 'coast', level: HelpLevel, flareFt: number) {
  const [ident, name] = RUNWAYS[place];
  const airport = REGION.airports.find((a) => a.ident === ident)!;
  const end = airport.runways.flatMap((r) => r.ends).find((e) => e.name === name)!;
  const { at, heading, flying } = STARTS[place];
  const ground = end.elevationFt * FT;
  const model = new FlightModel(AIRCRAFT, flatWorld({ height: ground }), LOAD);
  model.place(at, { heading, pitch: 0, bank: 0 }, flying!.calibrated * 1.03, flying!.climb, 2300);
  const assist = new Assist();
  assist.help = HELP[level];
  const wish = { ...noWishes(), flaps: flying!.flaps };
  wish.throttle = settleInAir(model, assist, flying!);
  const way = () => {
    const course = end.course * DEG;
    const north = (model.position.lat - end.lat * DEG) * 6.371e6;
    const east = (model.position.lon - end.lon * DEG) * 6.371e6 * Math.cos(model.position.lat);
    return {
      along: (north * Math.cos(course) + east * Math.sin(course)) / FT,
      side: (east * Math.cos(course) - north * Math.sin(course)) / FT,
    };
  };
  let throttle = wish.throttle;
  let slow = 0;
  let edge = 0;
  let next = 0;
  const touches: { sink: number; along: number; side: number }[] = [];
  play(model, assist, wish, 260, (t) => {
    const height = (model.heightOverGround - 1.2) / FT;
    const down = model.wheels.some((w) => w.onGround);
    if (down && !touches.length) touches.push({ sink: -model.velocity.y, ...way() });
    if (down && Math.hypot(model.velocity.x, model.velocity.z) < 0.5) return false;
    if (!edge && way().along > 0) edge = height;
    if (height < flareFt) {
      slow ||= t;
      throttle = Math.max(0, throttle - 0.45 / 240);
    }
    // Taps of a quarter of a second, about one each second, until the nose is where it should be.
    if (slow && !down && t > next && model.euler.pitch < NOSE * DEG) next = t + 0.9;
    const pitch = next - t > 0.65 ? 1 : 0;
    // Left or right for a moment when the runway is not straight ahead.
    const v = model.velocity;
    const going = Math.atan2(v.x, -v.z) - end.course * DEG;
    const off = Math.atan2(Math.sin(going), Math.cos(going)) + limit(way().side * 0.0015, 0.12);
    const lean = limit(-1.6 * off, 0.16) - model.euler.bank;
    const roll = Math.abs(lean) > 2 * DEG ? Math.sign(lean) : 0;
    return { throttle, pitch, roll: down ? 0 : roll, brake: down ? 1 : 0 };
  });
  return { model, touch: touches[0]!, stop: way().along, edge };
}

it.each([
  ['final', 'assisted', 15],
  ['final', 'assisted', 30],
  ['final', 'relaxed', 25],
  ['coast', 'assisted', 12],
  ['coast', 'assisted', 20],
  ['coast', 'relaxed', 30],
] as const)('a first landing from "%s" with %s help, begun at %i ft', (place, level, flare) => {
  const { model, touch, stop, edge } = land(place, level, flare);
  expect(model.struck).toBeNull();
  // Left alone, the aircraft comes over the edge of the runway at a good height.
  expect(edge).toBeGreaterThan(45);
  expect(edge).toBeLessThan(90);
  // 500 ft/min is firm; the legs take more.
  expect(touch.sink).toBeLessThan(2.54);
  expect(touch.along).toBeGreaterThan(600);
  expect(Math.abs(touch.side)).toBeLessThan(20);
  expect(stop).toBeLessThan(3000);
});
