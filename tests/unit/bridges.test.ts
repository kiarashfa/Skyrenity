import { describe, expect, it } from 'vitest';
import { AIRLINES } from '../../src/data/airlines.ts';
import { loadTerminals } from '../../src/data/terminals/index.ts';
import { loadWays } from '../../src/data/traffic.ts';
import { Ways } from '../../src/traffic/ways.ts';
import {
  between,
  type Bridge,
  dockedAt,
  doorOf,
  planBridges,
  shareAt,
} from '../../src/world/bridges.ts';
import { CRAFT } from '../../src/traffic/craft.ts';
import type { Gate } from '../../src/world/terminals.ts';
import { Pilot } from './radio-pilot.ts';

const ways = (await loadWays()).map((f) => new Ways(f));
const fields = (await loadTerminals()).map((f) => {
  const gates: Gate[] = ways
    .find((w) => w.ident === f.ident)!
    .stands.map((s, stand) => ({ ...s, stand }))
    .filter((s) => s.place > 2);
  return { ident: f.ident, gates, plans: planBridges(f.bridges, gates) };
});
const JET = { wheel: 14.61, body: [3.25, 2] as const, skin: { doors: [14.02, -12.84] } };
const HEAVY = {
  wheel: 28.82,
  body: [5.75, 3.1] as const,
  skin: { doors: [29.19, 17.37, 3.7, -9.98] },
};
/** The end of the cabin that touches the aircraft. */
const mouth = (b: Bridge, p: ReturnType<typeof between>) => {
  const [x, y] = [b.x + Math.cos(p.turn) * p.long, b.y + Math.sin(p.turn) * p.long];
  const a = p.turn + p.cabin;
  return [x + Math.cos(a) * 2.5, y + Math.sin(a) * 2.5] as const;
};

describe('jet bridges', () => {
  it('know the doors that they can get to', () => {
    // All nose wheels stop at one place, so the front doors are close to each other.
    expect(doorOf(JET, 3, 0)!.ahead).toBeCloseTo(12.2, 1);
    expect(doorOf(HEAVY, 4, 0)!.ahead).toBeCloseTo(22.7, 1);
    expect(doorOf(HEAVY, 4, 1)!.ahead).toBeCloseTo(10.9, 1);
    expect(doorOf(JET, 3, 1)).toBeNull();
  });

  it('end right at the hull, square to it', () => {
    let docked = 0;
    for (const { ident, gates, plans } of fields) {
      for (const b of plans) {
        const g = gates.find((q) => q.stand === b.stand);
        if (!g) continue;
        const door = doorOf(g.place === 4 ? HEAVY : JET, g.place, b.door);
        const p = door && dockedAt(b, g, door);
        if (!p) continue;
        docked++;
        const [x, y] = mouth(b, p);
        const [dx, dy] = [x - g.x, y - g.y];
        const ahead = dx * Math.cos(g.turn) + dy * Math.sin(g.turn);
        const left = dy * Math.cos(g.turn) - dx * Math.sin(g.turn);
        expect(ahead, `${ident} ${g.name}`).toBeCloseTo(door!.ahead, 6);
        expect(left, `${ident} ${g.name}`).toBeCloseTo(door!.half, 6);
        expect(p.long).toBeLessThanOrEqual(34);
      }
    }
    expect(docked).toBeGreaterThan(90);
  });

  it('wait clear of every aircraft, also of those next to them', () => {
    let near = 0;
    for (const { ident, gates, plans } of fields) {
      for (const b of plans.filter((q) => q.stand >= 0)) {
        const [x, y] = mouth(b, b.idle);
        for (const g of gates) {
          const [dx, dy] = [x - g.x, y - g.y];
          const left = Math.abs(dy * Math.cos(g.turn) - dx * Math.sin(g.turn));
          const ahead = dx * Math.cos(g.turn) + dy * Math.sin(g.turn);
          const [nose, half] = g.place === 4 ? [32, 3.4] : [18.5, 2.1];
          if (ahead < nose && ahead > -20 && left < half + 1) near++;
          if (g.stand === b.stand && ahead < nose)
            expect(left, `${ident} ${g.name}`).toBeGreaterThan(half + 1);
        }
      }
    }
    expect(near).toBe(0);
  });

  it('serve each door only once', () => {
    for (const { plans } of fields) {
      const doors = plans.filter((b) => b.stand >= 0).map((b) => `${b.stand} ${b.door}`);
      expect(new Set(doors).size).toBe(doors.length);
      expect(doors.length / plans.length).toBeGreaterThan(0.6);
    }
  });

  it('come after the arrival, are away before the departure, and move without a jump', () => {
    const [came, goes] = [1000, 3000];
    expect(shareAt(came, came, goes)).toBe(0);
    expect(shareAt(came + 60, came, goes)).toBe(1);
    expect(shareAt(goes - 15, came, goes)).toBe(0);
    expect(shareAt(500, -Infinity, Infinity)).toBe(1);
    const { gates, plans } = fields[0]!;
    const b = plans.find(
      (q) =>
        q.stand >= 0 &&
        dockedAt(
          q,
          gates.find((g) => g.stand === q.stand)!,
          doorOf(JET, 3, 0)!,
        ),
    )!;
    const g = gates.find((q) => q.stand === b.stand)!;
    const there = dockedAt(b, g, doorOf(JET, 3, 0)!)!;
    let last = mouth(b, between(b.idle, there, shareAt(came, came, goes)));
    for (let t = came; t < goes; t += 0.5) {
      const now = mouth(b, between(b.idle, there, shareAt(t, came, goes)));
      expect(Math.hypot(now[0] - last[0], now[1] - last[1])).toBeLessThan(0.6);
      last = now;
    }
    expect(between(b.idle, there, 0)).toEqual(b.idle);
  });

  it('never touch an aircraft while the airport is busy', { timeout: 60_000 }, () => {
    const { gates, plans } = fields[0]!;
    const p = new Pilot('KSFO', null, undefined, true, AIRLINES);
    // Far from all runways, where nobody has to wait for it.
    p.put(-2600, 2600, 0);
    let moved = 0;
    let arrived = 0;
    const seen = new Set<number>();
    const hits: string[] = [];
    for (let k = 0; k < 2400; k++) {
      p.second();
      if (k % 3) continue;
      const guests = p.live.guests('KSFO', p.time);
      const rolling = p.live
        .flights('KSFO', p.time)
        .flatMap((f) =>
          f.pose && f.pose.up < 2 ? [{ f, pose: f.pose, craft: CRAFT[f.craft]! }] : [],
        );
      for (const b of plans) {
        const g = gates.find((q) => q.stand === b.stand);
        const v = g && guests.get(b.stand);
        const door = g && doorOf(g.place === 4 ? HEAVY : JET, g.place, b.door);
        const there = g && door && dockedAt(b, g, door);
        const share = v && there ? shareAt(p.time, v.came, v.goes) : 0;
        if (share > 0 && share < 1) moved++;
        if (v && v.came > 0 && v.came < p.time && share === 1 && !seen.has(b.stand)) {
          seen.add(b.stand);
          arrived++;
        }
        const pose = there ? between(b.idle, there, share) : b.idle;
        const [mx, my] = mouth(b, pose);
        for (const { f, pose: at, craft } of rolling) {
          if (Math.hypot(at.x - b.x, at.y - b.y) > 90) continue;
          for (let i = 0; i <= 8; i++) {
            const [x, y] = [b.x + ((mx - b.x) * i) / 8, b.y + ((my - b.y) * i) / 8];
            const [dx, dy] = [x - at.x, y - at.y];
            const ahead = dx * Math.cos(at.turn) + dy * Math.sin(at.turn);
            const left = Math.abs(dy * Math.cos(at.turn) - dx * Math.sin(at.turn));
            // The one at the door is meant to be close.
            const own = v && share > 0 && i > 5 && Math.hypot(at.x - g!.x, at.y - g!.y) < 1;
            if (!own && ahead < craft.nose && ahead > craft.nose - craft.long && left < 2)
              hits.push(`${f.craft} at ${g?.name || b.stand}, ${p.time} s`);
          }
        }
      }
    }
    expect([...new Set(hits)]).toEqual([]);
    expect(moved).toBeGreaterThan(20);
    expect(arrived).toBeGreaterThan(1);
  });
});
