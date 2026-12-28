import { describe, expect, it } from 'vitest';
import { AIRCRAFT, LOAD } from '../../src/app/starts.ts';
import { Head } from '../../src/camera/head.ts';
import { EFFECTS, effectsOf } from '../../src/camera/effects.ts';
import { readView } from '../../src/camera/settings.ts';
import { Shake } from '../../src/camera/shake.ts';
import { flatWorld, type Surface } from '../../src/sim/flight/air.ts';
import { Assist, noWishes } from '../../src/sim/flight/assist.ts';
import { bumps } from '../../src/sim/flight/bumps.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../src/sim/math/geo.ts';
import { flying, play } from './flight/player.ts';
import { STEP } from './flight/pilot.ts';

const G = 9.80665;
const HERE = geoDeg(37.6, -122.3, 1.25);

/** Rolls along at a steady speed; gives the largest change of load and the mean jolt. */
function rolling(surface: Surface, speed: number) {
  const model = new FlightModel(AIRCRAFT, flatWorld({ surface: () => surface, bumps }), LOAD);
  model.place(HERE, { heading: 5, pitch: 0, bank: 0 }, speed, 0, 900);
  const assist = new Assist();
  assist.reset(model);
  let [most, jolts, count] = [0, 0, 0];
  play(model, assist, noWishes(), 6, (t) => {
    const k = speed / Math.max(1, Math.hypot(model.velocity.x, model.velocity.z));
    model.velocity.x *= k;
    model.velocity.z *= k;
    if (t > 2) {
      most = Math.max(most, Math.abs(model.loadFactor - 1));
      jolts += model.snapshot().feel.bump;
      count++;
    }
    return {};
  });
  return { most, jolt: jolts / count };
}

describe('uneven ground', () => {
  it('shakes a lot on grass, a little on a runway, and more with speed', () => {
    const [slow, fast] = [rolling('grass', 5), rolling('grass', 25)];
    const runway = rolling('asphalt', 25);
    expect(fast.jolt).toBeGreaterThan(1.5 * slow.jolt);
    expect(fast.jolt).toBeGreaterThan(3 * runway.jolt);
    expect(runway.jolt).toBeGreaterThan(0.003);
    expect(fast.most).toBeGreaterThan(0.1);
    expect(fast.most).toBeLessThan(0.6);
    expect(runway.most).toBeLessThan(0.1);
  });

  it('leaves a parked aircraft in peace', () => {
    const model = new FlightModel(AIRCRAFT, flatWorld({ surface: () => 'grass', bumps }), LOAD);
    model.place(HERE, { heading: 5, pitch: 0, bank: 0 }, 0, 0, 700);
    const assist = new Assist();
    assist.reset(model);
    let from = { ...model.position };
    play(model, assist, noWishes(), 14, (t) => {
      if (t < 4) from = { ...model.position };
      return { brake: 1 };
    });
    const { lat, lon } = model.position;
    expect(Math.hypot(lat - from.lat, lon - from.lon) * 6.37e6).toBeLessThan(0.01);
    expect(model.snapshot().feel.bump).toBeLessThan(0.002);
  });

  it('is the same at the same place and has no steps', () => {
    const at = (m: number) => ({ ...HERE, lat: HERE.lat + m / 6.378137e6 });
    expect(bumps(at(3), 'grass')).toBe(bumps(at(3), 'grass'));
    for (let m = 0; m < 40; m += 0.05) {
      const step = bumps(at(m + 0.05), 'grass') - bumps(at(m), 'grass');
      expect(Math.abs(step)).toBeLessThan(0.006);
    }
    expect(bumps(HERE, 'water')).toBe(0);
  });
});

describe('the head in the seat', () => {
  const rest = { x: 0, y: 0, z: -G };
  const go = (head: Head, push: typeof rest, seconds: number, buffet = 0, amount = 1) => {
    let most = 0;
    for (let t = 0; t < seconds; t += STEP) {
      head.step(push, buffet, amount, STEP);
      most = Math.max(most, Math.abs(head.offset.z));
    }
    return most;
  };

  it('stays in its place in steady flight and sinks in a pull', () => {
    const head = new Head();
    expect(go(head, rest, 2)).toBeLessThan(1e-9);
    go(head, { ...rest, z: -2 * G }, 3);
    // Down is positive, and the view follows the nod.
    expect(head.offset.z).toBeGreaterThan(0.015);
    expect(head.offset.z).toBeLessThan(0.05);
    expect(head.nod).toBeLessThan(0);
    go(head, rest, 3);
    expect(Math.abs(head.offset.z)).toBeLessThan(0.001);
  });

  it('shakes in a stall, never far, and not at all when the player wants it still', () => {
    const shaken = go(new Head(), rest, 3, 1);
    expect(shaken).toBeGreaterThan(0.0005);
    expect(shaken).toBeLessThan(0.02);
    expect(go(new Head(), { x: 0, y: 0, z: 90 }, 1)).toBeLessThanOrEqual(0.05);
    expect(go(new Head(), { x: 5, y: 5, z: -40 }, 1, 1, 0)).toBe(0);
  });

  it('keeps the choice, and starts still for whoever wants less motion', () => {
    expect(readView(null, false).head).toBe(1);
    expect(readView(null, true).head).toBe(0);
    expect(readView({ head: 0.3 }, true).head).toBe(0.3);
    expect(readView({ head: 'much' }, false).head).toBe(1);
    // Settings from before there were two looks stay as they were.
    expect(readView({ head: 0.3 }, false).look).toBe('natural');
    expect(readView({ look: 'cinematic' }, false).look).toBe('cinematic');
    expect(readView({ look: 'sepia' }, false).look).toBe('natural');
    const kept = readView(
      { effects: { cinematic: { blur: 0.2, glow: 9, dust: 1 }, other: 1 } },
      false,
    );
    expect(kept.effects).toEqual({ natural: {}, cinematic: { blur: 0.2 } });
    expect(effectsOf('cinematic', kept.effects, false)).toEqual({
      ...EFFECTS.cinematic,
      blur: 0.2,
    });
    // Who asks for less motion gets none, unless it was set by hand.
    expect(effectsOf('cinematic', readView(null, true).effects, true)).toMatchObject({
      blur: 0,
      shake: 0,
    });
    expect(effectsOf('cinematic', kept.effects, true).blur).toBe(0.2);
  });
});

it('shakes before and in the stall, not in normal flight', () => {
  const { model, assist, wish } = flying('bay');
  expect(model.buffet).toBe(0);
  let most = 0;
  play(model, assist, wish, 30, () => {
    most = Math.max(most, model.buffet);
    const slow = model.calibrated < 34;
    return { throttle: 0, pitch: slow ? 1 : model.velocity.y < -0.5 ? 0.4 : 0 };
  });
  expect(most).toBeGreaterThan(0.15);
  // Turns at normal speed stay smooth.
  const turn = flying('bay');
  play(turn.model, turn.assist, turn.wish, 8, () => ({
    roll: turn.model.euler.bank < 30 * DEG ? 1 : 0,
  }));
  expect(turn.model.buffet).toBe(0);
});

describe('landing', () => {
  /** Comes down over a runway with half flaps; the nose is raised below this height, m. */
  function land(flareAt: number) {
    const model = new FlightModel(AIRCRAFT, flatWorld({ bumps }), LOAD);
    model.flaps = model.data.controls.flapsMax * 0.5;
    model.place({ ...HERE, height: 16 }, { heading: 5, pitch: 0, bank: 0 }, 32, -1.8, 1200);
    const assist = new Assist();
    assist.reset(model);
    let [down, floating, hop, nose] = [0, 0, 0, 0];
    play(model, assist, { ...noWishes(), flaps: 0.5 }, 25, () => {
      const on = model.wheels.some((w) => w.onGround);
      if (on && !down) down = model.position.height;
      if (down) nose = Math.max(nose, -model.rates.y);
      if (down && !on) {
        floating += STEP;
        hop = Math.max(hop, model.position.height - down);
      }
      const high = model.heightOverGround - 1.2;
      const flare = !down && high < flareAt;
      return { pitch: flare ? (model.euler.pitch < 9 * DEG ? 0.8 : 0.2) : 0 };
    });
    return { model, floating, hop, nose };
  }

  it('bounces after a late flare, less after a good one, and then stays down', () => {
    const [good, late] = [land(3.5), land(1.6)];
    expect(late.hop).toBeGreaterThan(0.15);
    expect(late.hop).toBeLessThan(1);
    expect(late.floating).toBeGreaterThan(0.4);
    expect(good.hop).toBeLessThan(late.hop);
    for (const { model, nose } of [good, late]) {
      expect(model.struck).toBeNull();
      expect(model.wheels.every((w) => w.onGround)).toBe(true);
      expect(Math.abs(model.euler.bank)).toBeLessThan(2 * DEG);
      // The nose wheel comes down by and by.
      expect(nose).toBeLessThan(20 * DEG);
    }
  });
});

it('a camera in a hand wanders gently and shakes with rough air, never far', () => {
  const swing = (rough: number, buffet: number, amount: number) => {
    const shake = new Shake();
    let [most, quickest, last] = [0, 0, 0];
    for (let k = 0; k < 60 * 30; k++) {
      const q = shake.step(rough, buffet, 0, amount, 1 / 60);
      const angle = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
      most = Math.max(most, angle);
      if (k) quickest = Math.max(quickest, Math.abs(angle - last));
      last = angle;
    }
    return { most: (most * 180) / Math.PI, quickest: (quickest * 180) / Math.PI };
  };
  expect(swing(0, 0, 0).most).toBe(0);
  const calm = swing(0, 0, 1);
  expect(calm.most).toBeGreaterThan(0.2);
  expect(calm.most).toBeLessThan(0.7);
  expect(calm.quickest).toBeLessThan(0.02);
  const storm = swing(4, 0.5, 1);
  expect(storm.most).toBeGreaterThan(2 * calm.most);
  expect(storm.most).toBeLessThan(3.5);
});
