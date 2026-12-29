import { describe, expect, it } from 'vitest';
import list from '../../src/data/stations/bay.json';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { dayAir, flatWorld } from '../../src/sim/flight/air.ts';
import { Assist, noWishes, settleInAir } from '../../src/sim/flight/assist.ts';
import { HELP, type HelpLevel } from '../../src/sim/flight/help.ts';
import { FlightModel, indicated } from '../../src/sim/flight/model.ts';
import { DEG, geoDeg, LocalFrame } from '../../src/sim/math/geo.ts';
import { Avionics } from '../../src/sim/nav/avionics.ts';
import { NM } from '../../src/sim/nav/waves.ts';
import { Instruments } from '../../src/sim/systems/instruments.ts';
import { Systems } from '../../src/sim/systems/systems.ts';
import { AirFlow } from '../../src/world/air-flow.ts';
import { SKIES } from '../../src/world/weather.ts';
import { landingKeys } from './flight/key-pilot.ts';
import { KT, STEP } from './flight/pilot.ts';

/**
 * A whole approach: at an angle toward the beam, taken over by the autopilot, down to 100 feet, and from
 * there on landed with keys. The pilot minds nothing but the speed until then.
 */
function approach(field: string, runway: string, sky: keyof typeof SKIES, level: HelpLevel) {
  const ils = list.ils.find((i) => i.airport === field && i.runway === runway)!;
  const port = list.airports.find((a) => a.id === field)!;
  const strip = port.runways.find((r) => r.names.includes(runway))!;
  const [lat, lon] = strip.ends[strip.names.indexOf(runway)]!;
  const ground = port.at[2]!;
  const course = ils.course * DEG;
  const [s, c] = [Math.sin(course), Math.cos(course)];
  const frame = new LocalFrame(geoDeg(lat!, lon!));
  const place = (back: number, right: number, height: number) => ({
    ...frame.toGeo({ x: -s * back + c * right, y: 0, z: c * back + s * right }),
    height,
  });
  const w = SKIES[sky];
  const flow = new AirFlow(() => w, {
    ground: () => ground,
    water: () => false,
    over: () => null,
    sun: () => 0.9,
  });
  flow.ease = HELP[level].calm ? 0.45 : 1;
  const world = flatWorld({
    height: ground,
    air: (p, out) => dayAir(p.height, out, w.warmK, w.pressureHpa * 100),
    wind: (p, time, out) => flow.at(p, time, out),
  });
  const model = new FlightModel(AIRCRAFT, world, LOAD);
  const assist = new Assist();
  assist.help = HELP[level];
  const wish = { ...noWishes(), flaps: 1 / 3 };
  const start = { calibrated: 85 * KT, climb: 0, flaps: 1 / 3 };
  flow.still = true;
  const from = place(7.6 * NM, -900, ground + 545);
  model.place(from, { heading: course + 30 * DEG, pitch: 0, bank: 0 }, start.calibrated, 0, 2300);
  wish.throttle = settleInAir(model, assist, start);
  flow.still = false;
  flow.reset();
  world.wind(model.position, model.time, { x: 0, y: 0, z: 0 });
  model.meetWind(flow.steady);
  assist.reset(model);

  const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
  systems.reset(model);
  const instruments = new Instruments();
  instruments.settingPa = w.pressureHpa * 100;
  instruments.update(model, systems, 0);
  const avionics = new Avionics();
  avionics.use(list);
  avionics.setUp(ils, systems.gyros.field.declination);
  avionics.step(model, systems, 0);
  const feet = () => instruments.readings.altitudeFt;
  const sensed = () => avionics.sensed(model, systems, feet());
  const { autopilot } = avionics;
  autopilot.engage(sensed());
  autopilot.mark = sensed().heading;
  for (const button of ['heading', 'altitude', 'approach'] as const) {
    autopilot.press(button, sensed());
  }

  const [needle] = avionics.indicators;
  const low = { needle: 9, glide: 9 };
  let down: { along: number; right: number; sink: number } | null = null;
  let keys = landingKeys(model, wish.throttle, place(-300, 0, ground), course);
  const held = { pitch: 0, roll: 0, yaw: 0, brake: 0 };
  let [before, trend] = [85, 0];
  for (let k = 0; k < 520 / STEP && !model.struck && !down; k++) {
    const over = model.position.height - ground;
    const kt = indicated(model.data, model.calibrated) / KT;
    if (k % 4 === 0) {
      systems.step(model, 4 * STEP);
      instruments.update(model, systems, 4 * STEP);
      avionics.step(model, systems, 4 * STEP);
    }
    if (over < 62 && low.needle === 9) {
      Object.assign(low, { needle: needle.needle, glide: needle.glide });
    }
    if (autopilot.on && over < 31) autopilot.off();
    wish.servo = avionics.steer(model, systems, feet(), STEP);
    if (autopilot.on) {
      const goal = autopilot.nose === 'glide' ? 75 : 85;
      trend += ((kt - before) / STEP - trend) * STEP * 0.7;
      const change = (0.012 * (goal - kt) - 0.05 * trend) * STEP * 2;
      wish.throttle = Math.max(0, Math.min(1, wish.throttle + change));
    } else {
      if (k % 12 === 0) {
        keys = landingKeys(model, wish.throttle, place(-300, 0, ground), course);
      }
      for (const key of ['pitch', 'roll', 'yaw', 'brake'] as const) {
        held[key] += (keys[key] - held[key]) * 5 * STEP;
      }
      Object.assign(wish, held);
      wish.throttle = Math.max(0, Math.min(1, wish.throttle + keys.power * 0.45 * STEP));
    }
    before = kt;
    assist.update(model, wish, STEP);
    model.step(assist.controls, STEP);
    if (model.wheels.some((x) => x.onGround)) {
      const v = frame.toLocal({ ...model.position, height: 0 });
      down = { along: v.x * s - v.z * c, right: v.x * c + v.z * s, sink: -model.velocity.y };
    }
  }
  return { low, down, struck: model.struck, width: 23 };
}

describe('a coupled approach ends on the runway', () => {
  it.concurrent.each([
    ['KSFO', '28R', 'clear', 'assisted'],
    ['KSFO', '28R', 'fair', 'relaxed'],
    ['KSFO', '28R', 'crosswind', 'assisted'],
    ['KLVK', '25R', 'broken', 'assisted'],
    ['KOAK', '12', 'snow', 'assisted'],
  ] as const)('%s runway %s, %s, %s', (field, runway, sky, level) => {
    const f = approach(field, runway, sky, level);
    expect(f.struck).toBeNull();
    // At 200 feet, where a pilot has to see the runway.
    expect(Math.abs(f.low.needle)).toBeLessThan(0.25);
    expect(Math.abs(f.low.glide)).toBeLessThan(0.6);
    expect(Math.abs(f.down!.right)).toBeLessThan(f.width);
    expect(f.down!.along).toBeGreaterThan(0);
    expect(f.down!.along).toBeLessThan(700);
    expect(f.down!.sink).toBeLessThan(2.2);
  });
});
