import { describe, expect, it } from 'vitest';
import { cessna177b } from '../../../src/data/aircraft/cessna-177b.ts';
import { flatWorld } from '../../../src/sim/flight/air.ts';
import { DEG } from '../../../src/sim/math/geo.ts';
import { dutchRoll, MIDDLE, phugoid, rollTest, TESTED } from './measure.ts';
import { airborne, FT, kcas, KT, run, STEP } from './pilot.ts';

describe('stability', () => {
  it('needs the tailplane angles of the flight test', () => {
    // Speed in mph, flap lever, tailplane angle in degrees.
    for (const [mph, flaps, angle] of [
      [68, 0, -10],
      [80, 0, -7],
      [98, 0, -4.5],
      [116, 0, -3.4],
      [65, 1, -4],
      [75, 1, -3.1],
      [88, 1, -1.7],
    ] as const) {
      const p = airborne({
        data: cessna177b,
        load: TESTED,
        heightFt: 2500,
        speedKt: mph * 0.869,
        rpm: 2300,
        set: { throttle: 0.5, propeller: 0.6, flaps },
      });
      run(p, 25, { speed: mph * 0.44704 });
      expect(Math.abs(p.model.elevator / DEG - angle), `${mph} mph`).toBeLessThan(1.5);
    }
  });

  it('swings slowly and calms down after a push', () => {
    const { period, damping } = phugoid(0);
    expect(period).toBeGreaterThan(14);
    expect(period).toBeLessThan(25);
    expect(damping).toBeGreaterThan(0.02);
    expect(damping).toBeLessThan(0.15);
  });

  it('stops swinging sideways by itself', () => {
    for (const mph of [80, 120]) {
      const d = dutchRoll(mph);
      expect(d.period).toBeGreaterThan(1.8);
      expect(d.period).toBeLessThan(5);
      expect(d.damping).toBeGreaterThan(0.1);
      expect(d.left).toBeLessThan(2);
    }
  });

  it('rolls as fast as the real one, with adverse yaw', () => {
    const slow = rollTest(80);
    expect(Math.abs(slow.rate / 34.8 - 1)).toBeLessThan(0.15);
    expect(slow.to30).toBeGreaterThan(0.9);
    expect(slow.to30).toBeLessThan(1.45);
    expect(slow.slip).toBeGreaterThan(5);
    const fast = rollTest(120);
    expect(Math.abs(fast.rate / 54.5 - 1)).toBeLessThan(0.15);
    expect(fast.slip).toBeLessThan(slow.slip);
  });
});

describe('forces', () => {
  it('gains no energy from nothing', () => {
    const p = airborne({
      data: { ...cessna177b, engine: null, propeller: null },
      load: MIDDLE,
      heightFt: 6000,
      speedKt: 95,
    });
    const { model, pilot } = p;
    const energy = () =>
      9.80665 * model.position.height +
      0.5 * (model.velocity.x ** 2 + model.velocity.y ** 2 + model.velocity.z ** 2) +
      (0.5 *
        (model.mass.xx * model.rates.x ** 2 +
          model.mass.yy * model.rates.y ** 2 +
          model.mass.zz * model.rates.z ** 2)) /
        model.mass.kg;
    let last = energy();
    let worst = -Infinity;
    run(p, 40, null, (t) => {
      // Rough handling: every control moves at its own pace.
      pilot.controls.pitch = 0.35 * Math.sin(t * 1.3);
      pilot.controls.roll = Math.sin(t * 0.9);
      pilot.controls.yaw = 0.8 * Math.sin(t * 0.7 + 1);
      pilot.controls.flaps = t % 20 > 10 ? 1 : 0;
      if (Math.round(t / STEP) % 60 === 0) {
        worst = Math.max(worst, energy() - last);
        last = energy();
      }
    });
    expect(worst).toBeLessThan(0);
  });

  it('pulls to the left at full power and low speed', () => {
    const p = airborne({
      data: cessna177b,
      load: MIDDLE,
      heightFt: 3000,
      speedKt: 60,
      rpm: 2700,
      set: { throttle: 1 },
    });
    run(p, 15, { speed: 60 * KT });
    // Right rudder keeps it straight.
    expect(p.model.rudder / DEG).toBeGreaterThan(1.5);
    expect(Math.abs(p.model.beta)).toBeLessThan(1 * DEG);
  });

  it('carries a steady turn with the load it needs', () => {
    const p = airborne({
      data: cessna177b,
      load: MIDDLE,
      speedKt: 105,
      rpm: 2500,
      set: { throttle: 0.8, propeller: 0.8 },
    });
    run(p, 30, { height: 3000 * FT, bank: 45 * DEG });
    expect(p.model.loadFactor).toBeCloseTo(1 / Math.cos(45 * DEG), 1);
    expect(Math.abs(p.model.position.height - 3000 * FT)).toBeLessThan(10);
  });

  it('can point the nose along the runway in a fair crosswind, not in a gale', () => {
    // Full rudder, wing low, straight path: the sideslip that is left is the crosswind it can take.
    const p = airborne({
      data: cessna177b,
      load: MIDDLE,
      speedKt: kcas(cessna177b, 61),
      rpm: 2000,
      set: { throttle: 0.4, flaps: 1 },
    });
    run(p, 10, { speed: kcas(cessna177b, 61) * KT });
    let bank = 0;
    let settled = 0;
    run(p, 25, null, (t) => {
      const c = p.pilot.controls;
      const { model } = p;
      p.pilot.fly({ speed: kcas(cessna177b, 61) * KT });
      // Instead of the calm pilot's feet and hands: hold full pedal, bank against the turn.
      c.yaw = Math.min(1, t / 3);
      bank -= 1.2 * model.rates.z * STEP;
      bank = Math.max(-0.5, Math.min(0.5, bank));
      c.roll = Math.max(-1, Math.min(1, 2.5 * (bank - model.euler.bank) - 0.7 * model.rates.x));
      if (t > 20) settled = Math.abs(model.airspeed * Math.sin(model.beta)) / KT;
    });
    expect(settled).toBeGreaterThan(11);
    expect(settled).toBeLessThan(28);
  });

  it('meets a gust with one wing before the other', () => {
    const p = airborne({
      data: cessna177b,
      load: MIDDLE,
      speedKt: 100,
      set: { throttle: 0.5 },
      world: flatWorld({
        height: -3000,
        wind: (at, time, out) => {
          // Rising air to the east of the flight path only.
          out.x = out.z = 0;
          out.y = time > 5 && at.lon > -122.2 * DEG + 1e-7 ? 3 : 0;
        },
      }),
    });
    run(p, 5, { height: 3000 * FT });
    const c = p.pilot.controls;
    c.roll = 0;
    run(p, 0.5, null);
    expect(p.model.euler.bank).toBeLessThan(-1 * DEG);
  });
});

describe('propeller', () => {
  it('holds its speed while the airspeed changes', () => {
    const p = airborne({
      data: cessna177b,
      load: MIDDLE,
      speedKt: 75,
      rpm: 2400,
      set: { throttle: 0.75, propeller: 2 / 3 },
    });
    for (const speed of [75, 95, 115]) {
      run(p, 25, { speed: speed * KT });
      expect(
        Math.abs((p.model.propeller!.speed * 30) / Math.PI - 2400),
        `${speed} kt`,
      ).toBeLessThan(20);
    }
  });

  it('can also be a fixed one, which speeds up with the aircraft', () => {
    const { propeller } = cessna177b;
    const data = {
      ...cessna177b,
      propeller: { ...propeller!, pitch: { kind: 'fixed' as const, angle: 17 * DEG } },
    };
    const rpm = [65, 90, 115].map((speed) => {
      const p = airborne({ data, load: MIDDLE, speedKt: speed, set: { throttle: 0.9 } });
      run(p, 20, { speed: speed * KT });
      return (p.model.propeller!.speed * 30) / Math.PI;
    });
    expect(rpm[1]!).toBeGreaterThan(rpm[0]! + 50);
    expect(rpm[2]!).toBeGreaterThan(rpm[1]! + 50);
    expect(rpm[0]!).toBeGreaterThan(1800);
    expect(rpm[2]!).toBeLessThan(3100);
  });
});
