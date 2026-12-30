import type { ParkedKind } from './airfields.ts';
import { type FieldLamps, MAST } from './lamps.ts';
import { FUEL, type Hangar, type HangarField, onWall } from './hangars.ts';
import { type Corner, corners, type Gate, type TerminalField, wallsOf } from './terminals.ts';

/** Numbers for each pool of light on the ground, see `Lights`. */
export const POOL = 9;
/** Numbers for each lamp that is seen, and for each corner of a shade. */
export const SPOT = 5;
export const SHADE = 4;

/** Light at an airport besides its masts, in the space of what stands there: east, up, south, m. */
export interface Lights {
  /**
   * Middle; half length and half width, m; compass direction of the length, rad; strength; from warm (0) to
   * white (1); round (0) or as sharp as a room (1).
   */
  pools: number[];
  /** Place, strength and color of each lamp. */
  spots: number[];
  /** Triangles where things keep the light off the ground: place and how much, 0 to 1. */
  shades: number[];
}
export const noLights = (): Lights => ({ pools: [], spots: [], shades: [] });

/** Light of pools at a place on the ground: as in the list of `Lights`, east and south, m. */
export function lightAt(pools: readonly number[], east: number, south: number): number {
  let sum = 0;
  for (let k = 0; k < pools.length; k += POOL) {
    const [dx, dz] = [east - pools[k]!, south - pools[k + 2]!];
    const [long, wide] = [pools[k + 3]!, pools[k + 4]!];
    if (Math.abs(dx) + Math.abs(dz) > 1.5 * (long + wide)) continue;
    const [c, s] = [Math.sin(pools[k + 5]!), -Math.cos(pools[k + 5]!)];
    const r = ((dx * c + dz * s) / long) ** 2 + ((dz * c - dx * s) / wide) ** 2;
    if (r < 1) sum += pools[k + 6]! * (1 - r) ** 2 * (1 - 0.65 * r);
  }
  return sum;
}

const EARTH = 6.371e6;

/** Puts lights from the flat space of an airport (x, y, height above the sea) into a list. */
class Pen {
  private readonly sin: number;
  private readonly cos: number;
  private readonly heading: number;
  constructor(
    headingDeg: number,
    private readonly to: Lights,
  ) {
    this.heading = (headingDeg * Math.PI) / 180;
    this.sin = Math.sin(this.heading);
    this.cos = Math.cos(this.heading);
  }
  private at([x, y]: Corner, z: number): [number, number, number] {
    const down = (x * x + y * y) / (2 * EARTH);
    return [x * this.sin - y * this.cos, z - down, -(x * this.cos + y * this.sin)];
  }
  /** `turn` is the direction of the length from the x axis to the left. */
  pool(
    p: Corner,
    z: number,
    [long, wide]: readonly [number, number],
    turn: number,
    strength: number,
    white: number,
    room = false,
  ): void {
    const { pools } = this.to;
    pools.push(...this.at(p, z), long, wide, this.heading - turn, strength, white, room ? 1 : 0);
  }
  spot(p: Corner, z: number, light: number, white: number): void {
    this.to.spots.push(...this.at(p, z), light, white);
  }
}

/** Pools below the masts of an airport, from its list of lamps. */
export function mastPools({ places, looks }: FieldLamps): number[] {
  const out: number[] = [];
  for (let k = 0; k < looks.length / 8; k++) {
    if (looks[8 * k] !== MAST) continue;
    const high = looks[8 * k + 4]!;
    const [east, up, south] = places.subarray(3 * k, 3 * k + 3) as unknown as [
      ...[number, number, number],
    ];
    // New lamps are white, some old ones still warm.
    const luck = (Math.abs(east * 0.37 + south * 0.71) % 97) / 97;
    const white = luck < (high > 15 ? 0.2 : 0.4) ? 0.1 : 0.55 + 0.45 * luck;
    const [reach, strong] = high > 15 ? [98, 1.1] : [46, 0.85];
    out.push(east, up - high, south, reach, reach, 0, strong, white, 0);
  }
  return out;
}

/** Height of the lamps of a mobile tower, m, and how far before it its light falls. */
export const TOWER = 7.3;
const BEFORE = 13;
/** Mobile light towers at stands that no mast reaches. `spots`: place, direction and ground. */
export function towerLights(
  headingDeg: number,
  spots: readonly { x: number; y: number; turn: number; ground: number }[],
  to: Lights,
): void {
  const pen = new Pen(headingDeg, to);
  for (const { x, y, turn, ground } of spots) {
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    pen.pool([x + BEFORE * c, y + BEFORE * s], ground, [44, 36], turn, 1, 0.95);
    pen.spot([x + 1.05 * c, y + 1.05 * s], ground + TOWER, 0.7, 0.95);
  }
}

/** Way from one floodlight on a terminal to the next, m, and how far from a gate they still make sense. */
const FLOODS = 15;
const NEAR = 40;

/** Floodlights on the roofs of terminals above the stands, and what shines through their glass. */
export function terminalLights(field: TerminalField, gates: readonly Gate[], to: Lights): void {
  const pen = new Pen(field.at[2], to);
  for (const h of field.halls) {
    for (const w of wallsOf(corners(h.ring))) {
      if (w.length < 8) continue;
      const many = Math.max(1, Math.round(w.length / FLOODS));
      const turn = Math.atan2(w.along[1], w.along[0]);
      for (let k = 0; k < many; k++) {
        const s = ((k + 0.5) * w.length) / many;
        const [x, y] = onWall(w, s, 28);
        if (!gates.some((g) => Math.hypot(g.x - x, g.y - y) < NEAR)) continue;
        pen.pool(onWall(w, s, 17), h.floor, [18, 25], turn, 0.5, 0.9);
        pen.spot(onWall(w, s, 0.7), h.top - 0.7, 0.55, 0.9);
        if (h.style === 'glass') pen.pool(onWall(w, s, 4), h.floor, [13, 9], turn, 0.34, 0.35);
      }
    }
  }
}

/** Whether a door has a lamp above it, and whether somebody works behind it at night. */
export const lampAt = (d: { luck: number; large: boolean }): boolean => d.luck < 0.45 || d.large;
export const roomLit = (d: { luck: number }): boolean => d.luck < 0.45;

/** Lamps above hangar doors, light that falls out of open ones, and the lamp of the fuel point. */
export function hangarLights(field: HangarField, hangars: readonly Hangar[], to: Lights): void {
  const pen = new Pen(field.at[2], to);
  for (const h of hangars) {
    const rooms = new Set<string>();
    for (const d of h.doors) {
      const { wall: w, room } = d;
      const middle = (d.from + d.to) / 2;
      const half = (d.to - d.from) / 2;
      const turn = Math.atan2(w.along[1], w.along[0]);
      if (lampAt(d)) {
        const large = d.large ? 1.5 : 1;
        pen.pool(onWall(w, middle, 4), d.floor, [8.5 * large, 8 * large], turn, 0.42, 0.55);
        pen.spot(onWall(w, middle, 0.5), d.floor + d.high + 0.4, 0.16 * large, 0.55);
      }
      if (!room) continue;
      // Doors of one hall share its room, and the first one decides about its lamps.
      const key = `${h.walls.indexOf(w)} ${room.from} ${room.to}`;
      const first = h.doors.find(
        (o) => o.wall === w && o.room?.from === room.from && o.room.to === room.to,
      )!;
      if (!roomLit(first)) continue;
      pen.pool(onWall(w, middle, 3.5), d.floor, [half * 1.15, 11], turn, 0.5, 0.3);
      if (rooms.has(key)) continue;
      rooms.add(key);
      const s = (room.from + room.to) / 2;
      const size = [(room.to - room.from) / 2, room.deep / 2] as const;
      pen.pool(onWall(w, s, -room.deep / 2), d.floor, size, turn, 0.85, 0.4, true);
    }
  }
  if (!field.fuel.length) return;
  const [x, y, t, z] = field.fuel as [number, number, number, number];
  const turn = (t * Math.PI) / 1800;
  const at = (u: number, v: number): Corner => [
    x / 10 + u * Math.cos(turn) - v * Math.sin(turn),
    y / 10 + u * Math.sin(turn) + v * Math.cos(turn),
  ];
  pen.pool(at(FUEL.pump - 1.5, 1.2), z / 100, [12, 10], turn, 1, 1);
  pen.spot(at(FUEL.long / 2 - 0.75, -1), z / 100 + 5.2, 0.4, 1);
}

type P2 = readonly [number, number];
/** A flat shape with a soft edge, as triangles: x, y and how dark. */
function soft(ring: readonly P2[], edge: number, dark: number): [number, number, number][] {
  const n = ring.length;
  const area = ring.reduce((sum, a, k) => {
    const b = ring[(k + 1) % n]!;
    return sum + a[0] * b[1] - b[0] * a[1];
  }, 0);
  const side = Math.sign(area) || 1;
  const outer = ring.map((b, k): P2 => {
    const [a, c] = [ring[(k + n - 1) % n]!, ring[(k + 1) % n]!];
    const [u, v] = [
      Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
      Math.hypot(c[0] - b[0], c[1] - b[1]) || 1,
    ];
    const x = ((b[1] - a[1]) / u + (c[1] - b[1]) / v) * side;
    const y = (-(b[0] - a[0]) / u - (c[0] - b[0]) / v) * side;
    const f = edge / Math.max((x * x + y * y) / 2, 0.6);
    return [b[0] + x * f, b[1] + y * f];
  });
  const out: [number, number, number][] = [];
  for (let k = 0; k < n; k++) {
    const m = (k + 1) % n;
    if (k > 0 && m > 0) out.push([...ring[0]!, dark], [...ring[k]!, dark], [...ring[m]!, dark]);
    out.push([...ring[k]!, dark], [...outer[k]!, 0], [...outer[m]!, 0]);
    out.push([...ring[k]!, dark], [...outer[m]!, 0], [...ring[m]!, dark]);
  }
  return out;
}

/** What a type of aircraft keeps from the ground below it: ahead, right, how dark. */
export function shadeOf(kind: ParkedKind): [number, number, number][] {
  if (!kind.outline) return [];
  const [nose, tail, half] = kind.outline.hull as [number, number, number, number];
  const wide = Math.max(half, 0.5);
  const blunt = Math.min(wide * 1.6, (nose - tail) * 0.12);
  const hull: P2[] = [
    [nose - blunt * 0.3, wide * 0.35],
    [nose - blunt, wide],
    [tail * 0.55, wide],
    [tail, wide * 0.3],
    [tail, -wide * 0.3],
    [tail * 0.55, -wide],
    [nose - blunt, -wide],
    [nose - blunt * 0.3, -wide * 0.35],
  ];
  const out = soft(hull, 0.9 + wide * 0.7, 0.8);
  // High wings let more light in from the side.
  for (const [list, dark] of [
    [kind.outline.wing, 0.6],
    [kind.outline.tail, 0.35],
  ] as const) {
    const [front, deep, tip, tipDeep, span, high] = list as [
      ...[number, number, number, number, number, number],
    ];
    const less = dark * Math.exp(-high / 9);
    for (const s of [1, -1])
      out.push(
        ...soft(
          [
            [front, 0],
            [tip, s * span],
            [tip - tipDeep, s * span],
            [front - deep, 0],
          ],
          0.6 + high * 0.45,
          less,
        ),
      );
  }
  return out;
}

/** Lays the shade of an aircraft on the ground. `spot`: east, up, south and heading in degrees. */
export function layShade(
  shape: readonly (readonly [number, number, number])[],
  spot: readonly [number, number, number, number],
  to: Lights,
): void {
  const a = (spot[3] * Math.PI) / 180;
  const [sin, cos] = [Math.sin(a), Math.cos(a)];
  for (const [ahead, right, dark] of shape)
    to.shades.push(
      ...[spot[0] + sin * ahead + cos * right, spot[1], spot[2] - cos * ahead + sin * right, dark],
    );
}
