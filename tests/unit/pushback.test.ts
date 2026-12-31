import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AIRLINES } from '../../src/data/airlines.ts';
import { loadTerminals, loadYards } from '../../src/data/terminals/index.ts';
import { loadWays } from '../../src/data/traffic.ts';
import { CRAFT } from '../../src/traffic/craft.ts';
import { away } from '../../src/traffic/plan.ts';
import { Ways } from '../../src/traffic/ways.ts';
import type { ParkedKind } from '../../src/world/airfields.ts';
import { planBridges, WHEEL } from '../../src/world/bridges.ts';
import { type Push, Pushback } from '../../src/world/pushback.ts';
import {
  BAR,
  fromStand,
  gearAt,
  planWork,
  slotsOf,
  Surroundings,
  walkerAt,
} from '../../src/world/service.ts';
import { corners, type Gate } from '../../src/world/terminals.ts';
import { Pilot } from './radio-pilot.ts';

const KINDS = JSON.parse(
  readFileSync(new URL('./fixtures/airliners.json', import.meta.url), 'utf8'),
) as ParkedKind[];
const [files, yards, all] = await Promise.all([loadTerminals(), loadYards(), loadWays()]);

/** All pushbacks of some time at an airport, with everything that belongs to them. */
function departures(ident: 'KSFO' | 'KOAK' | 'KSJC', seconds: number) {
  const field = files.find((f) => f.ident === ident)!;
  const own = new Ways(all.find((f) => f.ident === ident)!);
  const gates: Gate[] = own.stands.map((s, stand) => ({ ...s, stand })).filter((s) => s.place > 2);
  const file = yards[ident]!;
  const yard = {
    ...{ gates, bridges: planBridges(field.bridges, gates), lanes: own.lanes() },
    rings: [...field.halls.map((h) => h.ring), ...file.rings].map(corners),
  };
  const p = new Pilot(ident, null, undefined, true, AIRLINES, { [ident]: file.tugs });
  // Far from all runways, where nobody has to wait for it.
  p.put(-2600, 2600, 0);
  const seen = new Map<number, { push: Push; craft: string }>();
  for (let k = 0; k < seconds; k++) {
    p.second();
    if (k % 60) continue;
    const flights = p.live.flights(ident, p.time);
    for (const { push } of p.live.pushes(ident, p.time).values()) {
      const f = flights.find((q) => q.id === push.id);
      if (f && push.begins > 0) seen.set(push.id, { push, craft: f.craft });
    }
  }
  return [...seen.values()].map(({ push, craft }) => {
    const gate = gates.find((g) => g.stand === push.stand)!;
    const kind = KINDS.find((q) => q.name === craft)!;
    const near = new Surroundings(yard, gate);
    const slots = slotsOf(file, gate.stand);
    const work = planWork(near, slots, kind)!;
    const job = work.jobs.find((j) => j?.slot.unit === 'tug') ?? null;
    const out = new Pushback(push, kind, gate.place, near, job?.slot ?? null, work.people);
    return { ident, push, craft, gate, kind, slots, work, job, out };
  });
}
const some = (['KSFO', 'KOAK', 'KSJC'] as const).flatMap((i) => departures(i, 2400));
const nose = (d: (typeof some)[number], t: number) => {
  const p = d.push.pose(t);
  return [p.x + Math.cos(p.turn) * d.kind.wheel, p.y + Math.sin(p.turn) * d.kind.wheel] as const;
};

describe('a pushback', () => {
  it('begins where the aircraft stands and gives time to start the engines', () => {
    expect(some.length).toBeGreaterThan(25);
    for (const d of some) {
      const mark = fromStand(d.gate, WHEEL[d.gate.place]!, 0);
      const [x, y] = nose(d, d.push.begins);
      expect(Math.hypot(x - mark.x, y - mark.y), `${d.ident} ${d.gate.stand}`).toBeLessThan(0.6);
      expect(d.push.leaves - d.push.stops).toBe(72);
      const [a, b] = [nose(d, d.push.stops), nose(d, d.push.leaves)];
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(4);
    }
  });

  it('has a tug at most gates', () => {
    const share = some.filter((d) => d.job).length / some.length;
    expect(share).toBeGreaterThan(0.75);
  });

  it('keeps the tow bar at the nose wheel, and the tug never jumps', () => {
    for (const d of some) {
      if (!d.job) continue;
      const where = `${d.ident} ${d.gate.stand} ${d.craft}`;
      const { begins, stops } = d.push;
      const dock = gearAt(d.gate, d.slots, d.work, begins - 1, 0, begins).find(
        (g) => g.gear === 'tug',
      )!;
      let last = d.out.tug(begins)!;
      expect(last, where).not.toBeNull();
      expect(Math.hypot(last.x - dock.x, last.y - dock.y), where).toBeLessThan(0.9);
      for (let t = begins; t < d.out.over; t += 0.25) {
        const now = d.out.tug(t);
        if (!now) break;
        if (t < stops) {
          const [x, y] = nose(d, t);
          const end = [now.x + Math.cos(now.turn) * BAR, now.y + Math.sin(now.turn) * BAR] as const;
          expect(Math.hypot(end[0] - x, end[1] - y), `${where} at ${t}`).toBeLessThan(0.35);
        }
        expect(Math.hypot(now.x - last.x, now.y - last.y), `${where} at ${t}`).toBeLessThan(1.5);
        last = now;
      }
      // At the end it is back in its place.
      expect(Math.hypot(last.x - d.job.slot.x, last.y - d.job.slot.y), where).toBeLessThan(1.5);
    }
  });

  it('is over for the tug before the aircraft taxis off', () => {
    const hits = new Set<string>();
    for (const d of some) {
      for (let t = d.push.leaves - 4; t < d.push.leaves + 90; t += 1) {
        const tug = d.out.tug(t);
        if (!tug) break;
        const shape = { craft: CRAFT[d.craft]!, ...d.push.pose(t) };
        if (away(shape, tug.x, tug.y) < 1.8) hits.add(`${d.ident} ${d.gate.stand} ${d.craft}`);
      }
    }
    expect([...hits]).toEqual([]);
  });

  it('has people who walk along, wave when it leaves and go home', () => {
    let waves = 0;
    let crews = 0;
    const hits = new Set<string>();
    for (const d of some) {
      const { begins, leaves } = d.push;
      d.work.people.slice(0, 3).forEach((w, k) => {
        crews++;
        const at = (t: number) => d.out.walker(k, t, t) ?? walkerAt(w, t, -Infinity, begins);
        let last = at(begins - 110);
        for (let t = begins - 109.5; t < d.out.over; t += 0.5) {
          const now = at(t);
          const where = `${d.ident} ${d.gate.stand} ${d.craft} ${k} at ${(t - begins).toFixed(1)}`;
          expect(Math.hypot(now.x - last.x, now.y - last.y), where).toBeLessThan(2.2);
          if (now.waves) {
            waves++;
            expect(Math.abs(t - leaves)).toBeLessThan(10);
          }
          if (t > leaves - 2) {
            const shape = { craft: CRAFT[d.craft]!, ...d.push.pose(t) };
            if (away(shape, now.x, now.y) < 0.4) hits.add(where.slice(0, where.indexOf(' at ')));
          }
          last = now;
        }
        expect(d.out.walker(k, d.out.over + 120, d.out.over + 120)).toBeNull();
      });
    }
    expect(crews).toBeGreaterThan(some.length);
    expect(waves).toBeGreaterThan(some.length * 10);
    expect([...hits]).toEqual([]);
  });
});
