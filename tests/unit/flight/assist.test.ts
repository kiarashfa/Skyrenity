import { describe, expect, it } from 'vitest';
import { AIRCRAFT, LOAD, STARTS } from '../../../src/app/starts.ts';
import { Assist, noWishes, settleInAir, type Wishes } from '../../../src/sim/flight/assist.ts';
import { flatWorld } from '../../../src/sim/flight/air.ts';
import { FlightModel, weigh } from '../../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../../src/sim/math/geo.ts';
import { landingKeys } from './key-pilot.ts';
import { FT, kias, KT, STEP } from './pilot.ts';

/** Someone with a keyboard: `keys` says each moment what is held down. */
function play(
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
    assist.update(model, wish, STEP);
    model.step(assist.controls, STEP);
  }
  return seconds;
}

function standing() {
  const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
  model.place(geoDeg(37.6, -122.3, 1.25), { heading: 298 * DEG, pitch: 0, bank: 0 }, 0, 0, 700);
  const assist = new Assist();
  assist.reset(model);
  const wish = noWishes();
  play(model, assist, wish, 4, () => ({ brake: 1 }));
  return { model, assist, wish };
}

function flying(place: 'bay' | 'gate' | 'final') {
  const { at, heading, flying: aim } = STARTS[place];
  const model = new FlightModel(AIRCRAFT, flatWorld({ height: -3000 }), LOAD);
  model.place(at, { heading, pitch: 0, bank: 0 }, aim!.calibrated * 1.03, aim!.climb, 2300);
  const assist = new Assist();
  const wish = { ...noWishes(), flaps: aim!.flaps };
  wish.throttle = settleInAir(model, assist, aim!);
  return { model, assist, wish, aim: aim! };
}

describe('flying with keys', () => {
  it('is loaded within its limits', () => {
    const m = weigh(AIRCRAFT, LOAD);
    expect(m.kg).toBeLessThan(AIRCRAFT.mass.maxKg);
    const station = -m.cg.x / 0.0254;
    expect(station).toBeGreaterThan(102.5);
    expect(station).toBeLessThan(114.5);
  });

  it('takes off straight and climbs away', () => {
    const { model, assist, wish } = standing();
    let left = 0;
    play(model, assist, wish, 40, (t) => {
      if (!left && model.wheels.every((w) => !w.onGround)) left = t;
      const pull = kias(model) > 55 && model.euler.pitch < 7 * DEG;
      return { throttle: Math.min(1, t * 0.45), pitch: pull ? 0.7 : 0 };
    });
    expect(left).toBeGreaterThan(8);
    expect(left).toBeLessThan(25);
    expect(model.struck).toBeNull();
    expect(model.position.height / FT).toBeGreaterThan(200);
    expect(Math.abs(model.euler.heading - 298 * DEG)).toBeLessThan(3 * DEG);
    expect(Math.abs(model.euler.bank)).toBeLessThan(4 * DEG);
    expect(kias(model)).toBeGreaterThan(60);
  });

  it('does not leap when the key is held a little long', () => {
    const { model, assist, wish } = standing();
    let since = 0;
    let steepest = 0;
    play(model, assist, wish, 32, (t) => {
      if (!since && kias(model) > 55) since = t;
      steepest = Math.max(steepest, model.euler.pitch);
      return { throttle: Math.min(1, t * 0.45), pitch: since && t < since + 1.5 ? 1 : 0 };
    });
    expect(steepest / DEG).toBeGreaterThan(6);
    expect(steepest / DEG).toBeLessThan(14);
    expect(model.position.height / FT).toBeGreaterThan(80);
    expect(Math.abs(model.euler.heading - 298 * DEG)).toBeLessThan(2.5 * DEG);
  });

  it.each(['bay', 'gate', 'final'] as const)('starts at "%s" in steady flight', (place) => {
    const { model, assist, wish, aim } = flying(place);
    expect(Math.abs(model.calibrated - aim.calibrated)).toBeLessThan(1);
    expect(Math.abs(model.velocity.y - aim.climb)).toBeLessThan(0.4);
    const height = model.position.height;
    play(model, assist, wish, 20, () => ({}));
    expect(Math.abs(model.position.height - height - 20 * aim.climb)).toBeLessThan(15);
    expect(Math.abs(model.euler.heading - STARTS[place].heading)).toBeLessThan(3 * DEG);
  });

  it('starts afresh after a crash', () => {
    const start = STARTS.final;
    const model = new FlightModel(AIRCRAFT, flatWorld({ height: 200 }), LOAD);
    const assist = new Assist();
    const wish = noWishes();
    model.place(start.at, { heading: start.heading, pitch: -0.3, bank: 0 }, 60, -20, 2300);
    play(model, assist, wish, 20, () => (model.struck ? false : { pitch: -1 }));
    expect(model.struck).not.toBeNull();
    model.place({ ...start.at, height: 900 }, { heading: 1, pitch: 0, bank: 0 }, 38, 0, 2300);
    const throttle = settleInAir(model, assist, start.flying!);
    expect(model.struck).toBeNull();
    expect(throttle).toBeLessThan(0.5);
    expect(Math.abs(model.velocity.y - start.flying!.climb)).toBeLessThan(0.4);
  });

  it('turns while a key is held and comes back level', () => {
    const { model, assist, wish } = flying('bay');
    const height = model.position.height;
    const heading = model.euler.heading;
    let most = 0;
    play(model, assist, wish, 14, (t) => {
      most = Math.max(most, model.euler.bank);
      return { roll: t < 8 ? 1 : 0 };
    });
    expect(most).toBeGreaterThan(35 * DEG);
    expect(most).toBeLessThan(52 * DEG);
    expect(Math.abs(model.euler.bank)).toBeLessThan(3 * DEG);
    const turned = (model.euler.heading - heading + 4 * Math.PI) % (2 * Math.PI);
    expect(turned).toBeGreaterThan(40 * DEG);
    expect(Math.abs(model.position.height - height) / FT).toBeLessThan(150);
    expect(Math.abs(model.beta)).toBeLessThan(2 * DEG);
  });

  it('lands on the runway with keys alone and stops', () => {
    const { model, assist, wish } = flying('final');
    // The same approach, over ground at the height of the airport.
    const down = new FlightModel(AIRCRAFT, flatWorld({ height: 3 }), LOAD);
    down.place(model.position, model.euler, model.airspeed, model.velocity.y, 2000);
    const aim = geoDeg(37.6146, -122.3595);
    const { heading } = STARTS.final;
    wish.throttle = settleInAir(down, assist, STARTS.final.flying!);
    let touched = 0;
    let sink = 0;
    let keys = landingKeys(down, wish.throttle, aim, heading);
    let frame = 0;
    play(down, assist, wish, 240, (t) => {
      // A person looks and reacts, 20 times a second at most.
      if (frame++ % 12 === 0) keys = landingKeys(down, wish.throttle, aim, heading);
      if (!touched && down.wheels.some((w) => w.onGround)) {
        touched = t;
        sink = -down.velocity.y;
      }
      const throttle = Math.max(0, Math.min(1, wish.throttle + keys.power * 0.45 * STEP));
      const still = Math.hypot(down.velocity.x, down.velocity.z) < 0.3;
      return touched && still ? false : { ...keys, throttle };
    });
    expect(touched).toBeGreaterThan(60);
    expect(sink).toBeLessThan(1.8);
    expect(down.struck).toBeNull();
    expect(Math.hypot(down.velocity.x, down.velocity.z)).toBeLessThan(0.5);
    // Runway 28R is 61 m wide and 3.6 km long.
    const north = (down.position.lat - aim.lat) * 6.371e6;
    const east = (down.position.lon - aim.lon) * 6.371e6 * Math.cos(aim.lat);
    expect(Math.abs(east * Math.cos(heading) - north * Math.sin(heading))).toBeLessThan(25);
    const along = north * Math.cos(heading) + east * Math.sin(heading);
    expect(along).toBeGreaterThan(-60);
    expect(along).toBeLessThan(1500);
  });

  it('stops rolling when the key goes up', () => {
    for (const place of ['bay', 'final'] as const) {
      const { model, assist, wish } = flying(place);
      let release = 0;
      let most = 0;
      play(model, assist, wish, 12, (t) => {
        const { bank } = model.euler;
        if (!release && bank > 15 * DEG) release = t;
        most = Math.max(most, bank);
        return { roll: release ? 0 : 1 };
      });
      expect(most / DEG).toBeLessThan(24);
      expect(Math.abs(model.euler.bank) / DEG).toBeLessThan(2);
    }
  });

  it('recovers by itself when the pilot pulls too far and lets go', () => {
    const { model, assist, wish } = flying('bay');
    play(model, assist, wish, 25, () => ({ throttle: 0, pitch: 1 }));
    expect(Math.abs(model.euler.bank)).toBeLessThan(20 * DEG);
    play(model, assist, wish, 12, () => ({ throttle: 0.9 }));
    expect(model.wing.stallMargin).toBeGreaterThan(2 * DEG);
    expect(model.calibrated).toBeGreaterThan(52 * KT);
  });
});
