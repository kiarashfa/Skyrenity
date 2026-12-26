import { describe, expect, it } from 'vitest';
import { type PadAction, Gamepads, type PadReading, readPad } from '../../src/input/gamepad.ts';

const pad = (axes: number[], pressed: Record<number, number> = {}): PadReading => ({
  mapping: 'standard',
  axes,
  buttons: Array.from({ length: 17 }, (_, k) => ({
    pressed: (pressed[k] ?? 0) > 0.5,
    value: pressed[k] ?? 0,
  })),
});

describe('gamepad', () => {
  it('rests in the middle, also when the sticks are worn', () => {
    const s = readPad(pad([0.06, -0.08, 0.05, 0.07]));
    expect([s.pitch, s.roll, s.yaw, s.power, s.brake, s.trim]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(Math.abs(s.look.x) + Math.abs(s.look.y)).toBe(0);
  });

  it('is fine near the middle and full at the edge', () => {
    const at = (x: number) => readPad(pad([x, 0, 0, 0])).roll;
    expect(at(0.13)).toBeGreaterThan(0);
    expect(at(0.13)).toBeLessThan(0.01);
    expect(at(0.5)).toBeLessThan(0.25);
    expect(at(0.97)).toBeCloseTo(1, 1);
    expect(at(-0.97)).toBeCloseTo(-at(0.97), 9);
    for (let x = 0; x < 1; x += 0.05) expect(at(x + 0.05)).toBeGreaterThanOrEqual(at(x));
  });

  it('pulls when the stick comes back and adds power on the right trigger', () => {
    expect(readPad(pad([0, 1, 0, 0])).pitch).toBeGreaterThan(0.9);
    expect(readPad(pad([0, 0, 0, 0], { 7: 0.6 })).power).toBeCloseTo(0.6);
    expect(readPad(pad([0, 0, 0, 0], { 6: 1 })).power).toBe(-1);
    expect(readPad(pad([0, 0, 0, 0], { 5: 1 })).yaw).toBe(1);
    expect(readPad(pad([0, 0, 0, 0], { 0: 1 })).brake).toBe(1);
  });

  it('reports each press once, and a controller that is not known', () => {
    let list: unknown[] = [null];
    const actions: PadAction[] = [];
    const found: boolean[] = [];
    const g = new Gamepads(
      (a) => actions.push(a),
      (known) => found.push(known),
      () => list as Gamepad[],
    );
    g.update(0.016);
    expect(g.state).toBeNull();
    const connect = (p: PadReading, id = 'A') => (list = [null, { ...p, id, connected: true }]);
    // Held while it is plugged in: not a press.
    connect(pad([0, 0, 0, 0], { 9: 1 }));
    g.update(0.016);
    expect(found).toEqual([true]);
    connect(pad([0, 0, 0, 0]));
    g.update(0.016);
    connect(pad([0, 0, 0, 0], { 3: 1, 15: 1 }));
    for (let k = 0; k < 5; k++) g.update(0.016);
    expect(actions).toEqual(['view', 'flapsDown']);
    connect({ ...pad([0, 0]), mapping: '' }, 'B');
    g.update(0.016);
    expect(found).toEqual([true, false]);
    expect(g.state).toBeNull();
  });
});
