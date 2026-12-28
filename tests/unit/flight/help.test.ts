import { describe, expect, it } from 'vitest';
import { Assist, noWishes } from '../../../src/sim/flight/assist.ts';
import { type Help, HELP, levelOf, LEVELS } from '../../../src/sim/flight/help.ts';
import { DEG } from '../../../src/sim/math/geo.ts';
import { flying, play, standing } from './player.ts';
import { FT, kias, KT } from './pilot.ts';

const VNE = 161;

describe('levels of help', () => {
  it('are recognized, and a mix is no level', () => {
    for (const l of LEVELS) expect(levelOf({ ...HELP[l] })).toBe(l);
    expect(levelOf({ ...HELP.real, rudder: true })).toBeNull();
  });

  it('change in flight without a jerk', () => {
    const { model, assist, wish } = flying('bay');
    play(model, assist, wish, 2, () => ({}));
    for (const l of ['real', 'relaxed', 'real', 'assisted'] as const) {
      assist.setHelp(HELP[l], model);
      wish.propeller = assist.controls.propeller;
      let least = 9;
      let most = 0;
      play(model, assist, wish, 3, () => {
        least = Math.min(least, model.loadFactor);
        most = Math.max(most, model.loadFactor);
        return {};
      });
      expect(least, l).toBeGreaterThan(0.85);
      expect(most, l).toBeLessThan(1.15);
    }
  });

  it('work in every mix of single switches', () => {
    // One aircraft for all of them: it starts afresh each time.
    const { model } = standing();
    const at = { ...model.position, height: 900 };
    for (const rudder of [true, false])
      for (const hold of [true, false])
        for (const limits of [true, false])
          for (const level of ['always', 'keys', 'never'] as const)
            for (const guard of ['firm', 'soft', 'off'] as const) {
              const assist = new Assist();
              assist.help = { rudder, hold, limits, level, guard, calm: false, engine: hold };
              model.place(at, { heading: 1, pitch: 0, bank: 0.2 }, 50, 0, 2300);
              model.settle(assist.controls, 0.2);
              assist.reset(model);
              play(model, assist, noWishes(), 2, (t) => ({
                throttle: 0.6,
                pitch: t < 0.5 ? 1 : 0,
                roll: -t,
              }));
              const name = JSON.stringify(assist.help);
              expect(Number.isFinite(model.position.height), name).toBe(true);
              expect(Math.abs(model.euler.pitch), name).toBeLessThan(0.9);
            }
  });
});

describe('Relaxed', () => {
  it('keeps bank and nose gentle and comes level, also from a stick', () => {
    const { model, assist, wish } = flying('bay', HELP.relaxed);
    wish.byKey = false;
    let bank = 0;
    play(model, assist, wish, 10, () => {
      bank = Math.max(bank, model.euler.bank);
      return { roll: 1 };
    });
    expect(bank / DEG).toBeGreaterThan(25);
    expect(bank / DEG).toBeLessThan(34);
    play(model, assist, wish, 5, () => ({}));
    expect(Math.abs(model.euler.bank) / DEG).toBeLessThan(2);
  });

  it('does not stall, however hard one pulls', () => {
    for (const flaps of [0, 1]) {
      const { model, assist, wish } = flying('final', HELP.relaxed);
      let least = 1;
      play(model, assist, wish, 50, () => {
        least = Math.min(least, model.wing.stallMargin);
        return { throttle: 0, pitch: 1, flaps };
      });
      expect(least / DEG, `flaps ${flaps}`).toBeGreaterThan(1.5);
      expect(Math.abs(model.euler.bank) / DEG).toBeLessThan(3);
    }
  });

  it('does not get too fast, however hard one pushes', () => {
    const { model, assist, wish } = flying('bay', HELP.relaxed);
    let most = 0;
    play(model, assist, wish, 60, () => {
      most = Math.max(most, model.calibrated / KT);
      return { throttle: 1, pitch: -1 };
    });
    expect(most).toBeGreaterThan(130);
    expect(most).toBeLessThan(VNE);
  });
});

describe('Assisted', () => {
  it('goes closer to the stall than Relaxed, but eases the nose down', () => {
    const closest = (help: Help) => {
      const { model, assist, wish } = flying('bay', help);
      let least = 1;
      play(model, assist, wish, 40, () => {
        least = Math.min(least, model.wing.stallMargin);
        return { throttle: 0, pitch: 1 };
      });
      return least / DEG;
    };
    const [relaxed, assisted] = [closest(HELP.relaxed), closest(HELP.assisted)];
    expect(assisted).toBeLessThan(relaxed - 0.5);
    expect(assisted).toBeGreaterThan(0);
  });
});

describe('Real', () => {
  it('flies on by itself once it is trimmed', () => {
    const { model, assist, wish } = flying('bay', HELP.real);
    const height = model.position.height;
    const speed = model.calibrated;
    play(model, assist, wish, 15, () => ({}));
    expect(Math.abs(model.position.height - height) / FT).toBeLessThan(120);
    expect(Math.abs(model.calibrated - speed) / KT).toBeLessThan(6);
    expect(Math.abs(model.euler.bank) / DEG).toBeLessThan(12);
  });

  it('answers trim wheel and propeller lever', () => {
    const { model, assist, wish } = flying('bay', HELP.real);
    const speed = model.calibrated;
    play(model, assist, wish, 40, (t) => ({
      trim: t < 2 ? 1 : 0,
      propeller: 0.3,
      roll: -4 * model.euler.bank,
    }));
    expect(model.calibrated).toBeLessThan(speed - 3 * KT);
    expect((model.propeller!.speed * 30) / Math.PI).toBeCloseTo(1800 + 0.3 * 900, -2);
  });

  it('leaves the pull of the propeller to the pilot', () => {
    // Full power at approach speed, hands off: how far it leans and turns to the left.
    const strays = (help: Help) => {
      const { model, assist, wish } = flying('final', help);
      const { heading } = model.euler;
      play(model, assist, wish, 8, () => ({ throttle: 1 }));
      const turned = Math.asin(Math.sin(heading - model.euler.heading));
      return { bank: -model.euler.bank / DEG, turned: turned / DEG };
    };
    const real = strays(HELP.real);
    expect(real.bank).toBeGreaterThan(5);
    expect(real.turned).toBeGreaterThan(3);
    for (const help of [HELP.assisted, HELP.relaxed]) {
      const { bank, turned } = strays(help);
      expect(Math.abs(bank)).toBeLessThan(1.5);
      expect(Math.abs(turned)).toBeLessThan(2);
    }
  });

  it('stalls when it is pulled into one, and not harder than the airframe allows', () => {
    const { model, assist, wish } = flying('bay', HELP.real);
    let least = 1;
    play(model, assist, wish, 30, () => {
      least = Math.min(least, model.wing.stallMargin);
      return { throttle: 0, pitch: 0.8, roll: -4 * model.euler.bank };
    });
    expect(least / DEG).toBeLessThan(0);
    const fast = flying('bay', HELP.real);
    play(fast.model, fast.assist, fast.wish, 25, () => ({
      throttle: 1,
      roll: -4 * fast.model.euler.bank,
    }));
    let most = 0;
    play(fast.model, fast.assist, fast.wish, 2, () => {
      most = Math.max(most, fast.model.loadFactor);
      return { pitch: 1 };
    });
    expect(most).toBeGreaterThan(2);
    expect(most).toBeLessThan(4.4);
  });

  it('takes off when hands and feet do the work', () => {
    const { model, assist, wish } = standing(HELP.real);
    let widest = 0;
    const from = { ...model.position };
    play(model, assist, wish, 45, (t) => {
      const { heading, pitch, bank } = model.euler;
      const off = Math.sin(298 * DEG - heading);
      const north = (model.position.lat - from.lat) * 6.371e6;
      const east = (model.position.lon - from.lon) * 6.371e6 * Math.cos(from.lat);
      const side = east * Math.cos(298 * DEG) - north * Math.sin(298 * DEG);
      const down = model.wheels.some((w) => w.onGround);
      if (down) widest = Math.max(widest, Math.abs(side));
      const want = kias(model) > 54 ? 8 * DEG : 0;
      const limit = (v: number) => Math.max(-1, Math.min(1, v));
      return {
        throttle: Math.min(1, t * 0.3),
        pitch: kias(model) > 50 ? limit(6 * (want - pitch) - 2 * model.rates.y) : 0,
        yaw: down ? limit(9 * off - 3 * model.rates.z - 0.02 * side) : limit(6 * model.beta + 0.1),
        roll: down ? 0 : limit(-6 * bank - model.rates.x),
      };
    });
    expect(model.struck).toBeNull();
    expect(widest).toBeLessThan(15);
    expect(model.position.height / FT).toBeGreaterThan(200);
    expect(Math.abs(model.euler.bank) / DEG).toBeLessThan(8);
  });
});
