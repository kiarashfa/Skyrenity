import { describe, expect, it } from 'vitest';
import { DEG } from '../../../src/sim/math/geo.ts';
import { flying, play, standing } from './player.ts';
import { kias, KT } from './pilot.ts';

describe('flying by aim', () => {
  it('flies to where the aim points', () => {
    const { model, assist, wish } = flying('bay');
    const from = model.euler.heading;
    for (const [turn, climb, throttle] of [
      [35, 0, 0.6],
      [-60, 3, 0.95],
      [10, -5, 0.35],
    ] as const) {
      const heading = from + turn * DEG;
      wish.aim = { heading, climb: climb * DEG };
      let past = 0;
      const side = Math.sign(Math.sin(heading - model.euler.heading));
      play(model, assist, wish, 22, () => {
        past = Math.max(past, -side * Math.sin(heading - model.euler.heading));
        return { throttle };
      });
      const off = Math.sin(model.euler.heading - heading);
      const path = Math.asin(model.velocity.y / model.airspeed);
      expect(Math.abs(off) / DEG, `turn ${turn}`).toBeLessThan(1.5);
      expect(Math.asin(past) / DEG, `beyond ${turn}`).toBeLessThan(4);
      expect(Math.abs(path / DEG - climb), `climb ${climb}`).toBeLessThan(0.8);
      expect(Math.abs(model.euler.bank) / DEG).toBeLessThan(3);
    }
  });

  it('does not stall for an aim it cannot reach', () => {
    const { model, assist, wish } = flying('bay');
    wish.aim = { heading: model.euler.heading, climb: 30 * DEG };
    let least = 1;
    play(model, assist, wish, 45, () => {
      least = Math.min(least, model.wing.stallMargin);
      return { throttle: 0.7 };
    });
    expect(least / DEG).toBeGreaterThan(2);
    expect(model.calibrated / KT).toBeGreaterThan(50);
    expect(Math.abs(model.euler.bank) / DEG).toBeLessThan(5);
  });

  it('takes off, turns and lands by aim and power alone', () => {
    const { model, assist, wish } = standing();
    const field = { ...model.position };
    const away = () => {
      const north = (model.position.lat - field.lat) * 6.371e6;
      const east = (model.position.lon - field.lon) * 6.371e6 * Math.cos(field.lat);
      const h = 298 * DEG;
      return {
        ahead: north * Math.cos(h) + east * Math.sin(h),
        side: east * Math.cos(h) - north * Math.sin(h),
      };
    };
    const go = (
      heading: number,
      climb: number,
      seconds: number,
      throttle: number,
      until = () => false,
    ) => {
      wish.aim = { heading: heading * DEG, climb: climb * DEG };
      return play(model, assist, wish, seconds, () => (until() ? false : { throttle }));
    };
    const height = () => model.heightOverGround - 1.2;
    go(298, 0, 40, 1, () => kias(model) > 56);
    go(298, 5, 60, 1, () => height() > 150);
    expect(height()).toBeGreaterThan(149);
    // Left-hand circuit at 1,000 ft, back to a long final.
    go(208, 4, 60, 1, () => height() > 290);
    go(208, 0, 25, 0.55);
    go(118, 0, 400, 0.55, () => away().ahead < -4500);
    go(28, 0, 60, 0.45, () => away().side > -700);
    wish.flaps = 0.5;
    let sink = 9;
    let down = false;
    play(model, assist, wish, 260, () => {
      const { ahead, side } = away();
      const h = height();
      if (!down && model.wheels.some((w) => w.onGround)) {
        down = true;
        sink = -model.velocity.y;
      }
      const track = 298 - Math.max(-25, Math.min(25, side * 0.12));
      const toGo = Math.max(60, 250 - ahead);
      const slope = Math.max(-6, Math.min(0, -Math.atan2(h, toGo) / DEG));
      const climb = down ? -2 : h > 7 ? slope : -0.4 - 0.32 * h;
      wish.aim = { heading: track * DEG, climb: climb * DEG };
      const slow = 34 - model.calibrated;
      const power = h > 4 && !down ? Math.max(0.05, Math.min(0.8, 0.3 + 0.06 * slow)) : 0;
      if (down && Math.hypot(model.velocity.x, model.velocity.z) < 0.3) return false;
      return { throttle: power, brake: down ? 1 : 0 };
    });
    expect(down).toBe(true);
    expect(model.struck).toBeNull();
    expect(sink).toBeLessThan(1.8);
    expect(Math.abs(away().side)).toBeLessThan(25);
    expect(Math.hypot(model.velocity.x, model.velocity.z)).toBeLessThan(0.5);
  });
});
