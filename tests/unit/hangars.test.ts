import { describe, expect, it } from 'vitest';
import { loadHangars } from '../../src/data/airfields/index.ts';
import { type CityPart, without } from '../../src/world/city.ts';
import { airfieldLife, groundsOf, housed, onWall, openHangar } from '../../src/world/hangars.ts';
import { corners } from '../../src/world/terminals.ts';

const fields = (await loadHangars()).map((field, n) => ({
  field,
  hangars: field.halls.map((h, k) => openHangar(h, n * 211 + k)),
}));
const inside = (x: number, y: number, ring: readonly (readonly [number, number])[]) => {
  let odd = false;
  ring.forEach((a, k) => {
    const b = ring[(k + 1) % ring.length]!;
    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      odd = !odd;
  });
  return odd;
};

describe('hangars', () => {
  it('stand at every airport, nearly all with doors', () => {
    expect(fields.map((f) => f.field.ident).sort()).toHaveLength(12);
    const halls = fields.flatMap((f) => f.hangars);
    expect(halls.length).toBeGreaterThan(300);
    expect(halls.filter((h) => h.doors.length).length / halls.length).toBeGreaterThan(0.88);
  });

  it('have doors that fit into their walls and below their roofs', () => {
    for (const { field, hangars } of fields) {
      for (const h of hangars) {
        for (const d of h.doors) {
          const where = `${field.ident} ${h.hall.ring.slice(0, 2)} ${d.number}`;
          expect(d.from, where).toBeGreaterThanOrEqual(0.3);
          expect(d.to, where).toBeLessThanOrEqual(d.wall.length - 0.25);
          expect(d.to - d.from, where).toBeGreaterThan(5);
          for (const s of [d.from, d.to]) {
            const [x, y] = onWall(d.wall, s, 0);
            expect(h.roof(x, y) - d.floor - d.high, where).toBeGreaterThan(0.3);
          }
          for (const o of h.doors)
            if (o !== d && o.wall === d.wall)
              expect(o.from >= d.to || o.to <= d.from, where).toBe(true);
        }
      }
    }
  });

  it('are open here and there, always the same ones', () => {
    const doors = fields.flatMap((f) => f.hangars.flatMap((h) => h.doors));
    const open = doors.filter((d) => d.open !== 'no');
    expect(open.length / doors.length).toBeGreaterThan(0.05);
    expect(open.length / doors.length).toBeLessThan(0.25);
    expect(open.every((d) => d.room && d.room.deep > (d.large ? 9 : 5))).toBe(true);
    const { hall } = fields[0]!.hangars[0]!;
    expect(openHangar(hall, 7).doors.map((d) => d.open)).toEqual(
      openHangar(hall, 7).doors.map((d) => d.open),
    );
  });

  it('keep their aircraft inside, with the nose behind the door', () => {
    let many = 0;
    for (const { field, hangars } of fields) {
      const h = (field.at[2] * Math.PI) / 180;
      const rings = field.halls.map((q) => corners(q.ring));
      for (const [place, e, , s, heading] of housed(field, hangars)) {
        many++;
        const t = h - (heading * Math.PI) / 180;
        const x = e * Math.sin(h) - s * Math.cos(h);
        const y = -e * Math.cos(h) - s * Math.sin(h);
        const [nose, tail, half] = place ? [8, 9.5, 8] : [3.1, 4.9, 5.4];
        for (const [u, v] of [
          [nose, 0],
          [-tail, 0],
          [0, half],
          [0, -half],
        ] as const) {
          const q = [
            x + u * Math.cos(t) - v * Math.sin(t),
            y + u * Math.sin(t) + v * Math.cos(t),
          ] as const;
          expect(
            rings.some((r) => inside(q[0], q[1], r)),
            `${field.ident} ${place} ${u} ${v}`,
          ).toBe(true);
        }
      }
    }
    expect(many).toBeGreaterThan(60);
  });

  it('have people outside of their walls', () => {
    let people = 0;
    for (const { field, hangars } of fields) {
      const rings = field.halls.map((q) => corners(q.ring));
      for (const nook of airfieldLife(field, hangars)) {
        for (const w of nook.people) {
          people++;
          for (let t = 0; t < 300; t += 2) {
            const p = w.work.at(t);
            expect(
              rings.some((r) => inside(p.x, p.y, r)),
              `${field.ident} at ${t}`,
            ).toBe(false);
          }
        }
      }
    }
    expect(people).toBeGreaterThan(50);
  });

  it('tell where nothing grows', () => {
    const all = groundsOf(fields.map((f) => f.field));
    expect(all).toHaveLength(fields.reduce((n, f) => n + f.field.halls.length, 0));
    const { lat, lon } = { lat: 37.5, lon: -122.2 };
    for (const [u, v] of all) {
      expect(Math.abs((u! * 180) / Math.PI - lon)).toBeLessThan(1);
      expect(Math.abs((v! * 180) / Math.PI - lat)).toBeLessThan(1);
    }
  });
});

describe('buildings that hangars take the place of', () => {
  const square = (x: number, y: number) => [x - 5, y - 5, x + 5, y - 5, x + 5, y + 5, x - 5, y + 5];
  const city = (): CityPart => ({
    count: Uint8Array.of(4, 4, 4),
    height: Float32Array.of(9, 8, 7),
    base: Float32Array.of(1, 2, 3),
    look: Uint8Array.from({ length: 12 }, (_, k) => k),
    corners: Float32Array.of(...square(20, 20), ...square(50, 20), ...square(80, 70)),
  });
  it('are gone, and all others stay as they were', () => {
    const few = without(city(), [50.4, 20.3]);
    expect([...few.count]).toEqual([4, 4]);
    expect([...few.height]).toEqual([9, 7]);
    expect([...few.base]).toEqual([1, 3]);
    expect([...few.look]).toEqual([0, 1, 2, 3, 8, 9, 10, 11]);
    expect([...few.corners]).toEqual([...square(20, 20), ...square(80, 70)]);
  });
  it('are only those that lie right there', () => {
    const all = city();
    expect(without(all, [53, 20])).toBe(all);
  });
});
