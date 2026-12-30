/** A terminal building: its outline and how it looks. Made by scripts/pipeline/terminals.py. */
export interface Hall {
  name: string;
  style: 'glass' | 'fins' | 'panels';
  /** Which of its colors. */
  band: number;
  /** Heights above the sea, m: the apron in front, the lowest ground at its walls, the edge of the roof. */
  floor: number;
  foot: number;
  top: number;
  /** x and y in tenths of a meter in the space of the airport, counterclockwise. */
  ring: number[];
}

export interface TerminalField {
  ident: string;
  title: string;
  /** Latitude, longitude and heading of the x axis, degrees. */
  at: [number, number, number];
  halls: Hall[];
  /** Jet bridges from the wall outward, tenths of a meter: height of the ground, then x and y of each point. */
  bridges: number[][];
}

/** A gate that gets a sign: where its aircraft stands, and the direction of the nose, rad. */
export interface Gate {
  name: string;
  x: number;
  y: number;
  turn: number;
  /** Size of the place: 3 for jets, 4 for heavy ones. */
  place: number;
  /** Number of its first aircraft in the file of the airport, -1 for none; and its own number. */
  craft: number;
  stand: number;
}

export type Corner = [x: number, y: number];

export interface Wall {
  a: Corner;
  b: Corner;
  /** Direction from a to b, and outward. */
  along: Corner;
  out: Corner;
  length: number;
}

/** Height of the working level at the ground, and of the edge of the roof, m. */
export const SERVICE = 5.2;
export const PARAPET = 1.2;
/** Usual height of a floor, m. */
const FLOOR = 4.4;

export function corners(ring: readonly number[]): Corner[] {
  return Array.from({ length: ring.length / 2 }, (_, k) => [
    ring[2 * k]! / 10,
    ring[2 * k + 1]! / 10,
  ]);
}

/** The walls of a ring that runs counterclockwise: outside is to the right. */
export function wallsOf(ring: readonly Corner[]): Wall[] {
  return ring.flatMap((a, k): Wall[] => {
    const b = ring[(k + 1) % ring.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 0.05) return [];
    const along: Corner = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    return [{ a, b, along, out: [along[1], -along[0]], length }];
  });
}

/** Every wall of a ring moved outward. */
export function wider(ring: readonly Corner[], by: number): Corner[] {
  return ring.map((b, k) => {
    const a = ring[(k + ring.length - 1) % ring.length]!;
    const c = ring[(k + 1) % ring.length]!;
    const [u, v] = [
      Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
      Math.hypot(c[0] - b[0], c[1] - b[1]) || 1,
    ];
    const sx = (b[1] - a[1]) / u + (c[1] - b[1]) / v;
    const sy = -(b[0] - a[0]) / u - (c[0] - b[0]) / v;
    // Very sharp corners would run away.
    const f = by / Math.max((sx * sx + sy * sy) / 2, 0.5);
    return [b[0] + sx * f, b[1] + sy * f];
  });
}

/** Floors above the working level, and the height of each, m. */
export function floorsOf(h: Pick<Hall, 'floor' | 'top'>): { count: number; high: number } {
  const all = h.top - h.floor - SERVICE - PARAPET;
  const count = Math.max(1, Math.round(all / FLOOR));
  return { count, high: all / count };
}

/** Where the sign of a gate hangs: on the wall ahead of the nose, else on the nearest one. */
export function signAt(
  g: Gate,
  halls: readonly { walls: readonly Wall[] }[],
): { hall: number; at: Corner; out: Corner } | null {
  let best: { hall: number; at: Corner; out: Corner } | null = null;
  let least = 75;
  const way: Corner = [Math.cos(g.turn), Math.sin(g.turn)];
  halls.forEach(({ walls }, hall) => {
    for (const { a, along, out, length } of walls) {
      if (length < 5) continue;
      const [dx, dy] = [g.x - a[0], g.y - a[1]];
      const before = dx * out[0] + dy * out[1];
      // The aircraft stands in front of this wall, not behind it.
      if (before < 4) continue;
      const toward = -(way[0] * out[0] + way[1] * out[1]);
      const s = dx * along[0] + dy * along[1];
      const t = toward > 0.35 ? s + ((way[0] * along[0] + way[1] * along[1]) * before) / toward : s;
      const on = Math.min(length - 2.2, Math.max(2.2, t));
      const at: Corner = [a[0] + along[0] * on, a[1] + along[1] * on];
      const far = Math.hypot(at[0] - g.x, at[1] - g.y) + Math.abs(on - t) * 2 + (1 - toward) * 14;
      if (far < least) {
        least = far;
        best = { hall, at, out };
      }
    }
  });
  return best;
}
