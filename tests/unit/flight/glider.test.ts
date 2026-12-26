import { describe, expect, it } from 'vitest';
import { flatWorld } from '../../../src/sim/flight/air.ts';
import { FlightModel } from '../../../src/sim/flight/model.ts';
import { DEG, geoDeg } from '../../../src/sim/math/geo.ts';
import { glider } from './glider.ts';
import { stallSpeed } from './measure.ts';
import { airborne, KT, Pilot, run } from './pilot.ts';

const load = [{ kg: 90, at: glider.mass.places.pilot!.at }];

describe('an aircraft without engine, from data alone', () => {
  const glide = (speedKt: number) => {
    const p = airborne({ data: glider, load, heightFt: 5000, speedKt });
    run(p, 40, { speed: speedKt * KT });
    const { x, y, z } = p.model.velocity;
    return Math.hypot(x, z) / -y;
  };

  it('glides far, and best at a middle speed', () => {
    const [slow, best, fast] = [glide(39), glide(50), glide(80)];
    expect(best).toBeGreaterThan(24);
    expect(best).toBeLessThan(36);
    expect(best).toBeGreaterThan(slow);
    expect(best).toBeGreaterThan(fast * 1.2);
  });

  it('stalls where its wing says', () => {
    // From weight, area (11.25 m2) and the highest lift of the whole wing.
    const { speed } = stallSpeed(glider, load, 0, 48);
    const cl = (370 * 9.80665) / (0.5 * 1.225 * (speed * KT) ** 2 * 11.25);
    expect(cl).toBeGreaterThan(1.15);
    expect(cl).toBeLessThan(1.55);
  });

  it('lands on its single wheel and stops', () => {
    const model = new FlightModel(glider, flatWorld(), load);
    const pilot = new Pilot(model);
    const p = { model, pilot };
    model.place(geoDeg(46, 8, 12), { heading: 0, pitch: 0, bank: 0 }, 27);
    model.settle(pilot.controls, 0.5);
    let touched = false;
    run(p, 90, null, () => {
      const h = model.heightOverGround - 0.8;
      const wish = -0.3 - 0.25 * Math.max(0, h);
      const more = Math.max(-0.05, Math.min(0.1, 0.06 * (wish - model.velocity.y)));
      touched ||= model.wheels[0]!.onGround;
      // On the ground it stays level: pulling would make it fly again.
      const pitch = touched ? 0 : Math.min(7 * DEG, model.euler.pitch + more);
      pilot.fly({ pitch, heading: 0 });
      if (touched) pilot.controls.brakeLeft = 0.15;
      return !touched || Math.hypot(model.velocity.x, model.velocity.z) > 8;
    });
    expect(touched).toBe(true);
    expect(model.struck).toBeNull();
    expect(Math.hypot(model.velocity.x, model.velocity.z)).toBeLessThan(8.1);
  });
});
