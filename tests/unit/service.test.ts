import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AIRLINES } from '../../src/data/airlines.ts';
import { loadTerminals, loadYards } from '../../src/data/terminals/index.ts';
import { loadWays } from '../../src/data/traffic.ts';
import { CRAFT } from '../../src/traffic/craft.ts';
import { away } from '../../src/traffic/plan.ts';
import { Ways } from '../../src/traffic/ways.ts';
import type { ParkedKind } from '../../src/world/airfields.ts';
import { planBridges, ROOM, WHEEL } from '../../src/world/bridges.ts';
import {
  atCraft,
  craftShape,
  fromStand,
  gearAt,
  inTheWay,
  momentOf,
  type Placed,
  planWork,
  slotsOf,
  Surroundings,
  UNITS,
  walkerAt,
  type Work,
} from '../../src/world/service.ts';
import { corners, type Gate } from '../../src/world/terminals.ts';
import { Pilot } from './radio-pilot.ts';

const KINDS = JSON.parse(
  readFileSync(new URL('./fixtures/airliners.json', import.meta.url), 'utf8'),
) as ParkedKind[];
const CRAFTS = Object.values(CRAFT).map((c) => c.name);
const kindOf = (name: string) => KINDS.find((k) => k.name === name)!;
const [files, yards] = await Promise.all([loadTerminals(), loadYards()]);
const ways = (await loadWays()).map((f) => new Ways(f));
const airports = files.map((field) => {
  const own = ways.find((w) => w.ident === field.ident)!;
  const gates: Gate[] = own.stands.map((s, stand) => ({ ...s, stand })).filter((s) => s.place > 2);
  const file = yards[field.ident]!;
  const yard = {
    ...{ gates, bridges: planBridges(field.bridges, gates), lanes: own.lanes() },
    rings: [...field.halls.map((h) => h.ring), ...file.rings].map(corners),
  };
  return { ident: field.ident, gates, file, yard };
});
const places = airports.flatMap(({ ident, gates, file, yard }) =>
  gates.map((gate) => ({
    ...{ ident, gate, slots: slotsOf(file, gate.stand), near: new Surroundings(yard, gate) },
  })),
);
const usual = (g: Gate) => kindOf(g.place === 4 ? 'b789' : 'a320');
const works = places.map((p) => ({ ...p, work: planWork(p.near, p.slots, usual(p.gate))! }));

/** Ahead of the middle of the stand, and to the left. */
const inStand = (g: Gate, p: { x: number; y: number }) => {
  const [c, s] = [Math.cos(g.turn), Math.sin(g.turn)];
  return [(p.x - g.x) * c + (p.y - g.y) * s, (p.y - g.y) * c - (p.x - g.x) * s] as const;
};

describe('vehicles at the gates', () => {
  it('are there at nearly every gate, and many of them have work', () => {
    const count = Object.fromEntries(UNITS.map((u) => [u, 0]));
    let empty = 0;
    for (const { slots, work } of works) {
      if (!slots.length) empty++;
      work.jobs.forEach((j) => j && count[j.slot.unit]!++);
    }
    expect(places.length).toBe(360);
    expect(empty / places.length).toBeLessThan(0.15);
    for (const [unit, least] of Object.entries({
      ...{ belt: 150, train: 50, fuel: 60, tug: 40, stairs: 70, food: 8 },
    }))
      expect(count[unit], unit).toBeGreaterThan(least);
  });

  it('wait where no aircraft comes by', () => {
    for (const { ident, gate, slots } of places) {
      for (const s of slots) {
        const [ahead, left] = inStand(gate, s);
        const room = ROOM[gate.place]!;
        const hull = ahead < room.nose && Math.abs(left) < room.half + 1;
        const wing = ahead < room.front && Math.abs(left) < room.span;
        expect(hull || wing, `${ident} ${gate.stand} ${s.unit}`).toBe(false);
      }
    }
  });

  it('drive there and back without a jump and without touching the aircraft', () => {
    for (const { ident, gate, slots, work } of works) {
      work.jobs.forEach((j, k) => {
        if (!j) return;
        const where = `${ident} ${gate.stand} ${j.slot.unit}`;
        expect(Math.hypot(j.there.start.x - j.slot.x, j.there.start.y - j.slot.y)).toBeLessThan(
          1e-9,
        );
        expect(Math.hypot(j.there.end.x - j.spot.x, j.there.end.y - j.spot.y), where).toBeLessThan(
          1e-3,
        );
        // From there the tug goes out with the aircraft.
        if (j.slot.unit === 'tug') return;
        expect(Math.hypot(j.home.end.x - j.slot.x, j.home.end.y - j.slot.y), where).toBeLessThan(
          1e-3,
        );
        for (const d of [j.there, j.home]) {
          for (let w = 0; w < d.long; w += 0.5) {
            const [ahead, left] = inStand(gate, d.at(w));
            expect(atCraft(work.shape!, ahead, left, false), where).toBe(false);
          }
        }
        expect(slots[k]).toBe(j.slot);
      });
    }
  });

  it('do not take the place of each other', () => {
    for (const { ident, gate, slots, work } of works) {
      slots.forEach((s, k) => {
        const others = work.jobs.map((j, i) => (i === k ? null : j));
        // Between the steps of the search a corner may come a little closer.
        expect(inTheWay(s, others, 0.2), `${ident} ${gate.stand} ${s.unit}`).toBe(false);
      });
    }
  });

  it('put their ends right at the aircraft', () => {
    const c = craftShape(kindOf('a320'), 3)!;
    expect(c.nose).toBeCloseTo(17.87, 1);
    expect(c.doors[0]).toBeCloseTo(12.87, 1);
    for (const { gate, work } of works.filter((w) => w.gate.place === 3)) {
      for (const j of work.jobs) {
        if (!j) continue;
        const [ahead, left] = inStand(gate, j.spot);
        if (j.slot.unit === 'belt') {
          expect(-left - c.half - 4.03).toBeGreaterThan(0.05);
          expect(-left - c.half - 4.03).toBeLessThan(0.4);
          expect(1.15 + j.lift).toBeCloseTo(c.hold, 5);
        }
        if (j.slot.unit === 'tug') expect(ahead - 7.9).toBeCloseTo(WHEEL[3]!, 5);
        if (j.slot.unit === 'stairs') expect(left).toBeGreaterThan(c.half + 4);
      }
    }
  });
});

/** Everything at a gate as a list of places with a name for each. */
const named = (list: Placed[]) => {
  const n: Record<string, number> = {};
  return new Map(list.map((p) => [`${p.gear} ${(n[p.gear] = (n[p.gear] ?? 0) + 1)}`, p] as const));
};

describe('the work at a gate', () => {
  const all = works.filter((w) => w.work.jobs.filter(Boolean).length > 3).slice(0, 14);

  it('begins after the arrival, ends before the departure and never jumps', () => {
    expect(all.length).toBeGreaterThan(8);
    const [came, goes] = [1000, 3300];
    let moved = 0;
    for (const { ident, gate, slots, work } of all) {
      let last = named(gearAt(gate, slots, work, came - 5, came, goes));
      const first = last;
      for (let t = came - 4.5; t < goes + 90; t += 0.5) {
        const now = named(gearAt(gate, slots, work, t, came, goes));
        for (const [name, p] of now) {
          const q = last.get(name);
          if (!q || ['cone', 'chock'].includes(p.gear)) continue;
          if (p.gear === 'tug' && t >= goes) continue;
          const step = Math.hypot(p.x - q.x, p.y - q.y);
          expect(step, `${ident} ${gate.stand} ${name} at ${t}`).toBeLessThan(2.7);
          expect(Math.abs(p.lift - q.lift), `${gate.stand} ${name}`).toBeLessThan(0.45);
          if (step > 0.01) {
            moved++;
            expect(p.moves || q.moves).toBe(true);
          }
        }
        last = now;
        if (t < came + 20 || (t > goes - 55 && t < goes)) {
          for (const [name, p] of now)
            if (!['tug', 'cone', 'chock'].includes(p.gear))
              expect(p.moves, `${ident} ${gate.stand} ${name} at ${t}`).toBe(false);
        }
      }
      for (const [name, p] of first) {
        const q = last.get(name)!;
        expect(Math.hypot(p.x - q.x, p.y - q.y), name).toBeLessThan(1e-3);
      }
    }
    expect(moved).toBeGreaterThan(1000);
  });

  it('goes on in rounds at an aircraft that stays all day', () => {
    for (const { work } of all) {
      for (const j of work.jobs) {
        if (!j || j.slot.unit === 'tug') continue;
        const seen = new Set<string>();
        for (let t = 0; t < 3200; t += 5) seen.add(momentOf(j, t, -Infinity, Infinity, 0.4).is);
        expect(seen.has('work')).toBe(true);
        if (j.end < 1e8) expect(seen.size).toBe(4);
      }
    }
  });

  it('brings the tug before the departure and then leaves it to the aircraft', () => {
    const j = works.flatMap((w) => w.work.jobs).find((q) => q?.slot.unit === 'tug')!;
    expect(momentOf(j, 2700, 1000, 3000, 0.5).is).toBe('home');
    expect(momentOf(j, 2990, 1000, 3000, 0.5).is).toBe('work');
    expect(momentOf(j, 3001, 1000, 3000, 0.5).is).toBe('home');
  });

  it('leaves a short stop alone', () => {
    for (const { work } of all)
      for (const j of work.jobs) if (j) expect(momentOf(j, 1060, 1000, 1100, 0.5).is).toBe('home');
  });
});

describe('a busy airport', () => {
  it('has no vehicle in the way of an aircraft that rolls', { timeout: 60_000 }, () => {
    const p = new Pilot('KSFO', null, undefined, true, AIRLINES);
    // Far from all runways, where nobody has to wait for it.
    p.put(-2600, 2600, 0);
    const here = places.filter((q) => q.ident === 'KSFO');
    const plans = new Map<string, Work | null>();
    const hits = new Set<string>();
    let looked = 0;
    let moved = 0;
    for (let k = 0; k < 2100; k++) {
      p.second();
      if (k % 4) continue;
      const rolling = p.live
        .flights('KSFO', p.time)
        .flatMap((f) => (f.pose && f.pose.up < 2 ? [{ f, pose: f.pose }] : []));
      const guests = p.live.guests('KSFO', p.time);
      for (const { gate, slots, near } of here) {
        const close = rolling.filter((r) => Math.hypot(r.pose.x - gate.x, r.pose.y - gate.y) < 90);
        if (!close.length) continue;
        const v = guests.get(gate.stand);
        // Those of the file are told by their number; any type of the right size will do.
        const kind = v ? (KINDS.find((q) => q.name === CRAFTS[v.kind]) ?? usual(gate)) : null;
        const key = `${gate.stand} ${kind?.name}`;
        if (kind && !plans.has(key)) plans.set(key, planWork(near, slots, kind));
        const work = kind ? plans.get(key)! : null;
        const [came, goes] = v ? [v.came, v.goes] : [Infinity, Infinity];
        for (const g of gearAt(gate, slots, work, p.time, came, goes)) {
          looked++;
          if (g.moves) moved++;
          // Chocks and cones are away in time, and the tug is at the nose until the aircraft rolls.
          if (g.gear === 'tug' && Math.abs(p.time - goes) < 60) continue;
          for (const { f, pose } of close) {
            const craft = CRAFT[f.craft]!;
            // Hull and wing, with half the width of a cart. Wings of the large ones pass high above carts.
            const under = f.heavy && ['cart', 'tractor', 'belt', 'power'].includes(g.gear);
            const [ahead, left] = inStand({ ...gate, ...pose }, g);
            const beside = under && Math.abs(left) > 4 && Math.abs(ahead) < craft.long;
            if (!beside && away({ craft, ...pose }, g.x, g.y) < 0.8)
              hits.add(`${f.craft} ${f.doing} ${g.gear} at ${gate.stand}`);
          }
        }
      }
    }
    expect(looked).toBeGreaterThan(5000);
    expect(moved).toBeGreaterThan(10);
    expect([...hits]).toEqual([]);
  });
});

describe('people at the gates', () => {
  it('are at most gates, walk without a jump, and never through the aircraft', () => {
    const many = works.reduce((n, w) => n + w.work.people.length, 0);
    expect(many / works.length).toBeGreaterThan(1.2);
    const [came, goes] = [1000, 2600];
    for (const { ident, gate, work } of works.filter((_, k) => k % 6 === 0)) {
      for (const w of work.people) {
        let last = walkerAt(w, came - 30, came, goes);
        for (let t = came - 29.5; t < goes + 60; t += 0.5) {
          const p = walkerAt(w, t, came, goes);
          const step = Math.hypot(p.x - last.x, p.y - last.y);
          expect(step, `${ident} ${gate.stand} at ${t}`).toBeLessThan(0.75);
          const settled = t > came + 110 && t < goes - 50;
          if (settled) {
            const [ahead, left] = inStand(gate, p);
            expect(atCraft(work.shape!, ahead, left, false), `${gate.stand} at ${t}`).toBe(false);
          }
          last = p;
        }
      }
    }
  });

  it('are told from the stand like everything else', () => {
    const g = { ...places[0]!.gate, x: 10, y: 20, turn: Math.PI / 2 };
    const p = fromStand(g, 5, 2);
    expect(p.x).toBeCloseTo(8, 9);
    expect(p.y).toBeCloseTo(25, 9);
  });
});
