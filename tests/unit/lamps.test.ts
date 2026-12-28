import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { shinesTo, shipLamps } from '../../src/render/life/boat-lamps.ts';
import { DEG } from '../../src/sim/math/geo.ts';
import {
  FIRST,
  lampsOn,
  readFieldLamps,
  readLamps,
  RED,
  SHORE,
  windowsLit,
} from '../../src/world/lamps.ts';

const two = (list: number[]) => [...list.map((v) => v & 255), ...list.map((v) => v >> 8)];

function file(mark: string, counts: number[], bytes: number[]): ArrayBuffer {
  const packed = deflateRawSync(Uint8Array.from(bytes));
  const out = Buffer.concat([
    Buffer.from(mark),
    Buffer.from(Uint32Array.from(counts).buffer),
    packed,
  ]);
  return new Uint8Array(out).buffer;
}

const square = { middle: { lat: 37.6 * DEG, lon: -122.3 * DEG, height: 0 }, side: 7700 };

describe('lamps of a square', () => {
  const lamps = [
    // East and north in 1/65536 of the edge, height above the sea, arm, kind.
    [32768, 32768, 12, 64, 0],
    [65535, 32768, 5, 0, 1 + SHORE],
    [32768, 0, 200, 0, RED],
  ];
  const points = [
    [32768, 32768, 10, 3 + FIRST],
    [32868, 32768, 10, 3],
    [32968, 32768, 10, 3],
    [40000, 20000, 0, 0 + FIRST],
    [40000, 20100, 0, 0],
  ];
  const column = (list: number[][], k: number) => list.map((l) => l[k]!);
  const height = (list: number[][]) => two(column(list, 2).map((h) => (h + 100) * 10));
  const data = file(
    'SKN1',
    [3, 5],
    [
      ...two(column(lamps, 0)),
      ...two(column(lamps, 1)),
      ...height(lamps),
      ...column(lamps, 3),
      ...column(lamps, 4),
      ...two(column(points, 0)),
      ...two(column(points, 1)),
      ...height(points),
      ...column(points, 3),
    ],
  );

  it('puts lamps where they belong, the red ones first', async () => {
    const s = await readLamps(data, square);
    expect([...s.looks].filter((_, k) => k % 4 === 1)).toEqual([RED, 0, 1]);
    expect(s.lamps[3]).toBeCloseTo(0, 0);
    expect(s.lamps[4]).toBeCloseTo(12, 1);
    // Half the edge to the east; the earth has bent down a little until there.
    expect(Math.abs(s.lamps[6]! - 3850)).toBeLessThan(15);
    expect(s.lamps[7]).toBeCloseTo(5 - 3850 ** 2 / 1.2742e7, 0);
    expect(s.lamps[2]!).toBeGreaterThan(3800);
    expect(s.looks[4 * 2 + 2]! & 1).toBe(1);
    expect(s.looks[4 + 2]! & 1).toBe(0);
  });

  it('joins the points of a way, but not two ways', async () => {
    const s = await readLamps(data, square);
    expect(s.from.length / 3).toBe(3);
    // Cars run on from one piece to the next.
    expect([...s.to.subarray(0, 3)]).toEqual([...s.from.subarray(3, 6)]);
    expect([s.rows[1], s.rows[5], s.rows[9]]).toEqual([0, 1, 0]);
    expect(s.rows[2]).toBe(s.rows[6]);
    expect(s.rows[2]).not.toBe(s.rows[10]);
  });

  it('refuses other files', async () => {
    await expect(readLamps(new ArrayBuffer(64), square)).rejects.toThrow('Not a file');
    await expect(readLamps(file('SKN1', [3, 5], [1, 2]), square)).rejects.toThrow('damaged');
  });
});

it('reads the lamps of an airport', async () => {
  const places = new Uint8Array(Float32Array.from([1, 2, 3, 4, 5, 6]).buffer);
  const data = file('SKL3', [2], [...places, 0, 64, 1, 2, 0, 3, 0, 1, 0, 200]);
  const f = await readFieldLamps(data);
  expect([...f.places]).toEqual([1, 2, 3, 4, 5, 6]);
  expect([...f.looks.subarray(0, 5)]).toEqual([0, 64, 1, 2, 0]);
  expect(f.looks[12]).toBe(200);
});

describe('when lamps are on', () => {
  it('off by day, all on at night, earlier under dark clouds', () => {
    expect(lampsOn(0.5, 0)).toBe(0);
    expect(lampsOn(0.5, 1)).toBe(0);
    expect(lampsOn(-0.1, 0)).toBe(1);
    expect(lampsOn(0.05, 0)).toBe(0);
    expect(lampsOn(0.05, 1)).toBe(1);
  });

  it('windows follow the hour without a jump', () => {
    for (let h = 0; h < 24; h += 0.1) {
      const [a, b] = [windowsLit(h), windowsLit(h + 0.1)];
      expect(Math.abs(a.homes - b.homes)).toBeLessThan(0.05);
      expect(Math.abs(a.offices - b.offices)).toBeLessThan(0.05);
    }
    expect(windowsLit(21).homes).toBeGreaterThan(4 * windowsLit(3).homes);
    expect(windowsLit(-3)).toEqual(windowsLit(21));
  });
});

describe('lamps of ships', () => {
  const cargo = shipLamps(
    220,
    [
      [-109, 0, -16, 66, 11.5, 16],
      [-57, 30, -16, -50, 35, 16],
    ],
    false,
  );

  it('red to the left, green to the right, white behind', () => {
    const seen = (bearing: number) =>
      cargo
        .filter((l) => l.when === 'way' && shinesTo(l, bearing))
        .map((l) => (l.color[0] < 0.5 ? 'green' : l.color[1] < 0.5 ? 'red' : 'white'))
        .toSorted();
    // Ahead of the ship both sides are seen, and both masts.
    expect(seen(0)).toEqual(['green', 'red', 'white', 'white']);
    expect(seen(60)).toEqual(['green', 'white', 'white']);
    expect(seen(-60)).toEqual(['red', 'white', 'white']);
    expect(seen(180)).toEqual(['white']);
  });

  it('the light at the bow hangs lower than the one on the house, and more is lit at anchor', () => {
    const masts = cargo.filter((l) => l.when === 'way' && l.light === 0.6);
    const [house, bow] = masts.toSorted((a, b) => b.at[1] - a.at[1]);
    expect(bow!.at[0]).toBeGreaterThan(house!.at[0]);
    const lit = (when: string) => cargo.filter((l) => l.when !== when).length;
    expect(lit('way')).toBeGreaterThan(lit('still'));
  });

  it('a sailing boat shows one lamp to every side', () => {
    const boat = shipLamps(10, [[-5, 0, -1.4, 3, 1.1, 1.4]], true);
    for (const bearing of [20, 90, 180, 270, 340]) {
      expect(boat.filter((l) => shinesTo(l, bearing)).length).toBe(1);
    }
  });
});
