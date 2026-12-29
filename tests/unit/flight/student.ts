import list from '../../../src/data/stations/bay.json';
import { CARDINAL_LANDING } from '../../../src/data/aircraft/cessna-177b-landing.ts';
import { CARDINAL_SYSTEMS } from '../../../src/data/aircraft/cessna-177b-systems.ts';
import { approachTo, STRIPS } from '../../../src/app/flight-plan.ts';
import { LessonWatch } from '../../../src/app/lesson-watch.ts';
import { prepare, weatherOf } from '../../../src/app/school.ts';
import { AIRCRAFT, FUEL, LOAD } from '../../../src/app/starts.ts';
import { FlightWatch } from '../../../src/game/flight-watch.ts';
import { faultOf } from '../../../src/game/fault.ts';
import { type Lesson, LessonRun, powerOf } from '../../../src/game/lesson.ts';
import { flatWorld } from '../../../src/sim/flight/air.ts';
import { Assist, noWishes, settleInAir } from '../../../src/sim/flight/assist.ts';
import { FlightModel, indicated } from '../../../src/sim/flight/model.ts';
import { DEG } from '../../../src/sim/math/geo.ts';
import { Avionics } from '../../../src/sim/nav/avionics.ts';
import type { FailureName } from '../../../src/sim/systems/failures.ts';
import { Instruments } from '../../../src/sim/systems/instruments.ts';
import { Systems } from '../../../src/sim/systems/systems.ts';
import { fromOwn } from '../../../src/world/own-weather.ts';
import { moistureAt } from '../../../src/world/moisture.ts';
import { SKIES } from '../../../src/world/weather.ts';
import { STEP } from './pilot.ts';
import { type Aim, type Seen, StudentHands } from './student-hands.ts';

const KT = 0.514444;
const FT = 0.3048;

/** Flies a lesson with the real flight model, systems and radios over flat ground. */
export function study(
  lesson: Lesson,
  student: (step: number, m: Readonly<Record<string, number>>, s: Seen) => Aim,
  seconds = 900,
) {
  const { places, strip, start } = prepare(lesson);
  const choice = weatherOf(lesson);
  const sky = choice.source === 'own' ? fromOwn(choice.own) : SKIES[choice.id];
  const world = flatWorld({
    height: strip?.threshold.height ?? 0,
    wind: (p, _t, out) => {
      const over = p.height - (strip?.threshold.height ?? 0);
      const k = 0.6 + 0.4 * Math.min(1, over / 60);
      Object.assign(out, { x: sky.windE * k, y: 0, z: sky.windS * k });
    },
    moisture: (p, _t, out) => moistureAt(sky, p.height, null, 0, out),
  });
  const model = new FlightModel(AIRCRAFT, world, LOAD);
  const assist = new Assist();
  assist.help = lesson.help;
  const wish = noWishes();
  const { at, heading, flying } = start;
  const fly = (s: typeof start) => {
    const f = s.flying!;
    model.place(
      s.at,
      { heading: s.heading, pitch: 0, bank: 0 },
      f.calibrated * 1.03,
      f.climb,
      2300,
    );
    wish.flaps = f.flaps;
    wish.throttle = settleInAir(model, assist, f);
  };
  if (flying) fly(start);
  else {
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
  systems.coPilot = lesson.help.engine;
  systems.reset(model, false);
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
  const run = new LessonRun(lesson, places);
  const seen: Seen = { model, strip, declination, run };
  const body = { inside: lesson.view === 'inside', leaning: false, look: 0, seen: false };
  const held = { pitch: 0, roll: 0, yaw: 0, brake: 0 };
  const log: string[] = [];
  let [t, step, was, over] = [0, -1, 0, null as string | null];
  const hands = new StudentHands({ ...seen, avionics, wish });
  const FRAME = 4;
  for (let n = 0; t < seconds; n++) {
    const a = model.euler;
    const gauge = {
      speedKt: indicated(model.data, model.calibrated) / KT,
      altitudeFt: model.position.height / FT,
      headingDeg: ((a.heading - declination) / DEG + 720) % 360,
      climbFpm: (model.velocity.y / FT) * 60,
    };
    const { place } = run.step;
    if (run.fresh && place) {
      fly(approachTo(strip!, place.final, place.side));
      watch.lift();
    }
    const m = eyes.measure({
      sinceTouch: watch.touched?.since ?? null,
      ...{ model, systems, avionics, instruments, gauge, strip, ...body },
      ...{ landings: watch.landings, power: wish.throttle, brake: held.brake },
      ...{ propeller: wish.propeller, cowl: wish.cowlFlaps },
    });
    run.update(m, model.position, t, FRAME * STEP, (among) => {
      const { touched } = watch;
      return touched && faultOf(touched.landed, CARDINAL_LANDING, among);
    });
    if (run.phase === 'passed') break;
    if (run.phase === 'missed') {
      over = `step ${run.n}: ${run.view.more}`;
      break;
    }
    if (run.phase === 'talk') {
      run.goOn();
      continue;
    }
    if (run.n !== step) {
      if (step >= 0) log.push(`${step}: ${(t - was).toFixed(0)} s`);
      [step, was] = [run.n, t];
      const { fail, view } = run.step;
      if (fail) systems.failures.set(fail as FailureName, true);
      if (view) body.inside = view === 'inside';
    }
    const aim = student(run.n, run.now, seen);
    if (
      process.env['WATCH'] === lesson.id &&
      n % Number(process.env['EACH'] ?? 120) === 0 &&
      t > Number(process.env['FROM'] ?? 0)
    ) {
      m['margin'] = ((model.wing.stallMargin * 180) / Math.PI) * 10;
      const r = (k: string) => `${k} ${m[k]?.toFixed(k === 'glide' || k === 'needle' ? 2 : 0)}`;
      console.log(
        t.toFixed(0),
        run.n,
        (process.env['OF'] ?? 'speedKt,heightFt,power').split(',').map(r).join(' '),
      );
    }
    const keys = hands.do(aim, run.now, FRAME * STEP);
    wish.throttle = powerOf(run.step, run.now, wish.throttle, FRAME * STEP);
    for (const k of ['inside', 'leaning', 'look', 'seen'] as const) {
      if (aim[k] !== undefined) Object.assign(body, { [k]: aim[k] });
    }
    for (let k = 0; k < FRAME; k++) {
      for (const name of ['pitch', 'roll', 'yaw', 'brake'] as const) {
        held[name] += (keys[name] - held[name]) * Math.min(1, 5 * STEP);
      }
      Object.assign(wish, held);
      wish.servo = null;
      assist.update(model, wish, STEP);
      model.step(assist.controls, STEP);
      watch.step(model, wish.throttle, STEP);
      t += STEP;
    }
    systems.step(model, FRAME * STEP);
    avionics.step(model, systems, FRAME * STEP);
    instruments.update(model, systems, FRAME * STEP);
    if (model.struck) {
      over = `step ${run.n}: the ${model.struck} hit the ground`;
      break;
    }
  }
  log.push(`${step}: ${(t - was).toFixed(0)} s`);
  return {
    passed: run.phase === 'passed',
    at: run.n,
    over,
    seconds: t,
    log: log.join(', '),
    view: run.view,
    landed: watch.touched?.landed ?? null,
    model,
  };
}
