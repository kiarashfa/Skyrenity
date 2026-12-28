import { describe, expect, it } from 'vitest';
import { DEG, EARTH_A, type Geo, geoDeg } from '../../src/sim/math/geo.ts';
import { AirFlow, Eddies, type Scene, windAt, windFrom } from '../../src/world/air-flow.ts';
import { blow, KNOT, SKIES, SKY_KINDS, type Weather } from '../../src/world/weather.ts';

const FLAT: Scene = {
  ground: () => 0,
  water: () => false,
  over: () => null,
  sun: () => 0.9,
};
const STILL: Weather = {
  ...SKIES.clear,
  ...{ windE: 0, windS: 0, aloftE: 0, aloftS: 0, highE: 0, highS: 0, gust: 0, thermals: 0 },
};
const HOME = geoDeg(37.6, -122.3);
const at = (east: number, height: number, south: number): Geo => ({
  lat: HOME.lat - south / EARTH_A,
  lon: HOME.lon + east / (EARTH_A * Math.cos(HOME.lat)),
  height,
});
/** The air at a place once it has settled there. */
function settled(w: Weather, scene: Partial<Scene>, p: Geo) {
  const flow = new AirFlow(() => w, { ...FLAT, ...scene });
  flow.at(p, 0, { x: 0, y: 0, z: 0 });
  return flow;
}

describe('the wind by height', () => {
  it('names winds by where they come from', () => {
    const [x, z] = blow(270, 10);
    expect(x).toBeCloseTo(10 * KNOT, 5);
    expect(z).toBeCloseTo(0, 5);
    const back = windFrom(...blow(225, 12));
    expect(back.from).toBeCloseTo(225, 5);
    expect(back.speed / KNOT).toBeCloseTo(12, 5);
  });

  it('meets the weather at its heights, rests on the ground and never leaps between', () => {
    const w = SKIES.storm;
    const out = { x: 0, z: 0 };
    windAt(w, 10, out);
    expect(out.x).toBeCloseTo(w.windE, 6);
    windAt(w, 900, out);
    expect(out.z).toBeCloseTo(w.aloftS, 6);
    windAt(w, 3000, out);
    expect(out.x).toBeCloseTo(w.highE, 6);
    windAt(w, 1, out);
    expect(Math.hypot(out.x, out.z)).toBeLessThan(0.65 * Math.hypot(w.windE, w.windS));
    let last = { x: NaN, z: NaN };
    for (let h = 0.4; h < 5000; h *= 1.01) {
      windAt(w, h, out);
      if (h > 0.41) expect(Math.hypot(out.x - last.x, out.z - last.z)).toBeLessThan(0.25);
      last = { ...out };
    }
  });
});

describe('gusts', () => {
  const eddies = new Eddies();
  const v = { x: 0, y: 0, z: 0 };

  it('have a mean square of one in each direction and no steady part', () => {
    const [sum, square] = [
      [0, 0, 0],
      [0, 0, 0],
    ];
    const n = 20000;
    for (let k = 0; k < n; k++) {
      eddies.at(k * 97.3, (k % 41) * 61, (k % 137) * 223, v);
      [v.x, v.y, v.z].forEach((c, d) => {
        sum[d]! += c / n;
        square[d]! += (c * c) / n;
      });
    }
    for (let d = 0; d < 3; d++) {
      expect(Math.abs(sum[d]!)).toBeLessThan(0.1);
      expect(square[d]!).toBeGreaterThan(0.7);
      expect(square[d]!).toBeLessThan(1.35);
    }
  });

  it('neither make nor lose air', () => {
    const e = 0.01;
    const a = { ...v };
    const slope = (d: 'x' | 'y' | 'z', p: number[]) => {
      const q = [...p];
      q['xyz'.indexOf(d)]! += e;
      eddies.at(p[0]!, p[1]!, p[2]!, v);
      eddies.at(q[0]!, q[1]!, q[2]!, a);
      return (a[d] - v[d]) / e;
    };
    for (const p of [
      [10, 300, 20],
      [900, 700, -400],
    ]) {
      const all = [slope('x', p), slope('y', p), slope('z', p)] as const;
      expect(Math.abs(all[0] + all[1] + all[2])).toBeLessThan(0.002);
      expect(Math.max(...all.map(Math.abs))).toBeGreaterThan(0.002);
    }
  });

  it('lose their rise and fall close to the ground, large ones first', () => {
    const low = new Eddies();
    low.settle(3);
    const [long, short] = [low.rise[0]!, low.rise.at(-1)!];
    expect(long).toBeLessThan(0.05);
    expect(short).toBeGreaterThan(0.6);
  });

  it('travel with the wind: a standing aircraft meets what was upwind before', () => {
    const w = { ...STILL, windE: 8, aloftE: 8, highE: 8, gust: 6 };
    const flow = settled(w, {}, at(0, 10, 0));
    const seen = { x: 0, y: 0, z: 0 };
    const later = { ...seen };
    for (let t = 0.02; t <= 1.0001; t += 0.02) flow.at(at(0, 10, 0), t, seen);
    const way = flow.steady.x * 3;
    for (let t = 1.02; t <= 4.0001; t += 0.02) flow.at(at(way, 10, 0), t, later);
    expect(later.x).toBeCloseTo(seen.x, 1);
    expect(later.z).toBeCloseTo(seen.z, 1);
  });

  it('are stronger over land than over water, and weaker high up', () => {
    const p = at(0, 60, 0);
    const land = settled(SKIES.fair, {}, p).bent.rough;
    expect(settled(SKIES.fair, { water: () => true }, p).bent.rough).toBeLessThan(0.8 * land);
    expect(settled({ ...SKIES.fair, thermals: 0 }, {}, at(0, 2500, 0)).bent.rough).toBeLessThan(
      0.6 * land,
    );
  });
});

describe('land and sky bend the air', () => {
  /** A ridge from north to south, 300 m high. */
  const ridge = (_: number, lon: number) => {
    const x = (lon - HOME.lon) * EARTH_A * Math.cos(HOME.lat);
    return 300 * Math.exp(-((x / 500) ** 2));
  };
  const west = { ...STILL, windE: 8, aloftE: 12, highE: 14 };

  it('rises on the side of a ridge that the wind meets, sinks and tumbles behind it', () => {
    const before = settled(west, { ground: ridge }, at(-420, 260, 0)).bent;
    const behind = settled(west, { ground: ridge }, at(420, 260, 0)).bent;
    expect(before.up).toBeGreaterThan(1);
    expect(before.up).toBeLessThan(8);
    expect(behind.up).toBeLessThan(-1);
    expect(behind.rough).toBeGreaterThan(2 * before.rough);
    expect(behind.open).toBeLessThan(0.85);
  });

  it('rises under clouds that are there, sinks between them, and only a little over water', () => {
    const w = { ...SKIES.towers };
    const under = (heap: number, more: Partial<Scene> = {}) =>
      settled(w, { over: () => ({ heap, rain: 0 }), ...more }, at(0, 600, 0)).bent.up;
    expect(under(1)).toBeGreaterThan(2);
    expect(under(1)).toBeLessThan(6);
    expect(under(-0.3)).toBeLessThan(-0.3);
    expect(under(1, { water: () => true })).toBeLessThan(0.4 * under(1));
    expect(under(1, { sun: () => -0.2 })).toBeLessThan(0.6 * under(1));
  });

  it('is wild inside a thundercloud, and quiet inside a plain gray sky', () => {
    const inside = (w: Weather, heap: number) =>
      settled(w, { over: () => ({ heap, rain: 0 }), water: () => true }, at(0, w.baseM + 250, 0))
        .bent;
    const [core, edge] = [inside(SKIES.storm, 1), inside(SKIES.storm, -0.3)];
    expect(core.up).toBeGreaterThan(4);
    expect(core.up).toBeLessThan(12);
    expect(edge.up).toBeLessThan(-0.5);
    expect(core.rough).toBeGreaterThan(3);
    const gray = inside(SKIES.overcast, 1);
    expect(Math.abs(gray.up)).toBeLessThan(0.2);
    expect(gray.rough).toBeLessThan(1);
  });

  it('comes down in the rain and runs away from it at the ground', () => {
    const w = { ...STILL, cover: 0.6, showers: 1, storm: 0.5 };
    // Rain to the west of the place.
    const over = (p: Geo) => ({ heap: 0, rain: p.lon < HOME.lon ? 1 : 0 });
    expect(settled(w, { over }, at(-900, 500, 0)).bent.up).toBeLessThan(-3);
    expect(settled(w, { over }, at(0, 30, 0)).bent.outE).toBeGreaterThan(3);
  });

  it('has thermals of its own on a sunny day without clouds, and hardly sinks elsewhere', () => {
    const w = { ...STILL, thermals: 1 };
    let [best, worst] = [0, 0];
    for (let k = 0; k < 900; k++) {
      const { up } = settled(w, {}, at((k % 30) * 200, 500, Math.floor(k / 30) * 200)).bent;
      best = Math.max(best, up);
      worst = Math.min(worst, up);
    }
    expect(best).toBeGreaterThan(1);
    expect(worst).toBeGreaterThan(-0.6);
  });

  it('is gentler when it is asked to be, and still when nothing may move', () => {
    const p = at(0, 80, 0);
    const flow = settled(SKIES.storm, {}, p);
    const full = Math.hypot(flow.steady.x, flow.steady.z);
    flow.ease = 0.45;
    flow.reset();
    const v = { x: 0, y: 0, z: 0 };
    flow.at(p, 1, v);
    expect(Math.hypot(flow.steady.x, flow.steady.z)).toBeLessThan(0.8 * full);
    flow.still = true;
    flow.at(p, 1.1, v);
    expect(v).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('never leaps while an aircraft flies through any sky', () => {
    for (const k of SKY_KINDS) {
      const flow = new AirFlow(() => SKIES[k], { ...FLAT, ground: ridge });
      const last = { x: NaN, y: NaN, z: NaN };
      const v = { x: 0, y: 0, z: 0 };
      for (let t = 0; t < 12; t += 1 / 240) {
        flow.at(at(-300 + 50 * t, 420, 0), t, v);
        // In one step no gust may push harder than a third of the weight.
        if (t > 0) expect(Math.hypot(v.x - last.x, v.y - last.y, v.z - last.z)).toBeLessThan(0.45);
        Object.assign(last, v);
      }
    }
  });
});

describe('asking for the air at other places', () => {
  const near = (a: { x: number; y: number; z: number }, b: typeof a, off: number) =>
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(off);

  it('gives what the aircraft would feel there', () => {
    const p = at(300, 400, -200);
    const flow = settled(SKIES.fair, {}, p);
    const [felt, told] = [
      { x: 0, y: 0, z: 0 },
      { x: 9, y: 9, z: 9 },
    ];
    flow.at(p, 0, felt);
    flow.probe(p, 0, told);
    near(told, felt, 0.02);
    // The same air a while later, where the wind has carried it.
    const { x, z } = flow.steady;
    const later = { x: 0, y: 0, z: 0 };
    flow.probe(at(300 + 2 * x, 400, -200 + 2 * z), 2, later);
    near(later, felt, 0.15);
  });

  it('does not change the flight', () => {
    const [alone, asked] = [
      settled(SKIES.towers, {}, at(0, 300, 0)),
      settled(SKIES.towers, {}, at(0, 300, 0)),
    ];
    const [a, b, other] = [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    ];
    for (let k = 1; k < 200; k++) {
      const p = at(k * 0.25, 300, 0);
      alone.at(p, k / 240, a);
      asked.at(p, k / 240, b);
      if (k % 7 === 0) asked.probe(at(k * 9, 20, 500), 5, other);
    }
    expect(b).toEqual(a);
  });

  it('finds round thermals that stay in their place, wherever one comes from', () => {
    const flow = settled({ ...STILL, thermals: 1 }, {}, at(-3000, 500, 4000));
    const up = (x: number, z: number) => {
      const v = { x: 0, y: 0, z: 0 };
      flow.probe(at(x, 500, z), 0, v);
      return flow['elsewhere'].bent.up;
    };
    let best = { x: 0, z: 0, up: 0 };
    for (let k = 0; k < 2500; k++) {
      const [x, z] = [(k % 50) * 90, Math.floor(k / 50) * 90];
      const u = up(x, z);
      if (u > best.up) best = { x, z, up: u };
    }
    for (const step of [30, 10, 3]) {
      for (let k = 0; k < 49; k++) {
        const [x, z] = [best.x + ((k % 7) - 3) * step, best.z + (Math.floor(k / 7) - 3) * step];
        const u = up(x, z);
        if (u > best.up) best = { x, z, up: u };
      }
    }
    const sides = [
      up(best.x + 150, best.z),
      up(best.x - 150, best.z),
      up(best.x, best.z + 150),
      up(best.x, best.z - 150),
    ];
    expect(Math.max(...sides) - Math.min(...sides)).toBeLessThan(0.15 * best.up);
  });
});

it('turns degrees the right way', () => {
  expect(windFrom(0, 5).from).toBeCloseTo(0, 5);
  expect(windFrom(-5, 0).from).toBeCloseTo(90, 5);
  expect(Math.sin(90 * DEG)).toBe(1);
});
