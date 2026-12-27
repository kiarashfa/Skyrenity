/**
 * Kinds of ways in the order of scripts/pipeline/roads.py, with half the width of their pavement, m.
 * The last one is a way through a parking lot, with the places on both sides.
 */
export const ROAD_HALF = [7.75, 3.5, 7, 6.5, 6, 5.25, 4.5, 2.5, 1.5, 1.6, 8.7];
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
  return {
    count,
    kind: raw.slice(n, 2 * n),
    points,
    deck: high ? read(2, 0.1, new Float32Array(m), 1, 0) : null,
    ground: high ? read(3, 0.1, new Float32Array(m), 1, 0) : null,
  };
}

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
      look[4 * k] = roads.kind[w]!;
      look[4 * k + 1] = Math.round((along % DASH) * 10);
      along += Math.hypot(bx - ax, bn - an);
    }
    c++;
  }
  return { ends, look };
}

/** Decks with their rails and piers. */
export function buildBridges(roads: RoadPart, side: number): BridgeMesh {
  const place: number[] = [];
  const look: number[] = [];
  const index: number[] = [];
  const { points: p, deck, ground } = roads;
  if (!deck || !ground) throw new Error('Not a file of bridges');
  const point = (x: number, y: number, z: number, a: number, s: number, kind: number): number => {
    place.push(x, y, z);
    look.push(a, s, kind);
    return place.length / 3 - 1;
  };
  for (let w = 0, from = 0; w < roads.count.length; from += roads.count[w]!, w++) {
    const n = roads.count[w]!;
    const kind = roads.kind[w]!;
    const half = ROAD_HALF[kind]! + (kind === 9 ? 0.6 : 0.9);
    const thick = kind === 8 ? 0.4 : 1.3;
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
      const y = deck[from + i]!;
      const step = i ? Math.hypot(x(i) - x(i - 1), z(i) - z(i - 1)) : 0;
      const high = y - ground[from + i]!;
      while (step > 0 && along + step >= nextPier) {
        const f = (nextPier - along) / step;
        const y0 = deck[from + i - 1]! + (y - deck[from + i - 1]!) * f - thick;
        const g = ground[from + i - 1]! + (ground[from + i]! - ground[from + i - 1]!) * f - 3;
        // High bridges stand on few piers far apart, the highest hang on towers of their own.
        const over = y0 - g;
        if (over > 6.5 && over < 50) {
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
      const ring = [
        // Road, from left to right.
        point(x(i) - rx * half, y, z(i) - rz * half, -half, along, kind),
        point(x(i) + rx * half, y, z(i) + rz * half, half, along, kind),
        // Outer sides with the rail, and the lower edges.
        point(x(i) - rx * half, y + 0.9, z(i) - rz * half, 0, along, -1),
        point(x(i) - rx * half, y - thick, z(i) - rz * half, 0, along, -1),
        point(x(i) + rx * half, y + 0.9, z(i) + rz * half, 0, along, -1),
        point(x(i) + rx * half, y - thick, z(i) + rz * half, 0, along, -1),
      ];
      if (i) {
        for (const [q, r] of [
          [0, 1],
          [2, 3],
          [4, 5],
          [3, 5],
        ] as const) {
          index.push(rings[q]!, rings[r]!, ring[r]!, rings[q]!, ring[r]!, ring[q]!);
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
