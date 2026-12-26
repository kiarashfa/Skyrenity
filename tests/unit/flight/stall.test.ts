import { describe, expect, it } from 'vitest';
import { cessna177b } from '../../../src/data/aircraft/cessna-177b.ts';
import { DEG } from '../../../src/sim/math/geo.ts';
import { FORWARD, REAR, stallSpeed } from './measure.ts';
import { FT, KT, run } from './pilot.ts';

describe('stall, power off', () => {
  // Balance, flap lever, calibrated airspeed in knots.
  it.each([
    ['rearward, flaps up', REAR, 0, 55],
    ['rearward, flaps 15', REAR, 0.5, 50],
    ['rearward, flaps 30', REAR, 1, 46],
    ['forward, flaps up', FORWARD, 0, 57],
    ['forward, flaps 15', FORWARD, 0.5, 52],
    ['forward, flaps 30', FORWARD, 1, 50],
  ] as const)('%s', (_, load, flaps, book) => {
    const { speed } = stallSpeed(cessna177b, [...load], flaps, 72);
    expect(Math.abs(speed / book - 1)).toBeLessThan(0.05);
  });

  it('ends when the pilot lets go and adds power', () => {
    const { model } = stallSpeed(cessna177b, REAR, 0, 72);
    const top = model.position.height;
    const c = {
      ...{ roll: 0, yaw: 0, trim: 0, propeller: 1, flaps: 0, cowlFlaps: 0 },
      ...{ brakeLeft: 0, brakeRight: 0, ignition: true, pitch: 0, throttle: 1 },
    };
    let lowest = top;
    let recovered = 0;
    const p = { model, pilot: { controls: c } as never };
    run(p, 12, null, (t) => {
      c.pitch = t < 1.2 ? -0.1 : Math.max(-0.2, Math.min(0.5, (8 * DEG - model.euler.pitch) * 2));
      c.roll = -2 * model.euler.bank - 0.6 * model.rates.x;
      c.yaw = 1.5 * model.beta - 0.5 * model.rates.z;
      lowest = Math.min(lowest, model.position.height);
      if (!recovered && model.alpha < 12 * DEG && model.calibrated > 57 * KT) recovered = t;
    });
    expect(recovered).toBeGreaterThan(0);
    expect(recovered).toBeLessThan(6);
    expect((top - lowest) / FT).toBeLessThan(300);
    expect(model.velocity.y).toBeGreaterThan(0);
  });
});
