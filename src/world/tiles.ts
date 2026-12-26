import { tileSpan, tileU, tileV } from '../sim/math/mercator.ts';

export const HEIGHT_SIDE = 131;
export const CELLS = 128;

export interface TileInfo {
  z: number;
  x: number;
  y: number;
  hash: string;
  bytes: number;
  low: number;
  high: number;
  key: number;
  children: TileInfo[] | null;
  parent: TileInfo | null;
}

export interface PackIndex {
  title: string;
  credits: string[];
  rootZoom: number;
  tiles: [number, number, number, string, number, number, number][];
}

export const tileKey = (z: number, x: number, y: number): number => z * 2 ** 44 + x * 2 ** 22 + y;

/** The tiles of a pack, linked as a tree. */
export class TileTree {
  readonly all = new Map<number, TileInfo>();
  readonly roots: TileInfo[] = [];

  constructor(index: PackIndex) {
    for (const [z, x, y, hash, bytes, low, high] of index.tiles) {
      const key = tileKey(z, x, y);
      this.all.set(key, { z, x, y, hash, bytes, low, high, key, children: null, parent: null });
    }
    for (const t of this.all.values()) {
      if (t.z === index.rootZoom) this.roots.push(t);
      const c = [0, 1, 2, 3].map((k) =>
        this.all.get(tileKey(t.z + 1, 2 * t.x + (k & 1), 2 * t.y + (k >> 1))),
      );
      if (c.every((n) => n !== undefined)) {
        t.children = c as TileInfo[];
        for (const n of t.children) n.parent = t;
      }
    }
  }
}

/** Heights of loaded tiles, kept for wheels, cameras and anything else that touches the ground. */
export class GroundHeights {
  private readonly grids = new Map<number, { z: number; heights: Float32Array }>();
  private finest = 0;

  add(t: TileInfo, heights: Float32Array): void {
    this.grids.set(t.key, { z: t.z, heights });
    this.finest = Math.max(this.finest, t.z);
  }

  remove(t: TileInfo): void {
    this.grids.delete(t.key);
  }

  /** Height above sea level from the finest loaded tile, or 0 where nothing is loaded. */
  at(u: number, v: number): number {
    for (let z = this.finest; z >= 0; z--) {
      const span = tileSpan(z);
      const x = Math.floor((u + Math.PI) / span);
      const y = Math.floor((Math.PI - v) / span);
      const g = this.grids.get(tileKey(z, x, y));
      if (!g) continue;
      const fx = ((u - tileU(z, x)) / span) * CELLS;
      const fy = ((tileV(z, y) - v) / span) * CELLS;
      const i = Math.min(CELLS - 1, Math.floor(fx));
      const j = Math.min(CELLS - 1, Math.floor(fy));
      const at = (a: number, b: number) => g.heights[(b + 1) * HEIGHT_SIDE + a + 1]!;
      const [tx, ty] = [fx - i, fy - j];
      return (
        (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - ty) +
        (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * ty
      );
    }
    return 0;
  }
}
