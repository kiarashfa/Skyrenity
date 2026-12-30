import { describe, expect, it } from 'vitest';
import { loadWays, TRAFFIC } from '../../src/data/traffic.ts';
import { CRAFT } from '../../src/traffic/craft.ts';
import { room } from '../../src/traffic/plan.ts';
import { LiveTraffic, type Player } from '../../src/traffic/live.ts';
import { type FlightNews, Planner } from '../../src/traffic/planner.ts';
import { flowFor } from '../../src/traffic/schedule.ts';
import { Tower } from '../../src/traffic/tower.ts';
import { Track } from '../../src/traffic/track.ts';
import { Ways } from '../../src/traffic/ways.ts';
import { PLACES } from '../../src/world/airfields.ts';

const files = await loadWays();
const fileOf = (ident: string) => files.find((f) => f.ident === ident)!;

describe('the ground of the airports', () => {
  it('has facts and runway names that fit together', () => {
    expect(files.map((f) => f.ident).sort()).toEqual(Object.keys(TRAFFIC).sort());
    for (const f of files) {
      const names = new Ways(f).ends.map((e) => e.name);
      const facts = TRAFFIC[f.ident]!;
      const used = (facts.flows ?? []).flatMap((q) =>
        [q, q.heavy, q.small].flatMap((u) => [...(u?.land ?? []), ...(u?.leave ?? [])]),
      );
      for (const n of [...used, ...(facts.right ?? [])]) expect(names, f.ident).toContain(n);
    }
  });

  it('protects every way that lies on a runway', () => {
    for (const f of files) {
      const w = new Ways(f);
      for (const [k, e] of w.edges.entries()) {
        if (e.kind === 2) continue;
        for (let n = 1; n < e.points.length; n++) {
          const [a, b] = [e.points[n - 1]!, e.points[n]!];
          for (let s = 0; s <= 1; s += 0.05) {
            const [x, y] = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
            for (const q of w.ends) {
              const along = (x - q.from[0]) * q.way[0] + (y - q.from[1]) * q.way[1];
              const off = Math.abs((y - q.from[1]) * q.way[0] - (x - q.from[0]) * q.way[1]);
              if (along < 0 || along > q.length || off > q.width / 2 - 1) continue;
              expect((e.strip >> q.runway) & 1, `${f.ident} edge ${k} on ${q.name}`).toBe(1);
            }
          }
        }
      }
    }
  });

  it('is entered over a hold line everywhere', () => {
    for (const f of files) {
      const w = new Ways(f);
      for (const [n, links] of w.links.entries()) {
        const strips = new Set(links.map((s) => w.edges[s.edge]!.strip > 0));
        const runway = links.some((s) => w.edges[s.edge]!.kind === 2);
        // Where a way leads from free ground into a strip, there is a line to wait at.
        if (strips.size === 2 && !runway) {
          const lines = w.holds.get(n) ?? 0;
          const near = w.ends.some((e) => {
            const [x, y] = w.nodes[n]!;
            const s = (x - e.from[0]) * e.way[0] + (y - e.from[1]) * e.way[1];
            const t = Math.abs((y - e.from[1]) * e.way[0] - (x - e.from[0]) * e.way[1]);
            return s > 0 && s < e.length && t < e.width / 2;
          });
          expect(lines > 0 || !near, `${f.ident} node ${n}`).toBe(true);
        }
      }
    }
  });
});

describe('the tower', () => {
  const ends = new Ways(fileOf('KSFO')).ends;
  const runway = (name: string) => ends.find((e) => e.name === name)!.runway;

  it('gives a runway to one aircraft at a time', () => {
    const t = new Tower(ends);
    t.take(1 << runway('28R'), 100, 150, 'land', false, 1);
    expect(t.free(runway('28R'), 120, 130, 'cross', 2)).toBe(false);
    expect(t.free(runway('28R'), 170, 200, 'leave', 2)).toBe(true);
    expect(t.free(runway('28L'), 120, 130, 'land', 2)).toBe(true);
  });

  it('keeps crossing runways apart only where they meet', () => {
    const t = new Tower(ends);
    t.take(1 << runway('28R'), 100, 150, 'land', false, 1, [110, 125]);
    expect(t.free(runway('1L'), 90, 140, 'leave', 2, [115, 130])).toBe(false);
    expect(t.free(runway('1L'), 90, 180, 'leave', 2, [140, 160])).toBe(true);
    // Taxiing over the other runway is no matter.
    expect(t.free(runway('1L'), 110, 120, 'cross', 2)).toBe(true);
  });

  it('waits longer behind a heavy aircraft', () => {
    const t = new Tower(ends);
    t.take(1 << runway('28R'), 100, 150, 'leave', true, 1);
    expect(t.free(runway('28R'), 170, 200, 'leave', 2)).toBe(false);
    expect(t.free(runway('28R'), 230, 260, 'leave', 2)).toBe(true);
  });

  it('turns the airport around with the wind', () => {
    const land = (from: number) => flowFor(ends, TRAFFIC['KSFO']!, { from, speed: 8 }).land;
    expect(land(290)).toEqual(['28L', '28R']);
    expect(land(170)).toEqual(['19L', '19R']);
    const sql = new Ways(fileOf('KSQL')).ends;
    expect(flowFor(sql, TRAFFIC['KSQL']!, { from: 130, speed: 5 }).land).toEqual(['12']);
    expect(flowFor(sql, TRAFFIC['KSQL']!, { from: 310, speed: 5 }).land).toEqual(['30']);
  });
});

describe('ways', () => {
  it('are found without following a runway', () => {
    const w = new Ways(fileOf('KSFO'));
    const [a, b] = [w.stands[0]!, w.stands.at(-1)!];
    const steps = w.route(a.node, new Map([[b.node, 0]]))!;
    expect(steps.length).toBeGreaterThan(3);
    expect(steps.every((s) => w.edges[s.edge]!.kind !== 2)).toBe(true);
    steps.slice(1).forEach((s, k) => expect(w.from(s)).toBe(w.to(steps[k]!)));
  });

  it('have round corners', () => {
    const t = new Track(
      [
        [0, 0],
        [100, 0],
        [100, 100],
      ],
      25,
    );
    expect(t.length).toBeLessThan(200);
    expect(t.length).toBeGreaterThan(180);
    expect(t.bend(80, 110)).toBeCloseTo(1 / 25, 3);
    expect(t.at(-10)).toEqual([-10, 0]);
    expect(t.turn(t.length)).toBeCloseTo(Math.PI / 2, 2);
  });
});

describe('aircraft on the ground', () => {
  it('know the room between them', () => {
    const craft = CRAFT['b738']!;
    const at = (x: number, y: number, turn = 0) => ({ craft, x, y, turn });
    // Wing to wing.
    expect(room(at(0, 0), at(0, 40))).toBeGreaterThan(2);
    expect(room(at(0, 0), at(0, 40))).toBeLessThan(4.3);
    expect(room(at(0, 0), at(0, 30))).toBeLessThan(0.1);
    expect(room(at(0, 0), at(50, 0))).toBeGreaterThan(5);
  });
});

describe('other aircraft and the player', () => {
  const kinds = Object.values(CRAFT).map((c) => ({
    ...{ name: c.name, class: PLACES[c.place]!, often: 1, length: c.long, wheel: c.wheel },
    ...{ body: [1, 1] as [number, number], from: 0, triangles: 1 },
    fin: [0, 0, 0, 0] as [number, number, number, number],
  }));
  const far: Player = { at: { lat: 0.5, lon: -2, height: 5000 }, heading: 0, up: 5000, speed: 0 };
  const file = fileOf('KSQL');
  /** San Carlos with twenty minutes of plans, seen from second 0. */
  const open = () => {
    const live = new LiveTraffic([file], () => 0);
    const news: FlightNews[] = [];
    const planner = new Planner({ files: [file], facts: TRAFFIC, kinds, carriers: [], day: 36000 });
    const wind = { from: 310, speed: 5 };
    for (const time of [0, 400, 800]) {
      for (const _ of planner.look({ time, wind, near: ['KSQL'] }, (f) => news.push(f))) {
        // One plan after the other.
      }
    }
    for (const f of news) live.hear(f, kinds[f.kind]!.name);
    return { live, news };
  };
  const meters = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
    Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat)) * 6.37e6;

  it('are on time while the player is far away', () => {
    const { live, news } = open();
    const free = open().live;
    expect(news.length).toBeGreaterThan(5);
    for (let t = 0; t < 600; t += 0.5) live.step(t, far);
    expect(live.at(600)).toEqual(free.at(600));
    expect(live.broken).toEqual([]);
  });

  it('stop for the player on a taxiway and go on afterwards', () => {
    const { live, news } = open();
    // Somebody who taxis; the player stands where it will be in twenty seconds.
    const one = news.find((f) => f.start > 20 && f.what === 'leave' && f.craft >= 0)!;
    const from = one.start + one.doing.find((d) => d.what === 'taxi out')!.from + 25;
    const there = (t: number) => live.at(t).find((m) => m.id === one.id)!;
    const spot = there(from + 20);
    const player: Player = { at: { ...spot.at }, heading: spot.heading + 1.5, up: 0, speed: 0 };
    let least = Infinity;
    for (let t = from; t < from + 80; t += 0.5) {
      live.step(t, player);
      least = Math.min(least, meters(there(t).at, player.at));
    }
    expect(least).toBeGreaterThan(8);
    expect(meters(there(from + 60).at, there(from + 79).at)).toBeLessThan(0.5);
    for (let t = from + 80; t < from + 120; t += 0.5) live.step(t, far);
    expect(meters(there(from + 80).at, there(from + 119).at)).toBeGreaterThan(15);
  });

  it('go around when the player is on the runway, and come back in time', () => {
    const { live, news } = open();
    const one = news.find((f) => f.touch !== null && f.start + f.touch > 60 && f.what !== 'leave')!;
    const touch = one.start + one.touch!;
    const there = (t: number) => live.at(t).find((m) => m.id === one.id && m.up > 1);
    const mid = open()
      .live.at(touch + 1)
      .find((m) => m.id === one.id)!;
    const player: Player = { at: { ...mid.at }, heading: mid.heading, up: 0, speed: 0 };
    for (let t = touch - 60; t < touch + 30; t += 0.5) live.step(t, player);
    expect(live.broken.map((b) => b.id)).toContain(one.id);
    expect(there(touch + 25)!.up).toBeGreaterThan(40);
    // No jump where the new path begins.
    for (let t = touch - 30; t < touch + 20; t += 0.5) {
      expect(meters(there(t)!.at, there(t + 0.5)!.at)).toBeLessThan(30);
    }
    // Going back before that moment brings the approach back.
    live.step(touch - 50, far);
    for (let t = touch - 50; t < touch + 4; t += 0.5) live.step(t, far);
    expect(live.at(touch + 3).find((m) => m.id === one.id)!.up).toBeLessThan(1);
  });

  it('do not enter a runway on which the player rolls', () => {
    const { live, news } = open();
    const one = news.find((f) => f.start > 0 && f.what === 'leave')!;
    const off = one.start + one.doing.find((d) => d.what === 'takeoff')!.from;
    const w = new Ways(file);
    const end = w.ends[one.end]!;
    const place = live.at(off + 25).find((m) => m.id === one.id)!;
    const player: Player = {
      at: { ...place.at },
      heading: (end.course * Math.PI) / 180,
      up: 0,
      speed: 20,
    };
    for (let t = off - 30; t < off + 40; t += 0.5) live.step(t, player);
    const now = live.at(off + 39).find((m) => m.id === one.id)!;
    expect(['hold', 'taxi out']).toContain(now.doing);
  });

  it('are not beside the player when a flight begins', () => {
    const { live, news } = open();
    const one = news.find((f) => f.touch !== null && f.start + f.touch > 60)!;
    const t = one.start + one.touch! - 10;
    const m = live.at(t + 12).find((q) => q.id === one.id)!;
    live.sweep(t, { at: { ...m.at }, heading: m.heading, up: 0, speed: 0 });
    expect(live.at(t).some((q) => q.id === one.id)).toBe(false);
    expect(live.at(t).length).toBeGreaterThan(0);
  });
});
