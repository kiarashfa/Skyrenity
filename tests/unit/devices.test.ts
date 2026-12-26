import { describe, expect, it } from 'vitest';
import {
  AxisListener,
  type AxisTask,
  bindAxis,
  bindButton,
  ButtonListener,
  centeredValue,
  type ControlMap,
  type DeviceAction,
  type DeviceReading,
  Devices,
  devicesIn,
  emptyMap,
  hatStep,
  leverValue,
  parseMap,
  plainName,
} from '../../src/input/devices.ts';

/** An invented device whose axes and buttons can be moved. */
class Fake implements DeviceReading {
  mapping = '';
  connected = true;
  axes: number[];
  buttons: { pressed: boolean; value: number }[];
  constructor(
    readonly id: string,
    axes: number[],
    buttons = 12,
  ) {
    this.axes = axes;
    this.buttons = Array.from({ length: buttons }, () => ({ pressed: false, value: 0 }));
  }
  press(k: number, on = true) {
    this.buttons[k] = { pressed: on, value: on ? 1 : 0 };
  }
}
const LOOSE = 3.2857;
/** A stick with a throttle slider (rests at 1, full is -1) and a hat on axis 9. */
const stick = () =>
  new Fake('Stick (Vendor: 044f Product: b10a)', [0.01, -0.02, 0, 0, 0, 0.004, 0, 0, 0, LOOSE]);
/** Pedals that nobody has touched: all axes still read 0. */
const pedals = () => new Fake('Pedals (Vendor: 06a3 Product: 0763)', [0, 0, 0], 0);

/** Moves an axis along a path and lets a listener watch, as the setup screen does. */
function sweep(task: AxisTask, all: Fake[], d: Fake, axis: number, path: number[], noise = 0) {
  const l = new AxisListener(task);
  l.sample(devicesIn(all));
  let at = d.axes[axis]!;
  for (const goal of path) {
    for (let k = 1; k <= 20; k++) {
      d.axes[axis] = at + ((goal - at) * k) / 20;
      for (const o of all) {
        o.axes.forEach((v, n) => {
          if (o !== d || n !== axis)
            if (v !== 0 && Math.abs(v) < 1) o.axes[n] = v + noise * Math.sin(k * 7);
        });
      }
      l.sample(devicesIn(all));
    }
    at = goal;
  }
  return l.found;
}

describe('calibration', () => {
  it('finds the axis that moved, its range and its direction', () => {
    const [s, p] = [stick(), pedals()];
    const right = sweep('roll', [p, s], s, 0, [0.93, -0.9, 0.01], 0.01)!;
    expect(right.device).toBe(s.id);
    expect(right.axis).toBe(0);
    expect(right.reverse).toBe(false);
    expect(right.low).toBeCloseTo(-0.9);
    expect(right.high).toBeCloseTo(0.93);
    expect(centeredValue(0.93, right)).toBe(1);
    expect(centeredValue(-0.9, right)).toBe(-1);
    expect(centeredValue(0.01, right)).toBe(0);
    expect(centeredValue(0.03, right)).toBe(0);
    // A stick that reads negative when it is pulled.
    const pull = sweep('pitch', [p, s], s, 1, [-1, 1, -0.02])!;
    expect(pull.reverse).toBe(true);
    expect(centeredValue(-1, pull)).toBe(1);
    expect(centeredValue(1, pull)).toBe(-1);
  });

  it('takes the full end of a lever from where it was left', () => {
    const s = stick();
    // Asleep at 0 although it stands at 1, the idle end.
    s.axes[5] = 0;
    const l = new AxisListener('throttle');
    l.sample(devicesIn([s]));
    for (const v of [0.98, 1, 0.5, 0, -0.5, -0.97]) {
      s.axes[5] = v;
      l.sample(devicesIn([s]));
    }
    const b = l.found!;
    expect(b.axis).toBe(5);
    expect([b.low, b.high]).toEqual([-0.97, 1]);
    expect(leverValue(1, b)).toBe(0);
    expect(leverValue(-0.97, b)).toBe(1);
    expect(leverValue(0.015, b)).toBeCloseTo(0.5, 2);
  });

  it('does not take noise or a hat for a moved axis', () => {
    const s = stick();
    const l = new AxisListener('roll');
    l.sample(devicesIn([s]));
    for (const v of [-1, LOOSE, 0.14286, LOOSE]) {
      s.axes[9] = v;
      s.axes[0] = 0.05 * v;
      l.sample(devicesIn([s]));
    }
    expect(l.found).toBeNull();
  });

  it('mirrors a control that was moved to one side only', () => {
    const p = pedals();
    const b = sweep('yaw', [p], p, 2, [0.8, 0])!;
    expect([b.low, b.middle, b.high]).toEqual([-0.8, 0, 0.8]);
  });

  it('answers smoothly over the whole way', () => {
    const b = {
      device: 'x',
      axis: 0,
      low: -1,
      middle: 0,
      high: 1,
      reverse: false,
      rest: 0.05,
      curve: 0.6,
    };
    let last = -1;
    for (let x = -1; x <= 1.0001; x += 0.01) {
      const v = centeredValue(x, b);
      expect(v).toBeGreaterThanOrEqual(last - 1e-12);
      expect(v - last).toBeLessThan(0.05);
      expect(v).toBeCloseTo(-centeredValue(-x, b), 9);
      last = v;
    }
    expect(centeredValue(0.5, b)).toBeLessThan(centeredValue(0.5, { ...b, curve: 0 }));
  });
});

describe('buttons and hats', () => {
  it('reads the eight steps of a hat', () => {
    expect(hatStep(LOOSE)).toBeNull();
    expect([-1, -0.4286, 0.1429, 0.7143].map(hatStep)).toEqual([0, 2, 4, 6]);
  });

  it('takes a new press, not one that was already held', () => {
    const s = stick();
    s.press(3);
    const l = new ButtonListener();
    l.sample(devicesIn([s]));
    l.sample(devicesIn([s]));
    expect(l.found).toBeNull();
    s.press(7);
    l.sample(devicesIn([s]));
    expect(l.found).toEqual({ device: s.id, button: 7 });
  });

  it('finds a hat, also one that was asleep, and no stick', () => {
    for (const before of [LOOSE, 0]) {
      const s = stick();
      s.axes[9] = before;
      const l = new ButtonListener();
      l.sample(devicesIn([s]));
      for (let x = 0; x <= 1; x += 0.05) {
        s.axes[0] = x;
        l.sample(devicesIn([s]));
      }
      expect(l.found).toBeNull();
      for (const v of [-0.4286, LOOSE]) {
        s.axes[9] = v;
        l.sample(devicesIn([s]));
      }
      expect(l.found).toEqual({ device: s.id, hat: 9, way: 1 });
    }
  });
});

describe('several devices in flight', () => {
  const full = { low: -1, middle: 0, high: 1, reverse: false, rest: 0.04, curve: 0 };
  function setup() {
    const [s, p] = [stick(), pedals()];
    const map = emptyMap();
    bindAxis(map, 'roll', { device: s.id, axis: 0, ...full });
    bindAxis(map, 'pitch', { device: s.id, axis: 1, ...full });
    bindAxis(map, 'throttle', { device: s.id, axis: 5, ...full, reverse: true });
    bindAxis(map, 'yaw', { device: p.id, axis: 2, ...full });
    bindAxis(map, 'brakeLeft', { device: p.id, axis: 0, ...full });
    bindButton(map, 'flapsDown', { device: s.id, button: 4 });
    bindButton(map, 'lookLeft', { device: s.id, hat: 9, way: 3 });
    bindButton(map, 'lookUp', { device: s.id, hat: 9, way: 0 });
    const actions: DeviceAction[] = [];
    const seen: number[][] = [];
    const list: (DeviceReading | null)[] = [null, s, p];
    const d = new Devices(
      map,
      (a) => actions.push(a),
      (used, idle) => seen.push([used.length, idle.length]),
      () => list,
    );
    return { s, p, map, actions, seen, list, d };
  }

  it('joins stick, throttle and pedals', () => {
    const { s, p, d, seen } = setup();
    d.update(0.016);
    d.update(0.016);
    expect(seen).toEqual([[2, 0]]);
    expect(d.state.pitch).toBe(0);
    s.axes[0] = 1;
    p.axes[2] = -1;
    d.update(0.016);
    expect([d.state.roll, d.state.yaw]).toEqual([1, -1]);
  });

  it('keeps an untouched toe brake open', () => {
    const { p, d } = setup();
    d.update(0.016);
    expect(d.state.toes.left).toBe(0);
    p.axes[0] = -1;
    d.update(0.016);
    expect(d.state.toes.left).toBe(0);
    p.axes[0] = 0;
    d.update(0.016);
    expect(d.state.toes.left).toBeCloseTo(0.5);
  });

  it('lets a lever speak only while it moves', () => {
    const { s, d } = setup();
    d.update(0.016);
    expect(d.state.throttle).toBeNull();
    d.update(0.016);
    expect(d.state.throttle).toBeNull();
    s.axes[5] = -1;
    d.update(0.016);
    expect(d.state.throttle).toBe(1);
    s.axes[5] = -0.999;
    d.update(0.016);
    expect(d.state.throttle).toBeNull();
  });

  it('reports a press once, holds with a hat, and survives unplugging', () => {
    const { s, d, actions, list } = setup();
    d.update(0.016);
    s.press(4);
    s.axes[9] = 1;
    for (let k = 0; k < 60; k++) d.update(0.016);
    expect(actions).toEqual(['flapsDown']);
    // Up and left at once.
    expect(d.state.look.x).toBeGreaterThan(1.3);
    expect(d.state.look.y).toBeGreaterThan(0.5);
    s.axes[0] = 1;
    d.update(0.016);
    list[1] = null;
    for (let k = 0; k < 60; k++) d.update(0.016);
    expect(d.state.roll).toBe(0);
    expect(d.state.look.x).toBeLessThan(0.05);
  });

  it('tells twins apart and leaves standard controllers alone', () => {
    const pad = new Fake('Pad', [0, 0, 0, 0]);
    pad.mapping = 'standard';
    const names = [...devicesIn([pad, stick(), stick()]).keys()];
    expect(names.length).toBe(2);
    expect(new Set(names).size).toBe(2);
    expect(plainName(names[0]!)).toBe('Stick');
    expect(plainName('044f-b10a-T.16000M')).toBe('T.16000M');
  });

  it('gives a control one task only', () => {
    const { map, s } = setup();
    bindAxis(map, 'yaw', { ...map.axes.roll! });
    expect(map.axes.roll).toBeUndefined();
    bindButton(map, 'view', { device: s.id, button: 4 });
    expect(map.buttons.flapsDown).toBeUndefined();
  });
});

describe('saved maps', () => {
  it('come back as they were, and bad ones are refused', () => {
    const map: ControlMap = emptyMap();
    bindAxis(map, 'roll', {
      device: 'a',
      axis: 0,
      low: -1,
      middle: 0,
      high: 1,
      reverse: true,
      rest: 0.1,
      curve: 0.5,
    });
    bindButton(map, 'view', { device: 'a', button: 1 });
    bindButton(map, 'lookUp', { device: 'a', hat: 9, way: 0 });
    expect(parseMap(JSON.parse(JSON.stringify(map)))).toEqual(map);
    const change = (f: (m: any) => void) => {
      const m = JSON.parse(JSON.stringify(map));
      f(m);
      return parseMap(m);
    };
    for (const bad of [null, 5, 'x', [], {}, { version: 2, axes: {}, buttons: {} }]) {
      expect(parseMap(bad)).toBeNull();
    }
    expect(change((m) => (m.axes.roll.high = null))).toBeNull();
    expect(change((m) => (m.axes.roll.axis = 1.5))).toBeNull();
    expect(change((m) => (m.axes.roll.middle = 1.5))).toBeNull();
    expect(change((m) => (m.axes.roll.device = 7))).toBeNull();
    expect(change((m) => (m.buttons.lookUp.way = 9))).toBeNull();
    // Unknown tasks are left out.
    expect(change((m) => (m.axes.wings = {}))).toEqual(map);
  });
});
