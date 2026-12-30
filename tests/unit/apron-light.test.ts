import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadHangars } from '../../src/data/airfields/index.ts';
import { loadTerminals } from '../../src/data/terminals/index.ts';
import { loadWays } from '../../src/data/traffic.ts';
import { Ways } from '../../src/traffic/ways.ts';
import type { ParkedKind } from '../../src/world/airfields.ts';
import {
  hangarLights,
  layShade,
  lightAt,
  mastPools,
  noLights,
  POOL,
  roomLit,
  SHADE,
  shadeOf,
  SPOT,
  terminalLights,
  towerLights,
} from '../../src/world/apron-light.ts';
import { openHangar } from '../../src/world/hangars.ts';
import { MAST } from '../../src/world/lamps.ts';
import type { Gate } from '../../src/world/terminals.ts';

const KINDS = JSON.parse(
  readFileSync(new URL('./fixtures/airliners.json', import.meta.url), 'utf8'),
) as ParkedKind[];
const [terminals, hangarFields, ways] = await Promise.all([
  loadTerminals(),
  loadHangars(),
  loadWays().then((all) => all.map((f) => new Ways(f))),
]);
/** From the flat space of an airport to east and south. */
const turned = (heading: number, x: number, y: number) => {
  const h = (heading * Math.PI) / 180;
  return [x * Math.sin(h) - y * Math.cos(h), -(x * Math.cos(h) + y * Math.sin(h))] as const;
};

describe('light on aprons', () => {
  it('fades from the middle of a pool to its edge, in its own direction', () => {
    // 20 m long to the east, 10 m wide.
    const pool = [100, 5, 50, 20, 10, Math.PI / 2, 0.8, 1, 0];
    expect(lightAt(pool, 100, 50)).toBeCloseTo(0.8, 9);
    expect(lightAt(pool, 115, 50)).toBeGreaterThan(0.05);
    expect(lightAt(pool, 100, 65)).toBe(0);
    expect(lightAt(pool, 121, 50)).toBe(0);
    expect(lightAt([...pool, ...pool], 100, 50)).toBeCloseTo(1.6, 9);
  });

  it('comes from the masts of the list of lamps', () => {
    const places = Float32Array.of(10, 30, 20, 0, 5, 0);
    const looks = new Uint8Array(16);
    looks.set([MAST, 0, 0, 0, 24], 0);
    const pools = mastPools({ places, looks });
    expect(pools).toHaveLength(POOL);
    // Its light lies on the ground, 24 m below the lamps.
    expect(pools.slice(0, 3)).toEqual([10, 6, 20]);
    expect(pools[3]).toBeGreaterThan(80);
  });

  it('falls from terminals on the gates before them', () => {
    for (const field of terminals) {
      const gates: Gate[] = ways
        .find((w) => w.ident === field.ident)!
        .stands.map((s, stand) => ({ ...s, stand }))
        .filter((s) => s.place > 2);
      const to = noLights();
      terminalLights(field, gates, to);
      expect(to.pools.length % POOL).toBe(0);
      expect(to.spots.length % SPOT).toBe(0);
      expect(to.spots.length / SPOT).toBeGreaterThan(20);
      const lit = gates.filter((g) => {
        const [x, y] = [g.x + Math.cos(g.turn) * 14, g.y + Math.sin(g.turn) * 14];
        return lightAt(to.pools, ...turned(field.at[2], x, y)) > 0.1;
      });
      expect(lit.length, field.ident).toBeGreaterThan(15);
    }
  });

  it('shines in and before hangars where somebody works', () => {
    let rooms = 0;
    hangarFields.forEach((field, n) => {
      const hangars = field.halls.map((h, k) => openHangar(h, n * 211 + k));
      const to = noLights();
      hangarLights(field, hangars, to);
      for (const h of hangars)
        for (const d of h.doors) {
          if (!d.room || d.large) continue;
          const at = (out: number) => {
            const s = (d.from + d.to) / 2;
            const { a, along, out: o } = d.wall;
            return turned(
              field.at[2],
              a[0] + along[0] * s + o[0] * out,
              a[1] + along[1] * s + o[1] * out,
            );
          };
          if (!roomLit(d)) continue;
          rooms++;
          expect(lightAt(to.pools, ...at(-d.room.deep / 2))).toBeGreaterThan(0.6);
          expect(lightAt(to.pools, ...at(3))).toBeGreaterThan(0.4);
        }
      if (field.fuel.length) {
        const [x, y] = [field.fuel[0]! / 10, field.fuel[1]! / 10];
        expect(lightAt(to.pools, ...turned(field.at[2], x, y)), field.ident).toBeGreaterThan(0.3);
      }
    });
    expect(rooms).toBeGreaterThan(30);
  });

  it('comes from a mobile tower to the aircraft before it', () => {
    const to = noLights();
    towerLights(90, [{ x: 0, y: 0, turn: 0, ground: 4 }], to);
    // Heading 90: the x axis looks east.
    expect(lightAt(to.pools, 20, 0)).toBeGreaterThan(0.8);
    expect(lightAt(to.pools, -35, 0)).toBe(0);
  });
});

describe('the shade below an aircraft', () => {
  it('is dark below the hull and ends softly outside of the wings', () => {
    for (const kind of KINDS) {
      const shape = shadeOf(kind);
      expect(shape.length % 3).toBe(0);
      const [nose, tail] = kind.outline!.hull as [number, number];
      const span = kind.outline!.wing[4]!;
      for (const [ahead, right, dark] of shape) {
        expect(ahead).toBeLessThan(nose + 6);
        expect(ahead).toBeGreaterThan(tail - 8);
        expect(Math.abs(right)).toBeLessThan(span + 8);
        expect(dark).toBeGreaterThanOrEqual(0);
        expect(dark).toBeLessThanOrEqual(0.8);
      }
      expect(Math.max(...shape.map((p) => p[2]))).toBeCloseTo(0.8, 5);
    }
  });

  it('turns with the aircraft', () => {
    const to = noLights();
    // Heading east: ahead is east, right is south.
    layShade([[10, 2, 0.5]], [100, 7, 200, 90], to);
    expect(to.shades).toHaveLength(SHADE);
    expect(to.shades[0]).toBeCloseTo(110, 9);
    expect(to.shades[1]).toBe(7);
    expect(to.shades[2]).toBeCloseTo(202, 9);
    expect(to.shades[3]).toBe(0.5);
  });
});
