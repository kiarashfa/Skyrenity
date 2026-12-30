import type { Corner, Gate } from './terminals.ts';

/** From the middle of the rotunda to the pivot of the cabin, m: as the model is built, and its limits. */
export const BUILT = 27.25;
const SHORTEST = 12;
const LONGEST = 34;
/** Usual way between both when an aircraft is there. */
const USUAL = 22;
/** The rotunda stands at least this far from the wall. */
const CLEAR = 2.6;
/** Floor at the rotunda and in the cabin of the model above the ground, m, and how much higher ours stands. */
export const FLOOR = 3.5;
const CABIN = 3.15;
export const RAISED = 1.2;
/** From the pivot of the cabin to the skin of the aircraft. */
const REACH = 2.5;
/** Where all nose wheels stop, m ahead of the middle of the stand, by its size. */
export const WHEEL: Readonly<Record<number, number>> = { 3: 12.8, 4: 22.3 };
/** An end of a bridge on the map belongs to a door within this distance. */
const NEAR = 20;

/** The door of an aircraft as a bridge needs it. */
export interface Door {
  /** Ahead of the middle of the stand, and from the middle of the hull to its side, m. */
  ahead: number;
  half: number;
  /** Height of its floor above the ground, m. */
  sill: number;
}

/** One bridge: what never moves. */
export interface Bridge {
  /** Middle of the rotunda, and the ground there. */
  x: number;
  y: number;
  ground: number;
  /** The fixed corridor from the wall to the rotunda. */
  corridor: Corner[];
  /** Number of the stand that it serves, -1 for none, and which door from the front. */
  stand: number;
  door: number;
  /** Where it waits when nobody is there. */
  idle: Pose;
}

/** How a bridge stands. Directions are from the x axis of the airport to the left, rad. */
export interface Pose {
  turn: number;
  long: number;
  /** Floor of the cabin above that of the rotunda, m. */
  rise: number;
  /** Direction of the cabin against that of the tunnel. */
  cabin: number;
}

const around = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Doors that a type has at a stand; jets give their second one only to a second bridge. */
export function doorOf(
  kind: { wheel: number; body: readonly [number, number]; skin?: { doors: readonly number[] } },
  place: number,
  number: number,
): Door | null {
  const at = kind.skin?.doors[number];
  // Behind the wing no bridge gets to a door.
  if (at === undefined || at < 3) return null;
  const [middle, half] = kind.body;
  return { ahead: (WHEEL[place] ?? 12.8) - kind.wheel + at, half, sill: middle - 0.36 * half };
}
export const USUAL_DOOR: Readonly<Record<number, readonly Door[]>> = {
  3: [{ ahead: 12.6, half: 2, sill: 2.7 }],
  4: [
    { ahead: 22.5, half: 3, sill: 4.6 },
    { ahead: 11, half: 3, sill: 4.6 },
  ],
};

/** Where the cabin has its pivot when it is at a door. */
function pivot(g: Gate, d: Door): Corner {
  const [c, s] = [Math.cos(g.turn), Math.sin(g.turn)];
  const left = d.half + REACH;
  return [g.x + d.ahead * c - left * s, g.y + d.ahead * s + left * c];
}

/** How a bridge stands at a door of an aircraft. Null where it cannot get there. */
export function dockedAt(b: Pick<Bridge, 'x' | 'y'>, g: Gate, d: Door): Pose | null {
  const [px, py] = pivot(g, d);
  const [dx, dy] = [px - b.x, py - b.y];
  const long = Math.hypot(dx, dy);
  if (long < SHORTEST || long > LONGEST) return null;
  const turn = Math.atan2(dy, dx);
  // The cabin looks to the right of the aircraft, straight at its hull.
  const cabin = around(g.turn - Math.PI / 2 - turn);
  if (Math.abs(cabin) > 1.9) return null;
  return { turn, long, rise: d.sill - CABIN - RAISED, cabin };
}

/** Room that an aircraft takes at a stand, by its size: hull and wings, m from the middle of the stand. */
export const ROOM: Readonly<
  Record<
    number,
    { nose: number; tail: number; half: number; front: number; rear: number; span: number }
  >
> = {
  3: { nose: 18.5, tail: 26, half: 2.1, front: 5, rear: 12, span: 18 },
  4: { nose: 32, tail: 45, half: 3.4, front: 8, rear: 20, span: 33 },
};

/** Whether a bridge would touch an aircraft at a stand, with some meters to spare. */
function touches(b: { x: number; y: number }, p: Pose, g: Gate, spare: number): boolean {
  const room = ROOM[g.place];
  if (!room) return false;
  const [c, s] = [Math.cos(g.turn), Math.sin(g.turn)];
  const end = p.turn + p.cabin;
  const px = b.x + Math.cos(p.turn) * p.long;
  const py = b.y + Math.sin(p.turn) * p.long;
  const hit = (x: number, y: number) => {
    const [dx, dy] = [x - g.x, y - g.y];
    const ahead = dx * c + dy * s;
    const left = Math.abs(dy * c - dx * s);
    const hull = ahead < room.nose + spare && ahead > -room.tail && left < room.half + spare;
    return hull || (ahead < room.front && ahead > -room.rear && left < room.span + spare);
  };
  for (let k = 0; k <= 12; k++) {
    const f = k / 12;
    if (hit(b.x + (px - b.x) * f, b.y + (py - b.y) * f)) return true;
  }
  // The cabin is wide: its middle and both corners.
  for (const side of [-1.9, 0, 1.9]) {
    if (
      hit(
        px + Math.cos(end) * REACH - Math.sin(end) * side,
        py + Math.sin(end) * REACH + Math.cos(end) * side,
      )
    )
      return true;
  }
  return false;
}

/** The place on a line at a distance from its beginning. */
function alongLine(line: readonly Corner[], way: number): Corner {
  let left = way;
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1]!, line[k]!];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= long && long > 0) {
      const f = left / long;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    left -= long;
  }
  return line.at(-1)!;
}
const lengthOf = (line: readonly Corner[]) =>
  line.reduce(
    (n, p, k) => (k ? n + Math.hypot(p[0] - line[k - 1]![0], p[1] - line[k - 1]![1]) : 0),
    0,
  );

/** Where a bridge waits: as close to its door as it can without being in anybody's way. */
function waiting(
  b: { x: number; y: number },
  near: readonly Gate[],
  turn: number,
  reach: number,
  cabin: number,
): Pose {
  let best: Pose | null = null;
  for (const spare of [3, 1.5]) {
    for (let k = 0; k <= 32 && !best; k++) {
      const off = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.09;
      for (const less of [6, 8, 11, 15]) {
        const long = Math.max(SHORTEST, reach - less);
        const p = { turn: turn + off, long, rise: -0.4, cabin: cabin * 0.5 };
        if (!near.some((g) => touches(b, p, g, spare))) {
          best = p;
          break;
        }
      }
    }
  }
  return best ?? { turn, long: SHORTEST, rise: -0.4, cabin: 0 };
}

/** Finds for every bridge of the map its rotunda, its gate and its door. */
export function planBridges(lines: readonly number[][], gates: readonly Gate[]): Bridge[] {
  const all = lines.map((l) => ({
    ground: l[0]! / 10,
    line: Array.from({ length: (l.length - 1) / 2 }, (_, k): Corner => [
      l[2 * k + 1]! / 10,
      l[2 * k + 2]! / 10,
    ]),
    gate: null as Gate | null,
    door: 0,
  }));
  // The nearest pairs of an end and a door come first.
  const pairs = all.flatMap((b, i) => {
    const [x, y] = b.line.at(-1)!;
    return gates.flatMap((g) =>
      (USUAL_DOOR[g.place] ?? []).map((d, door) => {
        const p = pivot(g, d);
        return { i, g, door, far: Math.hypot(p[0] - x, p[1] - y) };
      }),
    );
  });
  const served = new Set<string>();
  for (const { i, g, door, far } of pairs.sort((a, b) => a.far - b.far)) {
    if (far > NEAR) break;
    const one = all[i]!;
    const key = `${g.stand} ${door}`;
    if (one.gate || served.has(key)) continue;
    one.gate = g;
    one.door = door;
    served.add(key);
  }
  return all.map(({ ground, line, gate, door }): Bridge => {
    const usual = gate && USUAL_DOOR[gate.place]![door]!;
    const goal = gate && usual ? pivot(gate, usual) : line.at(-1)!;
    const total = lengthOf(line);
    // The rotunda stands where the tunnel to the door has its usual length.
    let way = Math.min(CLEAR, total);
    for (let w = way; w < total; w += 0.5) {
      const [x, y] = alongLine(line, w);
      if (Math.hypot(goal[0] - x, goal[1] - y) >= USUAL) way = w;
    }
    const at = alongLine(line, way);
    const corridor: Corner[] = [];
    let gone = 0;
    line.forEach((p, k) => {
      if (k) gone += Math.hypot(p[0] - line[k - 1]![0], p[1] - line[k - 1]![1]);
      if (gone < way - 0.1) corridor.push(p);
    });
    corridor.push(at);
    const there = { x: at[0], y: at[1] };
    const docked = gate && usual ? dockedAt(there, gate, usual) : null;
    const turn = docked?.turn ?? Math.atan2(goal[1] - at[1], goal[0] - at[0]);
    const reach =
      docked?.long ?? clamp(Math.hypot(goal[0] - at[0], goal[1] - at[1]), SHORTEST, LONGEST);
    const near = gates.filter((g) => Math.hypot(g.x - at[0], g.y - at[1]) < 95);
    const idle = waiting(there, near, turn, reach, docked?.cabin ?? 0);
    return {
      ...{ ...there, ground, corridor, door, idle },
      stand: docked ? gate!.stand : -1,
    };
  });
}

const smooth = (v: number) => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};

/** On its way: it turns and lifts first, and goes straight at the door at the end. `share` is 1 at the door. */
export function between(a: Pose, b: Pose, share: number): Pose {
  const first = smooth(share / 0.62);
  const last = smooth((share - 0.38) / 0.62);
  return {
    turn: a.turn + around(b.turn - a.turn) * first,
    long: a.long + (b.long - a.long) * last,
    rise: a.rise + (b.rise - a.rise) * first,
    cabin: a.cabin + (b.cabin - a.cabin) * first,
  };
}

/** Seconds after the arrival until it moves, how long that takes, and how early it is away before the departure. */
const WAIT = 14;
const TAKES = 34;
const EARLY = 20;

/** How far a bridge is at the door of an aircraft that came and goes at these times. */
export function shareAt(time: number, came: number, goes: number): number {
  return clamp(Math.min((time - came - WAIT) / TAKES, (goes - EARLY - time) / TAKES), 0, 1);
}
