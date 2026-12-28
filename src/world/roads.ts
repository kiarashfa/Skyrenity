/**
 * Kinds of ways in the order of scripts/pipeline/roads.py, with half the width of their pavement, m.
 * The last one is a way through a parking lot, with the places on both sides.
 */
export const ROAD_HALF = [7.75, 3.5, 7, 6.5, 6, 5.25, 4.5, 2.5, 1.5, 1.6, 8.7, 4];
/** A dash and the gap after it, m. */
export const DASH = 12.2;

/** Roads of one square of the map; on bridges with the heights of deck and ground, m. */
export interface RoadPart {
  count: Uint8Array;
  kind: Uint8Array;
  /** East and north from the southwestern corner, m. */
  points: Float32Array;
  deck: Float32Array | null;
  ground: Float32Array | null;
  /** Heights of the left and of the right edge of the deck: at its ends they follow the ground. */
  edges: [Float32Array, Float32Array] | null;
  /** 1 where the left edge lies in another deck, 2 for the right one: no rail stands there. */
  open?: Uint8Array | null;
}

/** Straight pieces of road for the map that the ground is drawn from. */
export interface RoadMesh {
  /** Both ends, x and z from the middle of the square, in 0.25 m. */
  ends: Int16Array<ArrayBuffer>;
  /** Kind, and the place in the row of dashes at the first end in 0.1 m. */
  look: Uint8Array<ArrayBuffer>;
}

export interface BridgeMesh {
  /** x, height above the sea and z from the middle of the square, m. */
  place: Float32Array<ArrayBuffer>;
  /** Across and along the road, m; kind of road, -1 for the parts below and beside it. */
  look: Float32Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer>;
}

export interface RoadIndex {
  zoom: number;
  bridgeZoom: number;
  tiles: [number, number, string, number][];
  bridges: [number, number, string, number][];
}

export async function readRoads(buffer: ArrayBuffer): Promise<RoadPart> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x31524b53) throw new Error('Not a road file');
  const [n, m] = [head.getUint32(4, true), head.getUint32(8, true)];
  const stream = new Blob([new Uint8Array(buffer, 12)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const count = raw.slice(0, n);
  const read = (nth: number, unit: number, out: Float32Array, step: number, shift: number) => {
    const from = 2 * n + nth * 3 * m;
    let v = 0;
    for (let w = 0, c = 0; w < n; w++) {
      for (let i = 0; i < count[w]!; i++, c++) {
        const f = raw[from + c]! | (raw[from + m + c]! << 8) | (raw[from + 2 * m + c]! << 16);
        const d = f & 1 ? -((f + 1) >> 1) : f >> 1;
        v = i ? v + d : d;
        out[c * step + shift] = v * unit;
      }
    }
    return out;
  };
  const points = new Float32Array(2 * m);
  read(0, 0.25, points, 2, 0);
  read(1, 0.25, points, 2, 1);
  const high = raw.length >= 2 * n + 12 * m;
  const heights = (nth: number) => read(nth, 0.1, new Float32Array(m), 1, 0);
  return {
    count,
    kind: raw.slice(n, 2 * n),
    points,
    deck: high ? heights(2) : null,
    ground: high ? heights(3) : null,
    edges: raw.length >= 2 * n + 18 * m ? [heights(4), heights(5)] : null,
    open: raw.length >= 2 * n + 21 * m ? Uint8Array.from(heights(6), (v) => v * 10 + 0.5) : null,
  };
}

/** Added to the kind of a road that is only painted on the ground, below the low part of a deck. */
export const PAINT = 32;

/** `side` is the edge length of the square, m. */
export function buildRoads(roads: RoadPart, side: number): RoadMesh {
  const pieces = roads.count.reduce((s, c) => s + c - 1, 0);
  const ends = new Int16Array(pieces * 4);
  const look = new Uint8Array(pieces * 4);
  const p = roads.points;
  for (let w = 0, c = 0, k = 0; w < roads.count.length; w++) {
    let along = 0;
    for (let i = 1; i < roads.count[w]!; i++, c++, k++) {
      const [ax, an, bx, bn] = [p[2 * c]!, p[2 * c + 1]!, p[2 * c + 2]!, p[2 * c + 3]!];
      ends[4 * k] = Math.round((ax - side / 2) * 4);
      ends[4 * k + 1] = Math.round((side / 2 - an) * 4);
      ends[4 * k + 2] = Math.round((bx - side / 2) * 4);
      ends[4 * k + 3] = Math.round((side / 2 - bn) * 4);
      look[4 * k] = roads.kind[w]! % PAINT;
      look[4 * k + 1] = Math.round((along % DASH) * 10);
      along += Math.hypot(bx - ax, bn - an);
    }
    c++;
  }
  return { ends, look };
}

/** Decks up to this height above the ground have walls below them, m. */
const LOW_DECK = 3.6;

/** Half the width of a deck with its rails, m. */
export const deckHalf = (kind: number): number => ROAD_HALF[kind]! + (kind === 9 ? 0.6 : 0.9);

/** Decks with their rails and piers. */
export function buildBridges(roads: RoadPart, side: number): BridgeMesh {
  const place: number[] = [];
  const look: number[] = [];
  const index: number[] = [];
  const { points: p, deck, ground, edges, open } = roads;
  if (!deck || !ground) throw new Error('Not a file of bridges');
  const point = (x: number, y: number, z: number, a: number, s: number, kind: number): number => {
    place.push(x, y, z);
    look.push(a, s, kind);
    return place.length / 3 - 1;
  };
  for (let w = 0, from = 0; w < roads.count.length; from += roads.count[w]!, w++) {
    const n = roads.count[w]!;
    const kind = roads.kind[w]!;
    const half = deckHalf(kind);
    const thick = kind === 8 ? 0.4 : 1.3;
    // Ramps end below the streets that they meet, as on the ground.
    const below = kind === 1 ? 0.1 : 0;
    const x = (i: number) => p[2 * (from + i)]! - side / 2;
    const z = (i: number) => side / 2 - p[2 * (from + i) + 1]!;
    let along = 0;
    let nextPier = 14;
    let rings: number[] = [];
    for (let i = 0; i < n; i++) {
      const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
      const long = Math.hypot(x(b) - x(a), z(b) - z(a)) || 1;
      // To the right of the way, seen from above.
      const [rx, rz] = [-(z(b) - z(a)) / long, (x(b) - x(a)) / long];
      const y = deck[from + i]! - below;
      const step = i ? Math.hypot(x(i) - x(i - 1), z(i) - z(i - 1)) : 0;
      const high = y - ground[from + i]!;
      while (step > 0 && along + step >= nextPier) {
        const f = (nextPier - along) / step;
        const y0 = deck[from + i - 1]! + (y - deck[from + i - 1]!) * f - thick;
        const g = ground[from + i - 1]! + (ground[from + i]! - ground[from + i - 1]!) * f - 3;
        // High bridges stand on few piers far apart, the highest hang on towers of their own.
        const over = y0 - g;
        if (over > 5 && over < 50) {
          const [cx, cz] = [x(i - 1) + (x(i) - x(i - 1)) * f, z(i - 1) + (z(i) - z(i - 1)) * f];
          const [across, deep] = [half * 0.55, 0.8 + over * 0.02];
          const feet: number[][] = [
            [-across, -deep],
            [across, -deep],
            [across, deep],
            [-across, deep],
          ];
          const at = feet.map(([u, v]) => {
            const [px, pz] = [cx + rx * u! + rz * v!, cz + rz * u! - rx * v!];
            return [point(px, g, pz, 0, 0, -1), point(px, y0, pz, 0, over, -1)] as const;
          });
          for (let k = 0; k < 4; k++) {
            const [q, r] = [at[k]!, at[(k + 1) % 4]!];
            index.push(q[0], r[0], r[1], q[0], r[1], q[1]);
          }
        }
        nextPier += high > 22 ? 92 : 34;
      }
      along += step;
      // Low ends stand on walls of earth and concrete, not in the air.
      const foot = high < LOW_DECK ? ground[from + i]! - 3.5 : Infinity;
      // The rail runs out where the deck comes down to the road.
      const rail = 0.9 * Math.min(1, Math.max(0, (high - 0.3) / 1.2));
      const [left, right] = edges
        ? [edges[0][from + i]! - below, edges[1][from + i]! - below]
        : [y, y];
      const side = (off: number, h: number) =>
        point(x(i) + rx * off, h, z(i) + rz * off, 0, along, -1);
      // Where two decks run into each other neither has a side.
      const [shutLeft, shutRight] = [1, 2].map((bit) => !(open && open[from + i]! & bit));
      const [lowLeft, lowRight] = [
        shutLeft ? Math.min(left - thick, foot) : left - 0.5,
        shutRight ? Math.min(right - thick, foot) : right - 0.5,
      ];
      const ring = [
        // Road, from left to right.
        point(x(i) - rx * half, left, z(i) - rz * half, -half, along, kind),
        point(x(i), y, z(i), 0, along, kind),
        point(x(i) + rx * half, right, z(i) + rz * half, half, along, kind),
        // Outer sides with the rail, and the lower edges.
        side(-half, left + (shutLeft ? rail : 0)),
        side(-half, lowLeft),
        side(half, right + (shutRight ? rail : 0)),
        side(half, lowRight),
      ];
      if (i) {
        for (const [q, r] of [
          [0, 1],
          [1, 2],
          [3, 4],
          [5, 6],
          [4, 6],
        ] as const) {
          index.push(rings[q]!, rings[r]!, ring[r]!, rings[q]!, ring[r]!, ring[q]!);
        }
      }
      if (high < LOW_DECK && (i === 0 || i === n - 1)) {
        // A wall closes the end.
        const top = [side(-half, left), side(0, y), side(half, right)];
        const low = [side(-half, lowLeft), side(0, y - thick - 3), side(half, lowRight)];
        for (const k of [0, 1]) {
          index.push(top[k]!, top[k + 1]!, low[k + 1]!, top[k]!, low[k + 1]!, low[k]!);
        }
      }
      rings = ring;
    }
  }
  return {
    place: Float32Array.from(place),
    look: Float32Array.from(look),
    index: Uint32Array.from(index),
  };
}
