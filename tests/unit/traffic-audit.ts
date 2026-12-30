import { CRAFT } from '../../src/traffic/craft.ts';
import { Field, type Flight } from '../../src/traffic/field.ts';
import { type FieldFacts, Schedule, type Wind } from '../../src/traffic/schedule.ts';
import { type FieldFile, Ways } from '../../src/traffic/ways.ts';

/** Fills an airport and lets its traffic run, as the simulator does. */
export function runField(
  file: FieldFile,
  facts: FieldFacts,
  wind: Wind,
  minutes: number,
  most = 1e9,
) {
  const ways = new Ways(file);
  const field = new Field(ways);
  const list = Object.values(CRAFT);
  const visitor = (place: number, chance: number) => {
    const fit = list.filter((c) => c.place === place);
    const craft = fit[Math.floor(chance * fit.length)]!;
    return { craft, kind: list.indexOf(craft), carrier: 0 };
  };
  ways.stands.forEach((s, k) => {
    if (s.craft < 0) return;
    const v = visitor(s.place, (s.chance & 255) / 256);
    field.park(k, v.craft, v.kind, 0);
  });
  const schedule = new Schedule(field, facts, visitor, wind, 10 * 3600, 0);
  while (schedule.flights.length < most && schedule.step(minutes * 60)) {
    // Everything is planned before it is looked at.
  }
  return { field, schedule };
}

interface Seen {
  id: string;
  x: number;
  y: number;
  up: number;
  turn: number;
  long: number;
  nose: number;
  span: number;
}

/** Corners of hull and wing as two boxes; not the way in which the planner sees aircraft. */
function boxes(s: Seen): [number, number][][] {
  const [cos, sin] = [Math.cos(s.turn), Math.sin(s.turn)];
  const at = (u: number, v: number): [number, number] => [
    s.x + u * cos - v * sin,
    s.y + u * sin + v * cos,
  ];
  const box = (u0: number, u1: number, v: number) => [at(u0, -v), at(u1, -v), at(u1, v), at(u0, v)];
  const wide = s.long * 0.055;
  return [box(s.nose - s.long, s.nose, wide), box(-s.span * 0.14, -s.span * 0.05, s.span / 2)];
}

/** Whether two boxes overlap: there is no line between them. */
function overlap(a: [number, number][], b: [number, number][]): boolean {
  for (const p of [a, b]) {
    for (let k = 0; k < 4; k++) {
      const [u, v] = [p[k]!, p[(k + 1) % 4]!];
      const [nx, ny] = [v[1] - u[1], u[0] - v[0]];
      const span = (q: [number, number][]) => q.map(([x, y]) => x * nx + y * ny);
      const [pa, pb] = [span(a), span(b)];
      if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
    }
  }
  return true;
}

/**
 * Looks at all aircraft every half second without asking the planner: collisions, two on one runway
 * while one of them is fast, close calls in the air, jumps, and aircraft that stand for too long.
 */
export function audit({ field }: { field: Field }): string[] {
  const { flights, standing, ways } = field;
  const found = new Map<string, string>();
  const say = (key: string, time: number, what: string) => {
    if (!found.has(key)) found.set(key, `${ways.ident} ${time.toFixed(1)} s: ${what}`);
  };
  const begin = Math.min(...flights.map((f) => f.plan.start));
  const end = Math.max(...flights.map((f) => f.plan.end));
  const name = (f: Flight) => `${f.what} ${f.id} ${f.craft.name} ${f.end.name}`;
  const last = new Map<number, { x: number; y: number; turn: number; still: number }>();
  for (let time = begin; time <= end; time += 0.5) {
    const moving: (Seen & { speed: number; runway: number })[] = [];
    for (const f of flights) {
      if (time < f.plan.start || time > f.plan.end) continue;
      const p = f.plan.at(time);
      const l = last.get(f.id);
      const way = l ? Math.hypot(p.x - l.x, p.y - l.y) : 0;
      if (way > 72) say(`jump ${f.id}`, time, `${name(f)} jumps ${way.toFixed(0)} m`);
      if (l && p.up < 1) {
        const turn = Math.abs(Math.atan2(Math.sin(p.turn - l.turn), Math.cos(p.turn - l.turn)));
        if (turn > 0.35)
          say(
            `turn ${f.id}`,
            time,
            `${name(f)} turns ${((turn * 180) / Math.PI).toFixed(0)} degrees at once`,
          );
      }
      const still = l && way < 0.05 ? l.still + 0.5 : 0;
      if (still > 400) say(`stuck ${f.id}`, time, `${name(f)} stands for ${still} s`);
      last.set(f.id, { x: p.x, y: p.y, turn: p.turn, still });
      const { long, nose, span } = f.craft;
      moving.push({ id: name(f), ...p, long, nose, span, speed: 2 * way, runway: f.end.runway });
    }
    const parked: Seen[] = standing
      .filter((g) => time > g.from && time < g.to)
      .map((g) => ({
        id: `parked ${g.craft.name}`,
        x: g.x,
        y: g.y,
        up: 0,
        turn: g.turn,
        long: g.craft.long,
        nose: g.craft.nose,
        span: g.craft.span,
      }));
    moving.forEach((a, k) => {
      for (const b of [...moving.slice(k + 1), ...parked]) {
        const far = Math.hypot(a.x - b.x, a.y - b.y);
        const reach = (Math.max(a.long, a.span) + Math.max(b.long, b.span)) / 2 + 12;
        if (far < reach && Math.abs(a.up - b.up) < 12) {
          if (boxes(a).some((p) => boxes(b).some((q) => overlap(p, q))))
            say(`hit ${a.id} ${b.id}`, time, `${a.id} hits ${b.id}`);
        }
        if (a.up > 15 && b.up > 15 && far < 150 && Math.abs(a.up - b.up) < 60)
          say(
            `near ${a.id} ${b.id}`,
            time,
            `${a.id} and ${b.id} are ${far.toFixed(0)} m apart in the air`,
          );
      }
    });
    for (const e of ways.ends.filter((_, k) => k % 2 === 0)) {
      const on = moving.filter((m) => {
        const [dx, dy] = [m.x - e.from[0], m.y - e.from[1]];
        const s = dx * e.way[0] + dy * e.way[1];
        const t = Math.abs(dy * e.way[0] - dx * e.way[1]);
        return m.up < 15 && s > 0 && s < e.length && t < e.width / 2;
      });
      // The one that uses this runway has it alone; others may cross it far away.
      const fast = on.find((m) => m.speed > 26 && m.runway === e.runway);
      for (const m of on) {
        if (!fast || m === fast) continue;
        say(`runway ${fast.id} ${m.id}`, time, `${m.id} is on ${e.name} while ${fast.id} rolls`);
      }
      const cross = on.find((m) => m.speed > 26 && m.runway !== e.runway);
      const close =
        cross &&
        on.find((m) => m.runway === e.runway && Math.hypot(m.x - cross.x, m.y - cross.y) < 350);
      if (close)
        say(
          `cross ${cross.id} ${close.id}`,
          time,
          `${close.id} is close to ${cross.id} on ${e.name}`,
        );
    }
  }
  // Nobody is still on the ground where the runway ends, or touches down before it begins.
  for (const f of flights) {
    const first = f.plan.doing.find((d) => d.what === 'takeoff');
    if (first) {
      const lift = Array.from({ length: 200 }, (_, k) =>
        f.plan.at(f.plan.start + first.from + k),
      ).find((p) => p.up > 0);
      const s = lift
        ? (lift.x - f.end.from[0]) * f.end.way[0] + (lift.y - f.end.from[1]) * f.end.way[1]
        : Infinity;
      if (s > f.end.length)
        say(
          `long ${f.id}`,
          f.plan.start,
          `${name(f)} lifts off ${s.toFixed(0)} m down the runway of ${f.end.length.toFixed(0)} m`,
        );
    }
  }
  return [...found.values()];
}
