import { describe, expect, it } from 'vitest';
import { STARTS } from '../../src/app/start-places.ts';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { Assist, noWishes, settleInAir } from '../../src/sim/flight/assist.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { FlightRecorder } from '../../src/sim/flight/recorder.ts';
import { DEG } from '../../src/sim/math/geo.ts';
import { History, Memory } from '../../src/sim/memory.ts';
import { Avionics } from '../../src/sim/nav/avionics.ts';
import { Instruments } from '../../src/sim/systems/instruments.ts';
import { Systems } from '../../src/sim/systems/systems.ts';
import { STEP } from './flight/pilot.ts';

/** An aircraft with everything on board, in a turn with changing hands. */
function aloft() {
  const { at, heading, flying } = STARTS.bay;
  const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
  model.place(at, { heading, pitch: 0, bank: 0 }, flying!.calibrated * 1.03, 0, 2300);
  const assist = new Assist();
  assist.help = { ...HELP.assisted };
  const wish = noWishes();
  wish.throttle = settleInAir(model, assist, flying!);
  const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
  systems.reset(model, false);
  const avionics = new Avionics();
  avionics.reset(false);
  const instruments = new Instruments();
  const recorder = new FlightRecorder();
  const fly = (seconds: number, from: number) => {
    const n = Math.round(seconds / STEP);
    for (let k = 0; k < n; k++) {
      const t = from + k * STEP;
      wish.roll = Math.sin(t * 0.7);
      wish.pitch = 0.4 * Math.sin(t * 1.3);
      assist.update(model, wish, STEP);
      model.step(assist.controls, STEP);
      recorder.step(model, wish, STEP);
      if (k % 4 === 3) {
        systems.step(model, STEP * 4);
        avionics.step(model, systems, STEP * 4);
        instruments.update(model, systems, STEP * 4);
      }
    }
  };
  const state = () =>
    JSON.stringify([
      ...[model.position, model.velocity, model.attitude, model.rates, model.mass],
      ...[assist.controls, wish, systems.fuel.leftKg, systems.engine.oilF, systems.panel],
      ...[instruments.readings, model.propeller!.speed, [...model.wing.circulation]],
    ]);
  const roots = [model, assist, wish, systems, avionics, instruments];
  return { model, assist, wish, systems, recorder, fly, state, roots };
}

describe('memory', () => {
  it('puts lists, maps, numbers and nested things back, in place', () => {
    const inner = { n: 1, row: [1, 2], map: new Map([['a', { v: 1 }]]), set: new Set([1]) };
    const o = { inner, values: new Float64Array([1, 2]), data: { big: 1 }, say: () => 1 };
    const m = new Memory([o]);
    const { row, map } = inner;
    inner.n = 5;
    row.push(3);
    map.get('a')!.v = 9;
    map.set('b', { v: 2 });
    inner.set.add(2);
    o.values[0] = 7;
    o.data.big = 2;
    Object.assign(o, { inner: { n: 0 } });
    m.restore();
    expect(o.inner).toBe(inner);
    expect(inner).toMatchObject({ n: 1, row: [1, 2] });
    expect(inner.row).toBe(row);
    expect([...map]).toEqual([['a', { v: 1 }]]);
    expect([...inner.set]).toEqual([1]);
    expect([...o.values]).toEqual([1, 2]);
    // Data of the aircraft is nobody's memory.
    expect(o.data.big).toBe(2);
  });

  it('lets a flight go on exactly as it did the first time', () => {
    const a = aloft();
    a.fly(4, 0);
    const m = new Memory(a.roots);
    const at = a.state();
    a.fly(6, 4);
    const first = a.state();
    expect(first).not.toBe(at);
    a.fly(3, 11);
    m.restore();
    expect(a.state()).toBe(at);
    a.fly(6, 4);
    expect(a.state()).toBe(first);
    // It can be put back more than once.
    m.restore();
    expect(a.state()).toBe(at);
  });

  it('stays small and quick', () => {
    const a = aloft();
    a.fly(2, 0);
    let last: Memory | null = null;
    const begin = performance.now();
    for (let k = 0; k < 100; k++) last = new Memory(a.roots, last);
    const each = (performance.now() - begin) / 100;
    expect(last!.size).toBeLessThan(400);
    expect(each).toBeLessThan(2);
  });

  it('keeps every second for a while, then every third, and goes back to the one before', () => {
    const o = { t: 0 };
    const h = new History<string>([o], 600);
    for (let t = 0; t <= 400; t += 0.25) {
      o.t = t;
      h.step(t, () => `at ${t}`);
    }
    expect(h.count).toBeGreaterThan(180);
    expect(h.count).toBeLessThan(210);
    expect(h.before(370.6)).toBe(370);
    expect(100 - h.before(100)!).toBeLessThan(3.1);
    const back = h.restore(340.5)!;
    expect(back.t).toBe(340);
    expect(back.more).toBe('at 340');
    expect(o.t).toBe(340);
    expect(h.before(999)).toBe(340);
    expect(h.restore(-5)!.t).toBe(0);
  });

  it('never thins out a moment that somebody asked for', () => {
    const o = { t: 0 };
    const h = new History<null>([o], 600);
    for (let t = 0; t <= 300; t += 0.25) {
      o.t = t;
      h.step(t, () => null, t === 50.25);
    }
    expect(h.before(50.5)).toBe(50.25);
    expect(h.restore(50.25)!.t).toBe(50.25);
    expect(o.t).toBe(50.25);
  });
});

describe('the recorder', () => {
  it('knows every moment, also between two rows, and can be cut', () => {
    const a = aloft();
    const seen: { t: number; lat: number; heading: number }[] = [];
    for (let k = 0; k < 40; k++) {
      a.fly(0.25, k * 0.25);
      const { lat } = a.model.position;
      seen.push({ t: a.recorder.now, lat, heading: a.model.euler.heading / DEG });
    }
    for (const s of seen.slice(2, -1)) {
      const row = a.recorder.at(s.t)!;
      expect(Math.abs(a.recorder.place(row).lat - s.lat) * 6.4e6).toBeLessThan(0.3);
      expect(Math.abs(Math.sin((row.headingDeg - s.heading) * DEG))).toBeLessThan(0.01);
    }
    a.recorder.note('mark', 'late');
    a.recorder.cut(5);
    expect(a.recorder.now).toBe(5);
    expect(a.recorder.happened).toEqual([]);
    expect(a.recorder.at(99)!.timeS).toBeLessThanOrEqual(5);
    a.fly(1, 5);
    const rows = a.recorder.file('x', 1, 'real').rows.map((r) => r[0]!);
    for (let k = 1; k < rows.length; k++) expect(rows[k]! - rows[k - 1]!).toBeGreaterThan(0.01);
    expect(rows.at(-1)!).toBeCloseTo(6, 1);
  });
});
