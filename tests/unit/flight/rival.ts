import list from '../../../src/data/stations/bay.json';
import { CARDINAL_LANDING } from '../../../src/data/aircraft/cessna-177b-landing.ts';
import { CARDINAL_SYSTEMS } from '../../../src/data/aircraft/cessna-177b-systems.ts';
import { STRIPS } from '../../../src/app/flight-plan.ts';
import { GALLON, LessonWatch } from '../../../src/app/lesson-watch.ts';
import { AIRCRAFT, FUEL, LOAD } from '../../../src/app/starts.ts';
import { prepareTask, weatherOfTask } from '../../../src/app/task.ts';
import { type Challenge, ChallengeRun } from '../../../src/game/challenge.ts';
import { FlightWatch } from '../../../src/game/flight-watch.ts';
import { flatWorld } from '../../../src/sim/flight/air.ts';
import { Assist, noWishes, settleInAir } from '../../../src/sim/flight/assist.ts';
import { HELP, type HelpLevel } from '../../../src/sim/flight/help.ts';
import { FlightModel, indicated } from '../../../src/sim/flight/model.ts';
import { DEG, EARTH_A } from '../../../src/sim/math/geo.ts';
import { Avionics } from '../../../src/sim/nav/avionics.ts';
import type { FailureName } from '../../../src/sim/systems/failures.ts';
import { Instruments } from '../../../src/sim/systems/instruments.ts';
import { Systems } from '../../../src/sim/systems/systems.ts';
import { moistureAt } from '../../../src/world/moisture.ts';
import { fromOwn } from '../../../src/world/own-weather.ts';
import { SKIES } from '../../../src/world/weather.ts';
import { STEP } from './pilot.ts';
import { StudentHands } from './student-hands.ts';
import type { Pilot } from './rivals.ts';

const KT = 0.514444;
const FT = 0.3048;

/** Flies a challenge with the real flight model, systems and radios over flat ground. */
export function compete(task: Challenge, pilot: Pilot, level: HelpLevel = 'assisted') {
  const { places, strip, start, leader } = prepareTask(task);
  const choice = weatherOfTask(task);
  const sky = choice.source === 'own' ? fromOwn(choice.own) : SKIES[choice.id];
  const { at, heading, flying } = start;
  // The ground lies as high as the runway that is closest.
  const near = STRIPS.map((s) => ({
    ...s.threshold,
    far: Math.hypot(s.threshold.lat - at.lat, s.threshold.lon - at.lon),
  })).sort((a, b) => a.far - b.far);
  const ground = strip?.threshold.height ?? near[0]!.height;
  const world = flatWorld({
    height: ground,
    wind: (p, _t, out) => {
      const over = p.height - ground;
      const low = 0.6 + 0.4 * Math.min(1, over / 60);
      const up = Math.min(1, over / 900);
      const mix = (a: number, b: number) => (a + (b - a) * up) * low;
      Object.assign(out, { x: mix(sky.windE, sky.aloftE), y: 0, z: mix(sky.windS, sky.aloftS) });
    },
    moisture: (p, _t, out) => moistureAt(sky, p.height, null, 0, out),
  });
  const model = new FlightModel(AIRCRAFT, world, LOAD);
  const assist = new Assist();
  assist.help = HELP[level];
  const wish = noWishes();
  if (flying) {
    model.place(at, { heading, pitch: 0, bank: 0 }, flying.calibrated * 1.03, flying.climb, 2300);
    wish.flaps = flying.flaps;
    wish.throttle = settleInAir(model, assist, flying);
  } else {
    const lowest = Math.max(...AIRCRAFT.wheels.map((w) => w.at.z)) - model.mass.cg.z;
    const height = world.groundHeight(at) + lowest - 0.08;
    model.place({ ...at, height }, { heading, pitch: 0, bank: 0 }, 0, 0, 700);
    assist.reset(model);
    for (let t = 0; t < 4; t += STEP) {
      assist.update(model, { ...noWishes(), brake: 1 }, STEP);
      model.step(assist.controls, STEP);
    }
    assist.reset(model);
  }
  wish.propeller = flying ? assist.controls.propeller : 1;
  wish.cowlFlaps = Math.round(assist.controls.cowlFlaps);
  const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
  systems.coPilot = assist.help.engine;
  systems.reset(model, false);
  if (task.fuelGal) systems.fuel.fill((task.fuelGal * GALLON) / 2, (task.fuelGal * GALLON) / 2);
  if (task.fail) systems.failures.set(task.fail as FailureName, true);
  const avionics = new Avionics();
  avionics.use(list as never);
  avionics.reset(false);
  avionics.step(model, systems, 0);
  const { declination } = systems.gyros.field;
  const ils = avionics.ahead(model.position, heading);
  if (ils) avionics.setUp(ils, declination);
  const instruments = new Instruments();
  instruments.update(model, systems, 0);
  const most = { kg: AIRCRAFT.mass.maxKg, flaps: AIRCRAFT.controls.flapsMax };
  const watch = new FlightWatch(
    STRIPS,
    CARDINAL_LANDING,
    most,
    () => 'x',
    () => {},
  );
  const eyes = new LessonWatch();
  const run = new ChallengeRun(task, places);
  const seen = { model, strip, declination, run: run as never, avionics, wish };
  const hands = new StudentHands(seen);
  const held = { pitch: 0, roll: 0, yaw: 0, brake: 0 };
  const FRAME = 4;
  let struck: string | null = null;
  for (let n = 0; n < (task.minutes + 6) * 60 * 60; n++) {
    const a = model.euler;
    const gauge = {
      speedKt: indicated(model.data, model.calibrated) / KT,
      altitudeFt: model.position.height / FT,
      headingDeg: ((a.heading - declination) / DEG + 720) % 360,
      climbFpm: (model.velocity.y / FT) * 60,
    };
    const m = eyes.measure({
      sinceTouch: watch.touched?.since ?? null,
      ...{ model, systems, avionics, instruments, gauge, strip },
      ...{ inside: false, leaning: false, look: 0, seen: false },
      ...{ landings: watch.landings, power: wish.throttle, brake: held.brake },
      ...{ propeller: wish.propeller, cowl: wish.cowlFlaps },
    });
    const g = leader?.at(run.time);
    if (g) {
      const north = (g.at.lat - model.position.lat) * EARTH_A;
      const east = (g.at.lon - model.position.lon) * EARTH_A * Math.cos(model.position.lat);
      m['leaderFt'] = Math.hypot(north, east, g.at.height - model.position.height) / FT;
    }
    run.update(m, model.position, FRAME * STEP);
    if (run.phase === 'ready') {
      run.go();
      continue;
    }
    if (run.phase === 'over') break;
    if (process.env['WATCH'] === task.id && n % Number(process.env['EACH'] ?? 300) === 0) {
      const of = (process.env['OF'] ?? 'speedKt,heightFt,pastFt,sideFt,power,gates').split(',');
      console.log(run.time.toFixed(0), of.map((k) => `${k} ${run.now[k]?.toFixed(1)}`).join(' '));
    }
    const aim = pilot(run.now, { ...seen, run, leader: g ?? null, strips: STRIPS });
    const keys = hands.do(aim, run.now, FRAME * STEP);
    for (let k = 0; k < FRAME; k++) {
      for (const name of ['pitch', 'roll', 'yaw', 'brake'] as const) {
        held[name] += (keys[name] - held[name]) * Math.min(1, 5 * STEP);
      }
      Object.assign(wish, held);
      wish.servo = null;
      assist.update(model, wish, STEP);
      model.step(assist.controls, STEP);
      watch.step(model, wish.throttle, STEP);
    }
    systems.step(model, FRAME * STEP);
    avionics.step(model, systems, FRAME * STEP);
    instruments.update(model, systems, FRAME * STEP);
    if (model.struck) {
      struck = `the ${model.struck} hit the ground`;
      break;
    }
  }
  return { result: run.result, struck, time: run.time, view: run.view };
}
