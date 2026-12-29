import { describe, expect, it } from 'vitest';
import { STARTS } from '../../src/app/start-places.ts';
import { AIRCRAFT, LOAD } from '../../src/app/starts.ts';
import { type Cause, causeOf } from '../../src/game/cause.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { Assist, noWishes, settleInAir, type Wishes } from '../../src/sim/flight/assist.ts';
import { HELP, type HelpLevel } from '../../src/sim/flight/help.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { FlightRecorder, type Row } from '../../src/sim/flight/recorder.ts';
import { DEG, type Geo } from '../../src/sim/math/geo.ts';
import { STEP } from './flight/pilot.ts';

type Hands = (m: FlightModel, t: number) => Partial<Wishes>;

/** Flies until something hits the ground and asks why. */
function end(
  over: number,
  hands: Hands,
  o: {
    help?: HelpLevel;
    /** The land rises this far ahead, m. */ hill?: number;
    water?: boolean;
    flaps?: number;
  } = {},
): { cause: Cause; seconds: number; struck: string | null } {
  const { at, heading } = STARTS.bay;
  const flat = flatWorld({ height: 0 });
  let foot: Geo | null = null;
  const groundHeight = (p: Geo) => {
    if (!foot) return 0;
    const north = (p.lat - foot.lat) * 6.371e6;
    const east = (p.lon - foot.lon) * 6.371e6 * Math.cos(foot.lat);
    return Math.max(0, north * Math.cos(heading) + east * Math.sin(heading) - o.hill!) * 0.3;
  };
  const world = { ...flat, groundHeight };
  const model = new FlightModel(AIRCRAFT, world, LOAD);
  const aim = { calibrated: 40, climb: 0, flaps: o.flaps ?? 0 };
  model.place({ ...at, height: over }, { heading, pitch: 0, bank: 0 }, 41, 0, 2300);
  const assist = new Assist();
  assist.help = { ...HELP[o.help ?? 'real'] };
  const wish = { ...noWishes(), flaps: aim.flaps };
  wish.throttle = settleInAir(model, assist, aim);
  if (o.hill) foot = { ...model.position };
  const recorder = new FlightRecorder();
  let t = 0;
  const wet = () => o.water && model.heightOverGround < 2 && model.wheels.some((w) => w.onGround);
  for (; t < 120 && !model.struck && !wet(); t += STEP) {
    Object.assign(wish, { pitch: 0, roll: 0, yaw: 0 }, hands(model, t));
    assist.update(model, wish, STEP);
    model.step(assist.controls, STEP);
    recorder.step(model, wish, STEP);
  }
  const rows: Row[] = [];
  for (let s = Math.max(0, t - 60); s <= recorder.now; s += 0.1) rows.push(recorder.at(s)!);
  const { struck } = model;
  return { cause: causeOf(rows, { struck, water: !!wet() }), seconds: t, struck };
}

describe('the cause of an end', () => {
  it('is a stall, with its height, when the nose is held up without power', () => {
    const { cause, seconds } = end(75, () => ({ pitch: 1, throttle: 0 }));
    expect(cause.what).toMatch(/^Stalled at \d+ ft, \d\d knots$/);
    expect(cause.help).toContain('nose');
    expect(cause.began).toBeLessThan(seconds - 1);
    expect(cause.began).toBeGreaterThan(seconds - 20);
  });

  it('is a stall in a steep turn when the wings lean and the speed goes', () => {
    const { cause } = end(140, (m, t) => ({
      throttle: 0,
      flaps: 1,
      roll: Math.max(-1, Math.min(1, (50 * DEG - m.euler.bank) * 2)),
      pitch: t > 2.5 ? 1 : 0.2,
    }));
    expect(cause.what).toMatch(/ in a steep turn( from \d+ ft on)?$/);
    expect(cause.help).toContain('turn');
  });

  it('is a steep turn that loses height, also without a stall', () => {
    const { cause } = end(110, (m) => ({
      throttle: 0.3,
      roll: Math.max(-1, Math.min(1, (50 * DEG - m.euler.bank) * 2)),
      pitch: 0.4,
    }));
    expect(cause.what).toMatch(/^Lost height in a steep turn from \d+ ft on$/);
  });

  it('is a hard touch when nobody ends the sinking', () => {
    const { cause } = end(60, () => ({ throttle: 0, pitch: -0.05 }), {
      help: 'assisted',
      flaps: 1,
    });
    expect(cause.what).toMatch(/^(Touched the nose down|Came down hard).* at [\d,]+ ft\/min$/);
  });

  it('is a dive when the nose points down', () => {
    const { cause } = end(
      300,
      (m) => ({ pitch: Math.max(-1, Math.min(1, -(m.euler.pitch + 25 * DEG) * 4)), throttle: 0.6 }),
      { help: 'assisted' },
    );
    expect(cause.what).toMatch(/^Dived from \d+ ft/);
    const slow = end(
      120,
      (m) => ({
        pitch: Math.max(-1, Math.min(1, -(m.euler.pitch + 9 * DEG) * 4)),
        throttle: 0.4,
      }),
      { help: 'assisted' },
    );
    expect(slow.cause.what).toMatch(/^Flew into the ground at [\d,]+ ft\/min$/);
    expect(slow.cause.help).toMatch(/since \d+ ft/);
  });

  it('is rising ground for whoever flies level toward a hill', () => {
    const { cause } = end(120, () => ({}), { help: 'assisted', hill: 400 });
    expect(cause.what).toBe('Flew into rising ground');
  });

  it('is the water below, and it is called so', () => {
    const { cause } = end(60, () => ({ throttle: 0.1 }), { help: 'assisted', water: true });
    expect(cause.what).toMatch(/water/);
    expect(cause.what).not.toMatch(/hard|nose/);
  });
});
