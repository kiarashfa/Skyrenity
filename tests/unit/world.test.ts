import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { frameDivider, Governor, LEVELS, START_LEVEL } from '../../src/render/quality.ts';
import { DEG, geoDeg, LocalFrame } from '../../src/sim/math/geo.ts';
import { latToV, tileSpan, tileU, tileV, vToLat } from '../../src/sim/math/mercator.ts';
import { pictureLevels } from '../../src/world/bc1.ts';
import { packChannel } from '../../src/world/bc4.ts';
import { shapeOf, sortHouses } from '../../src/world/building-shape.ts';
import { buildParts } from '../../src/world/building-parts.ts';
import { FLATS, ROW } from '../../src/world/facade-plan.ts';
import { buildCity, readCity, triangulate } from '../../src/world/city.ts';
import { buildBridges, buildRoads, readRoads } from '../../src/world/roads.ts';
import { MAP_RADIUS, settle } from '../../src/world/true-place.ts';
import { boatAt, type HarborIndex, movers } from '../../src/world/harbors.ts';
import {
  CAR_KINDS,
  CarChains,
  carKind,
  carWays,
  FLOWS,
  laneFlow,
  laneMarks,
} from '../../src/world/cars.ts';
import { type AirfieldHeader, fillPlaces, readAirfield } from '../../src/world/airfields.ts';
import { plantTrees, readTrees } from '../../src/world/trees.ts';
import { readLand, readSea } from '../../src/world/land.ts';
import { waveField } from '../../src/render/terrain/waves.ts';
import { sunDirection } from '../../src/world/sun.ts';
import { pictureType, readTile, surfaceMap } from '../../src/world/tile-decode.ts';
import {
  CELLS,
  GroundHeights,
  HEIGHT_SIDE,
  KINDS_SIDE,
  type PackIndex,
  type TileInfo,
  tileKey,
  TileTree,
  waterMask,
} from '../../src/world/tiles.ts';

const N = HEIGHT_SIDE;

function tileFile(height: (i: number, j: number) => number, kinds = true): ArrayBuffer {
  const step = 0.02;
  const q = Array.from({ length: N * N }, (_, k) =>
    Math.round((height(k % N, Math.floor(k / N)) + 10) / step),
  );
  const rest = 2 * N * N + CELLS * CELLS;
  const packed = new Uint8Array(rest + (kinds ? KINDS_SIDE * KINDS_SIDE * 2 : 0));
  for (let j = 0, k = 0; j < N; j++) {
    for (let i = 0; i < N; i++, k++) {
      const guess = (i ? q[k - 1]! : 0) + (j ? q[k - N]! : 0) - (i && j ? q[k - N - 1]! : 0);
      const d = ((((q[k]! - guess + 32768) % 65536) + 65536) % 65536) - 32768;
      const f = d >= 0 ? 2 * d : -2 * d - 1;
      packed[k] = f & 255;
      packed[N * N + k] = f >> 8;
    }
  }
  packed[2 * N * N + 5] = 255;
  // The second half holds trees and bare ground: all trees, then 3 of 7 with 1 of 7.
  if (kinds) packed.set([0, 0x70, 0x31], rest + KINDS_SIDE * KINDS_SIDE);
  const body = deflateRawSync(packed);
  const out = new Uint8Array(20 + body.length + 3);
  const v = new DataView(out.buffer);
  out.set([0x53, 0x4b, 0x54, 0x31]);
  v.setUint32(4, body.length, true);
  v.setUint32(8, 3, true);
  v.setFloat32(12, -10, true);
  v.setFloat32(16, step, true);
  out.set(body, 20);
  out.set([1, 2, 3], 20 + body.length);
  return out.buffer;
}

describe('tile files', () => {
  it('unpack to the same heights, water and picture', async () => {
    const f = (i: number, j: number) =>
      400 * Math.sin(i / 9) * Math.cos(j / 7) + 400 + (i === 60 ? 90 : 0);
    const t = await readTile(tileFile(f));
    let worst = 0;
    t.heights.forEach((h, k) => {
      worst = Math.max(worst, Math.abs(h - f(k % N, Math.floor(k / N))));
    });
    expect(worst).toBeLessThan(0.011);
    expect([t.water[4], t.water[5]]).toEqual([0, 255]);
    expect([...t.picture]).toEqual([1, 2, 3]);
    expect([...t.kinds.slice(0, 12)]).toEqual([0, 0, 0, 0, 0, 255, 0, 0, 0, 109, 0, 36]);
  });

  it('may end before the map of ground kinds', async () => {
    const t = await readTile(tileFile(() => 5, false));
    expect(t.kinds).toHaveLength(KINDS_SIDE * KINDS_SIDE * 4);
    expect(Math.max(...t.kinds)).toBe(0);
  });

  it('give slopes that lean away from rising ground', () => {
    const rising = Float32Array.from({ length: N * N }, (_, k) => (k % N) * 10);
    const s = surfaceMap(rising, new Uint8Array(CELLS * CELLS), 10, 10);
    expect(s[0]! / 127.5 - 1).toBeCloseTo(-Math.SQRT1_2, 1);
    expect(s[1]! / 127.5 - 1).toBeCloseTo(0, 1);
  });
});

describe('tile pictures', () => {
  const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

  it('tells AVIF and WebP apart by their first bytes', () => {
    expect(pictureType(bytes('\0\0\0 ftypavif'))).toBe('image/avif');
    expect(pictureType(bytes('RIFF\x10\0\0\0WEBPVP8 '))).toBe('image/webp');
  });
});

describe('BC4 blocks', () => {
  it('keep one channel within half a step of its range', () => {
    const px = Uint8ClampedArray.from({ length: 64 }, (_, k) =>
      k % 4 === 2 ? 40 + (((k >> 2) * 53) % 97) : 9,
    );
    const out = new Uint8Array(8);
    packChannel(px, 4, 2, out, 0, 8);
    const [hi, lo] = [out[0]!, out[1]!];
    for (let k = 0; k < 16; k++) {
      const group = out.subarray(2 + (k >> 3) * 3, 5 + (k >> 3) * 3);
      const bits = group[0]! | (group[1]! << 8) | (group[2]! << 16);
      const code = (bits >> ((k & 7) * 3)) & 7;
      const s = code === 0 ? 0 : code === 1 ? 7 : code - 1;
      expect(Math.abs(hi + ((lo - hi) * s) / 7 - px[4 * k + 2]!)).toBeLessThanOrEqual(
        (hi - lo) / 14 + 0.01,
      );
    }
  });
});

describe('the map of the region', () => {
  it('unpacks heights and open sky', async () => {
    const [w, h] = [5, 4];
    const height = (i: number, j: number) => 100 + 30 * i - 20 * j + (i === 2 ? 400 : 0);
    const raw = new Uint8Array(w * h * 3);
    for (let j = 0, k = 0; j < h; j++) {
      for (let i = 0; i < w; i++, k++) {
        const guess =
          (i ? height(i - 1, j) : 0) +
          (j ? height(i, j - 1) : 0) -
          (i && j ? height(i - 1, j - 1) : 0);
        const d = height(i, j) - guess;
        const f = d >= 0 ? 2 * d : -2 * d - 1;
        raw[k] = f & 255;
        raw[w * h + k] = f >> 8;
      }
      raw[2 * w * h + j * w] = 252;
      raw[2 * w * h + j * w + 3] = 256 - 128;
    }
    const body = deflateRawSync(raw);
    const file = new Uint8Array(12 + body.length);
    file.set([0x53, 0x4b, 0x4c, 0x31, w, 0, 0, 0, h, 0, 0, 0]);
    file.set(body, 12);
    const entry = { file: '', bytes: 0, west: 0, east: 1, south: 0, north: 1 };
    const land = await readLand(file.buffer, entry);
    expect([...land.heights]).toEqual(
      Array.from({ length: w * h }, (_, k) => height(k % w, Math.floor(k / w))),
    );
    expect([...land.sky.slice(0, 5)]).toEqual([255, 255, 255, 125, 125]);
  });
});

describe('the map of the water', () => {
  it('puts its four layers side by side', async () => {
    const [w, h] = [3, 2];
    const raw = new Uint8Array(w * h * 4);
    // Each layer starts its rows at 10, 20, 30, 40 and goes up by one.
    for (let p = 0; p < 4; p++)
      for (let j = 0; j < h; j++) raw.set([10 * (p + 1), 1, 1], (p * h + j) * w);
    const body = deflateRawSync(raw);
    const file = new Uint8Array(12 + body.length);
    file.set([0x53, 0x4b, 0x53, 0x31, w, 0, 0, 0, h, 0, 0, 0]);
    file.set(body, 12);
    const sea = await readSea(file.buffer);
    expect([...sea.data.slice(0, 8)]).toEqual([10, 20, 30, 40, 11, 21, 31, 41]);
    expect([...sea.data.slice(-4)]).toEqual([12, 22, 32, 42]);
  });
});

describe('waves', () => {
  const n = 64;
  const f = waveField(n, { tile: 40, longest: 14, shortest: 2.5, spread: 4, seed: 5 });
  const at = (i: number, j: number, k: number) => f[4 * (((j + n) % n) * n + ((i + n) % n)) + k]!;

  it('have slopes with a mean square of one, more along the wind than across it', () => {
    let [x, y, both, height] = [0, 0, 0, 0];
    for (let p = 0; p < f.length; p += 4) {
      x += f[p]! ** 2;
      y += f[p + 1]! ** 2;
      both += f[p + 3]!;
      height += f[p + 2]!;
    }
    expect((x + y) / n ** 2).toBeCloseTo(1, 4);
    expect(both / n ** 2).toBeCloseTo(1, 4);
    expect(x).toBeGreaterThan(1.5 * y);
    expect(Math.abs(height / n ** 2)).toBeLessThan(1e-3);
  });

  it('have slopes that belong to their heights, also across the seam', () => {
    // Differences of heights against slopes: one factor has to fit everywhere.
    let [up, down] = [0, 0];
    let [wrong, all] = [0, 0];
    const pairs: [number, number][] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        pairs.push([at(i + 1, j, 2) - at(i - 1, j, 2), at(i, j, 0)]);
        pairs.push([at(i, j + 1, 2) - at(i, j - 1, 2), at(i, j, 1)]);
      }
    }
    for (const [d, s] of pairs) [up, down] = [up + d * s, down + s * s];
    for (const [d, s] of pairs) [wrong, all] = [wrong + (d - (up / down) * s) ** 2, all + d * d];
    expect(up).toBeGreaterThan(0);
    expect(wrong / all).toBeLessThan(0.08);
  });
});

describe('buildings', () => {
  /** Outlines counterclockwise, in meters east and north. */
  const house = [10, 10, 22, 10, 22, 18, 10, 18];
  const corner = [30, 30, 50, 30, 50, 40, 40, 40, 40, 50, 30, 50];
  const part = (kind: number) => ({
    count: Uint8Array.of(4, 6),
    height: Float32Array.of(9, 6),
    base: Float32Array.of(20, 25),
    look: Uint8Array.of(200, 100, 50, kind, 10, 20, 30, 0),
    corners: Float32Array.from([...house, ...corner]),
  });

  it('are unpacked from differences', async () => {
    const steps = [house, corner].map((o) => o.map((v) => v * 4));
    const n = 2;
    const m = 10;
    const raw = new Uint8Array(9 * n + 6 * m);
    raw.set([4, 6, 90, 60, 0, 0, 1200 & 255, 1250 & 255, 1200 >> 8, 1250 >> 8]);
    raw.set([200, 10, 100, 20, 50, 30, 8, 0], 5 * n);
    for (let axis = 0, at = 9 * n; axis < 2; axis++, at += 3 * m) {
      let c = 0;
      for (const o of steps) {
        for (let i = axis; i < o.length; i += 2, c++) {
          const d = o[i]! - (i > 1 ? o[i - 2]! : 0);
          const f = d >= 0 ? 2 * d : -2 * d - 1;
          raw[at + c] = f & 255;
          raw[at + m + c] = f >> 8;
        }
      }
    }
    const body = deflateRawSync(raw);
    const file = new Uint8Array(12 + body.length);
    file.set([0x53, 0x4b, 0x43, 0x31, n, 0, 0, 0, m, 0, 0, 0]);
    file.set(body, 12);
    const city = await readCity(file.buffer);
    expect([...city.corners]).toEqual([...house, ...corner]);
    expect([...city.height]).toEqual([9, 6]);
    expect([...city.base]).toEqual([20, 25]);
    expect([...city.look]).toEqual([200, 100, 50, 8, 10, 20, 30, 0]);
  });

  it('cut roofs with an inner corner into triangles that cover them once', () => {
    const t = triangulate(corner, 0, 6);
    let area = 0;
    for (let k = 0; k < t.length; k += 3) {
      const [a, b, c] = [t[k]! * 2, t[k + 1]! * 2, t[k + 2]! * 2];
      const one =
        ((corner[b]! - corner[a]!) * (corner[c + 1]! - corner[a + 1]!) -
          (corner[b + 1]! - corner[a + 1]!) * (corner[c]! - corner[a]!)) /
        2;
      expect(one).toBeGreaterThan(0);
      area += one;
    }
    expect(t).toHaveLength(12);
    expect(area).toBeCloseTo(300);
  });

  for (const [name, kind] of [
    ['flat', 0],
    ['hipped', 1 << 3],
    ['gabled', 2 << 3],
  ] as const) {
    it(`close ${name} houses, with every side facing outward`, () => {
      const m = buildCity(part(kind), 100);
      const at = (v: number) => [
        m.place[4 * v]! / 4,
        m.place[4 * v + 2]! / 10 - 20,
        m.place[4 * v + 1]! / 4,
      ];
      let volume = 0;
      let top = 0;
      for (let k = 0; k < m.ends[0]!; k += 3) {
        const [a, b, c] = [0, 1, 2].map((i) => at(m.index[k + i]!)) as [
          number[],
          number[],
          number[],
        ];
        top = Math.max(top, a[1]!, b[1]!, c[1]!);
        // Around a point on the floor: only the missing floor adds nothing.
        volume +=
          (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) -
            a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) +
            a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) /
          6;
      }
      expect(volume).toBeGreaterThan(12 * 8 * 7);
      expect(volume).toBeLessThan(12 * 8 * 9.01);
      expect(top).toBeGreaterThan(8.9);
      expect(top).toBeLessThan(10.6);
      expect(m.low).toBe(20);
    });
  }
});

describe('parts of buildings', () => {
  const square_ = (x: number, y: number, w: number, d: number) => [
    ...[x, y, x + w, y],
    ...[x + w, y + d, x, y + d],
  ];
  /** Buildings of one kind: a house, an L, a large block, a triangle. */
  const town = (mark: number) => {
    const outlines = [
      square_(10, 10, 12, 8),
      [30, 30, 50, 30, 50, 40, 40, 40, 40, 50, 30, 50],
      square_(100, 100, 45, 30),
      [150, 10, 165, 10, 155, 22],
    ];
    return {
      count: Uint8Array.from(outlines, (o) => o.length / 2),
      height: Float32Array.of(9, 7, 24, 5),
      base: Float32Array.of(20, 25, 5, 0),
      look: Uint8Array.from(outlines.flatMap((_, k) => [200, 100, 50 + k, mark])),
      corners: Float32Array.from(outlines.flat()),
    };
  };
  const marks = Array.from({ length: 48 }, (_, k) => (k % 24) | (k < 24 ? 0 : 32));

  it('can be made for every kind of building and roof', () => {
    for (const mark of marks) {
      const m = buildParts(town(mark), 200, 1, 0, 0)!;
      expect([...m.place].every(Number.isFinite)).toBe(true);
      expect(Math.max(...m.index)).toBeLessThan(m.place.length / 3);
      expect(m.ends[0]).toBeLessThanOrEqual(m.ends[1]);
      expect(m.ends[2]).toBe(m.index.length);
      // Nothing stands far away from its building or high above it.
      expect(m.radius).toBeLessThan(130);
      expect(m.middle[1] + m.radius).toBeLessThan(200);
    }
  });

  it('are the same each time, and each building belongs to one small square', () => {
    const all = buildParts(town(2), 200, 1, 0, 0)!;
    expect(buildParts(town(2), 200, 1, 0, 0)).toEqual(all);
    let count = 0;
    for (let k = 0; k < 16; k++)
      count += buildParts(town(2), 200, 4, k % 4, k >> 2)?.index.length ?? 0;
    expect(count).toBe(all.index.length);
  });

  it('leave whole windows between the corners of a building', () => {
    for (const mark of marks) {
      const city = town(mark);
      let from = 0;
      city.count.forEach((c, b) => {
        const s = shapeOf(city, b, from);
        from += c;
        s.fields.forEach((f) => expect(Math.abs(f - Math.round(f))).toBeLessThan(1e-6));
        expect(s.fields.at(-1)! - s.fields[0]!).toBeGreaterThan(0);
        expect(Math.min(...s.fields)).toBeGreaterThanOrEqual(0);
      });
    }
  });

  it('turn small houses of flats into town houses, but no large or tall ones', () => {
    const many = { ...town(FLATS), look: new Uint8Array(16) };
    let town_ = 0;
    for (let k = 0; k < 200; k++) {
      many.look.set([0, 1, 2, 3].flatMap((b) => [k, b, 9, FLATS]));
      sortHouses(many);
      if ((many.look[3]! & 7) === ROW) town_++;
      expect(many.look[11]! & 7).toBe(FLATS);
    }
    expect(town_).toBeGreaterThan(90);
    expect(town_).toBeLessThan(160);
  });
});

describe('cars', () => {
  const road = (points: number[]) => ({
    count: Uint8Array.of(points.length / 2),
    kind: Uint8Array.of(0),
    points: Float32Array.from(points),
    deck: null,
    ground: null,
    edges: null,
  });

  it('give a place the same number in both squares that share it', () => {
    const [west, east] = [
      carWays(road([500, 400, 970, 420]), 970, 5230, 12660, 1),
      carWays(road([0, 420, 300, 500]), 970, 5231, 12660, 1),
    ];
    expect(west.end[0]).toBe(east.start[0]);
    expect(west.start[0]).not.toBe(east.end[0]);
    // Points lie close enough together to follow the ground.
    expect(Math.max(...west.along.slice(1).map((v, k) => v - west.along[k]!))).toBeLessThan(24.1);
    expect(west.along.at(-1)).toBeCloseTo(Math.hypot(470, 20), 2);
  });

  it('come in the right mix for each place', () => {
    const names = Object.keys(CAR_KINDS);
    const seen = (where: 'town' | 'freeway' | 'parked') =>
      new Set(Array.from({ length: 2000 }, (_, k) => names[carKind(k / 2000, where)]));
    expect(seen('town').has('semi')).toBe(false);
    expect(seen('freeway').has('semi')).toBe(true);
    expect(seen('parked').has('bus')).toBe(false);
    expect(seen('town').size).toBe(names.length - 1);
    // Rounding at the upper end must not lead out of the list.
    expect(names[carKind(1, 'freeway')]).toBeDefined();
  });

  it('leave a way just when they enter the next one', () => {
    const flow = FLOWS[0]!;
    const [a, b, c] = [0.13, 0.71, 0.42];
    const first = laneFlow(flow, 640, a, b, 0)!;
    // The moment at which a car reaches the end of the first piece.
    const speed = (flow.speed * first.gap) / flow.gap;
    let last = first.first;
    while (last + first.gap < 640) last += first.gap;
    const time = (640 - last) / speed;
    const next = laneFlow(flow, 510, b, c, time)!;
    expect(Math.min(next.first, next.gap - next.first)).toBeLessThan(0.02);
    expect(Math.abs(first.gap - flow.gap)).toBeLessThan(flow.gap * 0.1);
    expect(laneFlow(flow, 8, a, b, 0)).toBeNull();
  });

  it('stay the same car from one piece of road to the next', () => {
    for (const kind of [0, 4]) {
      // Three pieces of one road through two squares. The points of the middle one run the other way
      // where traffic goes in both directions; on freeways they always follow it.
      const middle = kind ? [970, 430, 700, 420] : [700, 420, 970, 430];
      const pieces = [
        carWays(road([100, 400, 700, 420]), 970, 5230, 12660, 1),
        carWays(road(middle), 970, 5230, 12660, 1),
        carWays(road([0, 430, 520, 470]), 970, 5231, 12660, 1),
      ];
      const flow = FLOWS[kind]!;
      const chains = new CarChains();
      for (const p of pieces) p.kind[0] = kind;
      for (const k of [0, 2, 1]) chains.add(pieces[k]!);
      const long = pieces.map((p) => p.along.at(-1)!);
      /** Cars of a piece by their number: way from its start in the direction of travel. */
      const cars = (k: number, back: boolean, time: number) => {
        const [s, e] = laneMarks(pieces[k]!, 0, back);
        const { chain, shift } = chains.link(pieces[k]!, 0, back);
        const f = laneFlow(flow, long[k]!, s, e, time)!;
        const out = new Map<number, number>();
        for (let j = 0, x = f.first; x < long[k]!; j++, x += f.gap)
          out.set(f.passed - j - shift, x);
        return { chain, out };
      };
      for (const [from, to, a, b] of [
        [0, 1, false, !!kind],
        [1, 2, !!kind, false],
        ...(kind
          ? [
              [2, 1, true, false],
              [1, 0, false, true],
            ]
          : []),
      ] as [number, number, boolean, boolean][]) {
        let passed = 0;
        for (let t = 1000; t < 1040; t += 0.1) {
          const [x, y] = [cars(from, a, t), cars(to, b, t + 0.1)];
          expect(x.chain).toBe(y.chain);
          // A car right before the end is right behind the start a moment later.
          for (const [id, at] of x.out) {
            if (at < long[from]! - 1) continue;
            expect(y.out.get(id)).toBeLessThan(5);
            passed++;
          }
        }
        expect(passed).toBeGreaterThan(2);
      }
      for (const p of pieces) chains.remove(p);
    }
  });
});

describe('ships', () => {
  const index: HarborIndex = {
    zoom: 13,
    tiles: [],
    ways: [
      {
        class: 'ferry',
        speed: 10,
        ships: 2,
        points: [37.8, -122.4, 37.81, -122.4, 37.81, -122.41],
      },
      { class: 'cargo', speed: 0, ships: 1, points: [37.75, -122.35, 37.76, -122.35] },
    ],
    circles: [[37.83, -122.42, 300]],
  };
  const deg = (g: { lat: number; lon: number }) => [g.lat / DEG, g.lon / DEG] as const;
  // Two legs of about 1112 and 878 m, and 90 s of rest at the end.
  const trip = 1990 / 10 + 90;

  it('go there, rest and come back without jumps', () => {
    const ship = movers(index)[0]!;
    expect(deg(ship.at(0).place)[0]).toBeCloseTo(37.8, 5);
    expect(deg(ship.at(trip - 45).place)[1]).toBeCloseTo(-122.41, 4);
    expect(ship.at(trip - 45).speed).toBe(0);
    let before = ship.at(0).place;
    for (let t = 1; t < 2.2 * trip; t++) {
      const { place } = ship.at(t);
      const step = Math.hypot(place.lat - before.lat, (place.lon - before.lon) * 0.79) * 6.371e6;
      expect(step).toBeLessThan(13);
      before = place;
    }
  });

  it('turn around slowly and never jump to another heading', () => {
    const ship = movers(index)[0]!;
    const heading = (t: number) => {
      const { place, ahead } = ship.at(t);
      return Math.atan2((ahead.lon - place.lon) * Math.cos(place.lat), ahead.lat - place.lat);
    };
    // Off to the north, and back to the south after the turn at the far end.
    expect(Math.cos(heading(5))).toBeCloseTo(1, 3);
    expect(Math.cos(heading(2 * trip - 95))).toBeCloseTo(-1, 3);
    for (let t = 0; t < 2.2 * trip; t++) {
      // The bend of this short way is a right angle; the ship takes it in several seconds.
      expect(Math.cos(heading(t + 1) - heading(t))).toBeGreaterThan(0.95);
    }
  });

  it('lie still at anchor and sail around in circles', () => {
    const all = movers(index);
    expect(all.map((m) => m.kind)).toEqual(['ferry', 'ferry', 'tanker', 'sailing']);
    expect(all[2]!.at(0).place).toEqual(all[2]!.at(1000).place);
    for (const t of [0, 100, 777]) {
      const [lat, lon] = deg(all[3]!.at(t).place);
      const way = Math.hypot((lat - 37.83) * 111_195, (lon + 122.42) * 111_195 * 0.79);
      expect(way).toBeGreaterThan(140);
      expect(way).toBeLessThan(330);
    }
  });

  it('fit their berths', () => {
    expect(boatAt(6, 10)).toBe('skiff');
    expect(boatAt(12, 10)).toBe('sail');
    expect(boatAt(12, 250)).toBe('motor');
  });
});

describe('airfields', () => {
  const header: AirfieldHeader = {
    corners: 3,
    triangles: 1,
    thick: 0,
    aircraft: [[4, 10, 2.5, -20, 270, 17]],
    lamps: [[1, 2, 3, 298, 3.17]],
  };
  const file = (places: number[]) => {
    const raw = new Uint8Array(16 * 3 + 12);
    new Float32Array(raw.buffer, 0, 9).set(places);
    raw.set([200, 100, 50, 0], 36);
    new Uint32Array(raw.buffer, 48, 3).set([0, 1, 2]);
    const text = new TextEncoder().encode(JSON.stringify(header));
    const body = deflateRawSync(raw);
    const out = new Uint8Array(8 + text.length + body.length);
    out.set([0x53, 0x4b, 0x4f, 0x31, text.length & 255, text.length >> 8]);
    out.set(text, 8);
    out.set(body, 8 + text.length);
    return out.buffer;
  };

  it('are unpacked with their aircraft and lamps', async () => {
    const places = [0, 1, 2, 3, 4, 5, 6, 7, 8.5];
    const f = await readAirfield(file(places));
    expect(f.header).toEqual(header);
    expect([...f.places]).toEqual(places);
    expect([...f.colors.subarray(0, 4)]).toEqual([200, 100, 50, 0]);
    expect([...f.faces]).toEqual([0, 1, 2]);
  });

  it('put the nose wheel of any aircraft on the mark', () => {
    const kind = (name: string, often: number, wheel: number) => ({
      name,
      class: 'jet',
      often,
      wheel,
      length: 30,
      body: [3, 2] as [number, number],
      fin: [-15, -10, 4, 9] as [number, number, number, number],
      from: 0,
      triangles: 1,
    });
    const kinds = [
      { ...kind('heavy', 1, 20), class: 'heavy' },
      kind('jet', 3, 12.8),
      kind('prop', 1, 10),
    ];
    const place = (chance: number): [number, number, number, number, number, number] => [
      3,
      100,
      5,
      50,
      90,
      chance,
    ];
    const all = {
      ...header,
      aircraft: [place(0), place(255), place(3 * 256 + 255), [0, 0, 0, 0, 0, 0]],
    };
    const parked = fillPlaces(all as AirfieldHeader, kinds);
    // Nothing fits on the small place. One in four on the others is the smaller aircraft.
    expect(parked.map((p) => p.kind)).toEqual([1, 2, 2]);
    expect(parked[0]!.spot).toEqual([100, 5, 50, 90]);
    expect(parked[1]!.spot[0]).toBeCloseTo(102.8);
    expect(parked[1]!.spot[2]).toBeCloseTo(50);
    expect(parked[2]!.chance).toBe(3);
  });

  it('refuse other files', async () => {
    await expect(readAirfield(new ArrayBuffer(16))).rejects.toThrow('Not an airfield file');
  });
});

describe('trees', () => {
  // Three trees in the second field, one in the last.
  const place = [5, 5 + 64 * 3, 4095, 0];
  const size = [10, 40, 20, 0];
  const look = [4 | (4 << 3), 0 | (12 << 3), 7, 1 | (2 << 3)];
  const file = () => {
    const [n, fields] = [4, 256];
    const raw = new Uint8Array(2 * fields + 4 * n);
    raw[1] = 3;
    raw[255] = 1;
    place.forEach((p, k) => {
      const d = k === 0 || k === 3 ? p : p - place[k - 1]!;
      raw[2 * fields + k] = d & 255;
      raw[2 * fields + n + k] = d >> 8;
      raw[2 * fields + 2 * n + k] = size[k]!;
      raw[2 * fields + 3 * n + k] = look[k]!;
    });
    const body = deflateRawSync(raw);
    const out = new Uint8Array(8 + body.length);
    out.set([0x53, 0x4b, 0x46, 0x31, n]);
    out.set(body, 8);
    return out.buffer;
  };

  it('are unpacked field by field, large ones first', async () => {
    const t = await readTrees(file());
    expect([t.count[0], t.count[1], t.count[255]]).toEqual([0, 3, 1]);
    expect([...t.kind]).toEqual([0, 4, 7, 1]);
    expect(t.height[0]).toBeCloseTo(3 * 1.0353 ** 40, 3);
    expect([...t.radius]).toEqual([4, 2, 1, 1.5]);
    // The second field lies east of the first one.
    expect([t.east[0], t.south[0]]).toEqual([64 + 5, 3]);
    expect([t.east[2], t.south[2]]).toEqual([64 + 63, 63]);
    expect([t.east[3], t.south[3]]).toEqual([15 * 64, 15 * 64]);
  });

  it('stand on the ground tile below them and take its color', async () => {
    const heights = new Float32Array(131 * 131);
    // Rises by 1 m from column to column.
    for (let k = 0; k < heights.length; k++) heights[k] = (k % 131) - 1;
    const pixels = new Uint8ClampedArray(256 * 256 * 4);
    for (let k = 0; k < pixels.length; k += 4) pixels.set([10, 20, 30, 255], k);
    const at = { z: 14, x: 2620, y: 6330 };
    const list = await readTrees(file());
    const { data, low, high } = plantTrees(list, at, [{ ...at, heights, pixels }]);
    const foot = (data[1]! & 0xffff) * 0.1 - 100;
    const east = (data[0]! & 0xffff) / 32768;
    expect(foot).toBeCloseTo(east * 128, 0);
    expect(east * 1024).toBeGreaterThanOrEqual(69);
    expect(east * 1024).toBeLessThan(70);
    expect(data[2]! & 0xffffff).toBe(10 | (20 << 8) | (30 << 16));
    expect(data[2]! >>> 24).toBe(80);
    // Places are rounded to 1/32768 of the side.
    expect(low[1]).toBeCloseTo(east * 128, 0);
    expect(high[1]! - foot).toBeGreaterThan(list.height[0]! - 1);
    expect(low[0]).toBeGreaterThan(high[0]!);
    // Nothing grows on an outline that has to stay bare; all others keep their size.
    const span = tileSpan(at.z);
    const [u, v] = [tileU(at.z, at.x) + east * span, tileV(at.z, at.y)];
    const wide = span / 2000;
    const ring = [u - wide, v, u + wide, v, u + wide, v - span / 100, u - wide, v - span / 100];
    const bare = plantTrees(list, at, [{ ...at, heights, pixels }], [ring]).data;
    expect((bare[1]! >>> 16) & 255).toBe(0);
    expect(bare[2]! >>> 24).toBe(0);
    expect(bare[13]).toBe(data[13]);
  });

  it('refuse other files', async () => {
    await expect(readTrees(new ArrayBuffer(16))).rejects.toThrow('Not a tree file');
  });
});

describe('roads', () => {
  const ways = [
    [
      [10, 20],
      [40, 20],
      [40, 60],
    ],
    [
      [100, 100],
      [300, 100],
    ],
  ];
  const flat = ways.flat();

  it('are unpacked with the heights of their bridges', async () => {
    const [n, m] = [2, 5];
    const columns = [
      flat.map((p) => p[0]! * 4),
      flat.map((p) => p[1]! * 4),
      [50, 80, 50, 700, 705],
      [0, 0, 0, -20, -30],
    ];
    const raw = new Uint8Array(2 * n + 12 * m);
    raw.set([3, 2, 0, 6]);
    columns.forEach((c, k) =>
      c.forEach((v, i) => {
        const d = v - (i === 0 || i === 3 ? 0 : c[i - 1]!);
        const f = d >= 0 ? 2 * d : -2 * d - 1;
        for (const s of [0, 1, 2]) raw[2 * n + (3 * k + s) * m + i] = (f >> (8 * s)) & 255;
      }),
    );
    const body = deflateRawSync(raw);
    const file = new Uint8Array(12 + body.length);
    file.set([0x53, 0x4b, 0x52, 0x31, n, 0, 0, 0, m, 0, 0, 0]);
    file.set(body, 12);
    const r = await readRoads(file.buffer);
    expect([...r.points]).toEqual(flat.flat());
    expect([...r.kind]).toEqual([0, 6]);
    expect([...r.deck!].map((v) => Math.round(v * 10))).toEqual(columns[2]);
    expect([...r.ground!].map((v) => Math.round(v * 10))).toEqual(columns[3]);
  });

  const part = {
    count: Uint8Array.of(3, 2),
    kind: Uint8Array.of(0, 6),
    points: Float32Array.from(flat.flat()),
    deck: Float32Array.of(5, 8, 5, 20, 20),
    ground: Float32Array.of(4.9, 0, 4.9, 0, 0),
    edges: null,
  };

  it('become pieces that keep the row of dashes going', () => {
    const r = buildRoads(part, 400);
    expect([...r.ends.slice(0, 8)]).toEqual([-760, 720, -640, 720, -640, 720, -640, 560]);
    // 30 m of road are two dashes with their gaps and 5.6 m.
    expect([r.look[1], r.look[5], r.look[8], r.look[9]]).toEqual([0, 56, 6, 0]);
  });

  it('get decks at their height, and piers only where there is room below', () => {
    const b = buildBridges(part, 400);
    const deck = [];
    let foot = Infinity;
    for (let k = 0; k < b.place.length; k += 3) {
      if (b.look[k + 2]! >= 0) deck.push(b.place[k + 1]!);
      else foot = Math.min(foot, b.place[k + 1]!);
    }
    expect(new Set(deck)).toEqual(new Set([5, 8, 20]));
    expect(foot).toBeCloseTo(-3);
    expect(Math.max(...b.index)).toBe(b.place.length / 3 - 1);
  });

  it('lean decks to the ground at both edges, and cars with them', () => {
    const left = Float32Array.of(4, 8, 5, 20, 20);
    const right = Float32Array.of(5.5, 8, 5, 20, 20);
    const leaning = { ...part, edges: [left, right] as [Float32Array, Float32Array] };
    const b = buildBridges(leaning, 400);
    // Heights of the road across its first end, by the way from its middle.
    const end = new Map<number, number>();
    for (let k = 0; k < b.place.length; k += 3) {
      if (b.look[k + 2] === 0 && b.look[k + 1] === 0) end.set(b.look[k]!, b.place[k + 1]!);
    }
    expect([...end.keys()].sort((p, q) => p - q).map((k) => end.get(k))).toEqual([4, 5, 5.5]);
    // A side that lies in another deck has no rail.
    const top = (open: number) => {
      const high = {
        ...part,
        deck: Float32Array.of(9, 9, 9, 9, 9),
        open: new Uint8Array(5).fill(open),
      };
      return Math.max(...buildBridges(high, 400).place.filter((_, k) => k % 3 === 1));
    };
    expect([top(0), top(1), top(3)].map((v) => Math.round(v * 10) / 10)).toEqual([9.9, 9.9, 9]);
    const ways = carWays(leaning, 400, 0, 0, 1);
    // The middle is at 5 m: a meter up from the left edge, half a meter on to the right one.
    expect(ways.tilt[0]).toBeCloseTo(1 / 8.65);
    expect(ways.tilt[1]).toBeCloseTo(0.5 / 8.65);
    // The way begins to the east: south is to its right.
    expect([ways.right[0], ways.right[1]].map((v) => Math.round(v!) + 0)).toEqual([0, 1]);
  });
});

describe('places in map squares', () => {
  it('are drawn where they truly are, out to the corners', () => {
    for (const z of [15, 12, 11]) {
      const [x, y] = [Math.floor(0.1603 * 2 ** z), Math.floor(0.3862 * 2 ** z)];
      const span = tileSpan(z);
      const middle = {
        lat: vToLat(tileV(z, y) - span / 2),
        lon: tileU(z, x) + span / 2,
        height: 0,
      };
      const side = span * MAP_RADIUS * Math.cos(middle.lat);
      const [u, v] = [0.97, 0.04];
      const points = Float32Array.of(u * side, v * side);
      settle(points, side, middle);
      const there = new LocalFrame(middle).toLocal({
        lat: vToLat(tileV(z, y) - (1 - v) * span),
        lon: tileU(z, x) + u * span,
        height: 0,
      });
      expect(points[0]! - side / 2).toBeCloseTo(there.x, 1);
      expect(side / 2 - points[1]!).toBeCloseTo(there.z, 1);
      // Without this a corner of a bridge square would be 11 m off.
      if (z === 12) expect(Math.abs(points[1]! - v * side)).toBeGreaterThan(9);
    }
  });
});

describe('BC1 blocks', () => {
  const unpack = (b: Uint8Array): number[][] => {
    const c = [b[0]! | (b[1]! << 8), b[2]! | (b[3]! << 8)].map((v) => [
      ((v >> 11) * 255) / 31,
      (((v >> 5) & 63) * 255) / 63,
      ((v & 31) * 255) / 31,
    ]);
    const mix = (t: number) => c[0]!.map((v, i) => v * (1 - t) + c[1]![i]! * t);
    const four = [c[0]!, c[1]!, mix(1 / 3), mix(2 / 3)];
    const bits = b[4]! | (b[5]! << 8) | (b[6]! << 16) | (b[7]! << 24);
    return Array.from({ length: 16 }, (_, i) => four[(bits >>> (2 * i)) & 3]!);
  };

  it('keep a gradient close to the original', () => {
    const px = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < 64; i++) px.set([40 + (i % 8) * 20, 60 + (i % 8) * 18, 30, 255], i * 4);
    const levels = pictureLevels(px, 8, true);
    expect(levels.map((l) => l.length)).toEqual([32, 8]);
    const got = unpack(levels[0]!.subarray(0, 8));
    got.forEach((c, i) => {
      expect(Math.abs(c[0]! - (40 + (i % 4) * 20))).toBeLessThan(12);
      expect(Math.abs(c[1]! - (60 + (i % 4) * 18))).toBeLessThan(12);
    });
  });
});

describe('tile tree and ground', () => {
  it('splits only where all four children exist, and reads heights', () => {
    const at = geoDeg(37.6, -122.4);
    const n = 2 ** 8;
    const x = Math.floor(((at.lon + Math.PI) / (2 * Math.PI)) * n);
    const y = Math.floor(((Math.PI - latToV(at.lat)) / (2 * Math.PI)) * n);
    const tile = (z: number, a: number, b: number): PackIndex['tiles'][number] => [
      z,
      a,
      b,
      'h',
      1,
      0,
      9,
    ];
    const kids = [0, 1, 2, 3].map((k) => tile(9, 2 * x + (k & 1), 2 * y + (k >> 1)));
    const base = { title: '', credits: [], rootZoom: 8 };
    const whole = new TileTree({ ...base, tiles: [tile(8, x, y), ...kids] });
    expect(whole.roots[0]!.children).toHaveLength(4);
    expect(
      new TileTree({ ...base, tiles: [tile(8, x, y), ...kids.slice(1)] }).roots[0]!.children,
    ).toBeNull();

    const ground = new GroundHeights();
    const root = whole.all.get(tileKey(8, x, y)) as TileInfo;
    ground.add(root, new Float32Array(N * N).fill(42));
    expect(ground.at(at.lon, latToV(at.lat))).toBeCloseTo(42);
    expect(ground.water(at.lon, latToV(at.lat))).toBe(false);
    const wet = new Uint8Array(4 * CELLS * CELLS);
    expect(waterMask(wet)).toBeNull();
    ground.add(root, new Float32Array(N * N), waterMask(wet.fill(255)));
    expect(ground.water(at.lon, latToV(at.lat))).toBe(true);
    ground.remove(root);
    expect(ground.at(at.lon, latToV(at.lat))).toBe(0);
  });
});

describe('sun', () => {
  it('stands where it should at noon and is down at midnight', () => {
    const p = geoDeg(37.62, -122.38);
    // Solar noon on 2026-06-21 at this longitude is close to 20:11 UTC.
    const noon = sunDirection(Date.UTC(2026, 5, 21, 20, 11), p.lat, p.lon);
    expect(Math.asin(noon.y) / DEG).toBeCloseTo(90 - 37.62 + 23.44, 0);
    expect(noon.z).toBeGreaterThan(0);
    expect(Math.abs(noon.x)).toBeLessThan(0.01);
    expect(sunDirection(Date.UTC(2026, 5, 21, 17), p.lat, p.lon).x).toBeGreaterThan(0.5);
    expect(sunDirection(Date.UTC(2026, 5, 22, 8), p.lat, p.lon).y).toBeLessThan(0);
  });
});

describe('quality control', () => {
  const feed = (g: Governor, ms: number, from: number, seconds: number) => {
    for (let t = 0; t < seconds * 30; t++) g.sample(ms, from + t * 33);
    return from + seconds * 1000;
  };

  it('goes down fast, comes back slowly, and learns from a failed step', () => {
    const g = new Governor('smooth');
    const start = g.level;
    let now = feed(g, 30, 0, 3);
    expect(g.level).toBeGreaterThan(start);
    const low = g.level;
    now = feed(g, 5, now, 6);
    expect(g.level).toBe(low);
    now = feed(g, 5, now, 6);
    expect(g.level).toBe(low - 1);
    now = feed(g, 17, now, 5);
    expect(g.level).toBe(low);
    feed(g, 5, now, 11);
    expect(g.level).toBe(low);
  });

  it('keeps its level while a frame stays between the limits', () => {
    const settled = (ms: number) => {
      const g = new Governor('smooth');
      feed(g, ms, 0, 40);
      return g.level - START_LEVEL.smooth;
    };
    expect(settled(14.6)).toBe(0);
    expect(settled(12.9)).toBe(0);
    expect(settled(15)).toBeGreaterThan(0);
    expect(settled(12.5)).toBeLessThan(0);
  });

  it('stays inside the table and lowers pixels last', () => {
    const g = new Governor('smooth');
    feed(g, 100, 0, 60);
    expect(g.level).toBe(LEVELS.length - 1);
    LEVELS.slice(1).forEach((l, i) => expect(l.pixels).toBeLessThanOrEqual(LEVELS[i]!.pixels));
    expect(LEVELS.at(-1)!.pixels).toBe(1);
  });

  it('picks whole parts of the refresh rate', () => {
    expect(frameDivider('smooth', 60, 20)).toBe(1);
    expect(frameDivider('smooth', 165, 5)).toBe(1);
    expect(frameDivider('smooth', 165, 9)).toBe(2);
    expect(frameDivider('smooth', 165, 14)).toBe(3);
    expect(frameDivider('rich', 60, 5)).toBe(2);
    expect(frameDivider('rich', 165, 5)).toBe(6);
  });
});
