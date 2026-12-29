import { describe, expect, it } from 'vitest';
import { AIRCRAFT, FUEL, LOAD, STARTS } from '../../../src/app/starts.ts';
import {
  dayAir,
  density,
  flatWorld,
  pressureHeight,
  standardAir,
} from '../../../src/sim/flight/air.ts';
import { Assist, noWishes, settleInAir } from '../../../src/sim/flight/assist.ts';
import { HELP, type HelpLevel } from '../../../src/sim/flight/help.ts';
import { FlightModel } from '../../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../../src/sim/math/geo.ts';
import { Instruments } from '../../../src/sim/systems/instruments.ts';
import { Systems } from '../../../src/sim/systems/systems.ts';
import { CARDINAL_SYSTEMS } from '../../../src/data/aircraft/cessna-177b-systems.ts';
import { AirFlow } from '../../../src/world/air-flow.ts';
import { SKIES, type SkyKind } from '../../../src/world/weather.ts';
import { landingKeys } from './key-pilot.ts';
import { FT, STEP } from './pilot.ts';
import { play } from './player.ts';

const HEADING = STARTS.final.heading;

/** On the approach to runway 28R in moving air, over ground at the height of the airport. */
function approach(sky: SkyKind, level: HelpLevel) {
  const w = SKIES[sky];
  const flow = new AirFlow(() => w, {
    ground: () => 3,
    water: () => false,
    over: () => null,
    sun: () => 0.9,
  });
  flow.ease = HELP[level].calm ? 0.45 : 1;
  const world = flatWorld({
    height: 3,
    air: (p, out) => dayAir(p.height, out, w.warmK, w.pressureHpa * 100),
    wind: (p, t, out) => flow.at(p, t, out),
  });
  const { at, flying } = STARTS.final;
  const model = new FlightModel(AIRCRAFT, world, LOAD);
  const assist = new Assist();
  assist.help = HELP[level];
  const wish = { ...noWishes(), flaps: flying!.flaps };
  flow.still = true;
  model.place(at, { heading: HEADING, pitch: 0, bank: 0 }, 37, flying!.climb, 2300);
  wish.throttle = settleInAir(model, assist, flying!);
  flow.still = false;
  flow.at(model.position, model.time, { x: 0, y: 0, z: 0 });
  model.meetWind(flow.steady);
  assist.reset(model);
  return { model, assist, wish, flow };
}

describe('in moving air', () => {
  it('starts along the runway, with its nose in the wind and its airspeed kept', () => {
    const { model, flow } = approach('crosswind', 'assisted');
    const { x, z } = model.velocity;
    expect(Math.abs(Math.atan2(x, -z) + 2 * Math.PI - HEADING)).toBeLessThan(0.5 * DEG);
    expect(model.euler.heading).toBeLessThan(HEADING - 5 * DEG);
    const air = Math.hypot(x - flow.steady.x, model.velocity.y, z - flow.steady.z);
    expect(Math.abs(air - 36)).toBeLessThan(2.5);
  });

  it.each([
    ['fair', 'assisted'],
    ['crosswind', 'assisted'],
    ['crosswind', 'real'],
    ['storm', 'relaxed'],
  ] as const)('lands with keys in the sky "%s", %s', (sky, level) => {
    const { model, assist, wish } = approach(sky, level);
    const aim = geoDeg(37.6146, -122.3595);
    let touched = 0;
    let sink = 0;
    let frame = 0;
    let keys = landingKeys(model, wish.throttle, aim, HEADING);
    play(model, assist, wish, 260, (t) => {
      if (frame++ % 12 === 0) keys = landingKeys(model, wish.throttle, aim, HEADING);
      if (!touched && model.wheels.some((w) => w.onGround)) {
        touched = t;
        sink = -model.velocity.y;
      }
      const still = Math.hypot(model.velocity.x, model.velocity.z) < 0.3;
      const throttle = Math.max(0, Math.min(1, wish.throttle + keys.power * 0.45 * STEP));
      return model.struck || (touched && still) ? false : { ...keys, throttle };
    });
    expect(model.struck).toBeNull();
    expect(touched).toBeGreaterThan(60);
    expect(sink).toBeLessThan(2.3);
    const north = (model.position.lat - aim.lat) * 6.371e6;
    const east = (model.position.lon - aim.lon) * 6.371e6 * Math.cos(aim.lat);
    // Runway 28R is 61 m wide.
    expect(Math.abs(east * Math.cos(HEADING) - north * Math.sin(HEADING))).toBeLessThan(30);
  });

  it('is not taken for a stall by the guard: hands off in hard gusts it does not dive', () => {
    const { model, assist, wish } = approach('storm', 'relaxed');
    // Gusts at full strength, as if the day were not a gentler one.
    const rough = approach('storm', 'assisted');
    rough.assist.help = { ...HELP.relaxed, calm: false };
    for (const p of [{ model, assist, wish }, rough]) {
      const height = p.model.position.height;
      let fastest = 0;
      play(p.model, p.assist, p.wish, 30, () => {
        fastest = Math.max(fastest, p.model.calibrated);
        return p.model.struck ? false : {};
      });
      expect(p.model.struck).toBeNull();
      expect(fastest).toBeLessThan(46);
      expect(height - p.model.position.height).toBeLessThan(95);
    }
  });
});

describe('the air of a day', () => {
  const air = { temperatureK: 0, pressurePa: 0 };
  const plain = { temperatureK: 0, pressurePa: 0 };

  it('has its own pressure and warmth', () => {
    dayAir(0, air, 12, 100_100);
    expect(air.pressurePa).toBeCloseTo(100_100, 0);
    expect(air.temperatureK).toBeCloseTo(288.15 + 12, 1);
    dayAir(1500, air, 0, 101_325);
    standardAir(1500, plain);
    expect(air.pressurePa).toBeCloseTo(plain.pressurePa, 3);
    expect(pressureHeight(plain.pressurePa)).toBeCloseTo(1500, 1);
  });

  it('is thinner when it is hot', () => {
    dayAir(0, air, 20, 101_325);
    standardAir(0, plain);
    expect(density(air) / density(plain)).toBeCloseTo(288.15 / 308.15, 3);
  });

  it('shows the true height once the altimeter is set', () => {
    const world = flatWorld({ air: (p, out) => dayAir(p.height, out, 0, 99_000) });
    const model = new FlightModel(AIRCRAFT, world, LOAD);
    model.place(geoDeg(37, -122, 2000 * FT), { heading: 0, pitch: 0, bank: 0 }, 50);
    model.settle(new Assist().controls, 0.05);
    const dials = new Instruments();
    const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
    systems.reset(model);
    dials.update(model, systems, 0);
    expect(dials.readings.altitudeFt).toBeGreaterThan(2500);
    dials.settingPa = 99_000;
    dials.update(model, systems, 0);
    expect(Math.abs(dials.readings.altitudeFt - 2000)).toBeLessThan(25);
  });
});
