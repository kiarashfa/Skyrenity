import { describe, expect, it } from 'vitest';
import { fogOfHour, fogReach } from '../../src/world/fog.ts';
import { type Land, LAND_LOW } from '../../src/world/land.ts';
import { Storm } from '../../src/world/storm.ts';
import { Soak } from '../../src/world/weather.ts';

/** Always the same numbers by chance. */
function dice(seed = 1): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('storm', () => {
  it('lets the thunder follow the flash by three seconds for each kilometer', () => {
    const storm = new Storm(dice());
    const flashes: { at: number; way: number }[] = [];
    const heard: { at: number; way: number }[] = [];
    let count = 0;
    for (let t = 0; t < 300; t += 1 / 60) {
      for (const { way } of storm.update(1 / 60, 1)) heard.push({ at: t, way });
      if (storm.count === count) continue;
      count = storm.count;
      flashes.push({ at: t, way: Math.hypot(storm.strike!.x, storm.strike!.z) });
    }
    expect(flashes.length).toBeGreaterThan(30);
    expect(flashes.length).toBeLessThan(75);
    expect(heard.length).toBeGreaterThan(10);
    for (const h of heard) {
      const flash = flashes.find((f) => Math.abs(f.way - h.way) < 1e-6)!;
      expect(h.at - flash.at).toBeCloseTo(h.way / 340, 1);
    }
  });

  it('is dark and silent without a storm, and goes dark after each flash', () => {
    const storm = new Storm(dice(3));
    for (let k = 0; k < 6000; k++) expect(storm.update(1 / 60, 0)).toEqual([]);
    expect(storm.count).toBe(0);
    while (!storm.count) storm.update(1 / 60, 1);
    expect(storm.light).toBeGreaterThan(0.4);
    for (let k = 0; k < 120; k++) storm.update(1 / 60, 0);
    expect(storm.light).toBeLessThan(0.002);
  });
});

/** A coast from north to south with a ridge of 400 m behind it, open in one place. */
function coast(gap: boolean): Land {
  const size = 480;
  const heights = new Uint16Array(size * size);
  const sea = { width: size, height: size, data: new Uint8Array(size * size * 4) };
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const ridge = i >= 160 && i < 200 && !(gap && j >= 220 && j < 260);
      heights[j * size + i] = -LAND_LOW + (ridge ? 400 : 0);
      sea.data[4 * (j * size + i) + 3] = i < 150 ? 255 : 0;
    }
  }
  const entry = { file: '', bytes: 0, west: -2.14, east: -2.12, south: 0.7, north: 0.72 };
  return { entry, width: size, height: size, heights, sky: new Uint8Array(1), sea };
}

describe('fog', () => {
  it('flows through a gap in the hills and not over them', () => {
    const at = (r: NonNullable<ReturnType<typeof fogReach>>, i: number, j: number) =>
      r.data[2 * (j * r.width + i)]!;
    const open = fogReach(coast(true))!;
    const shut = fogReach(coast(false))!;
    expect(at(open, 5, 30)).toBe(0);
    // Right behind the gap, and at its side.
    expect(at(open, 28, 30)).toBeLessThan(120);
    expect(at(shut, 28, 30)).toBeGreaterThan(400);
    expect(at(open, 28, 40)).toBeGreaterThan(at(open, 28, 30));
    // Farther inland it needs more and more height.
    expect(at(open, 50, 30)).toBeGreaterThan(at(open, 28, 30));
  });

  it('burns off by midday and comes back at night', () => {
    expect(fogOfHour(5)).toBe(1);
    expect(fogOfHour(14)).toBeLessThan(0.35);
    expect(fogOfHour(22)).toBe(1);
    expect(fogOfHour(29)).toBe(fogOfHour(5));
    for (let h = 0; h < 24; h += 0.1) {
      expect(Math.abs(fogOfHour(h + 0.1) - fogOfHour(h))).toBeLessThan(0.04);
    }
  });
});

it('ground gets wet quickly and dries slowly', () => {
  const soak = new Soak();
  for (let t = 0; t < 60; t++) soak.step(1, { rain: 0.6, snow: 0 });
  expect(soak.wet).toBeGreaterThan(0.7);
  for (let t = 0; t < 60; t++) soak.step(1, { rain: 0, snow: 0 });
  expect(soak.wet).toBeGreaterThan(0.6);
  expect(soak.white).toBe(0);
});
