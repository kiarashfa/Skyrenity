import type { LandEntry } from './land.ts';
import { tileSpan, tileU, tileV } from '../sim/math/mercator.ts';

export const HEIGHT_SIDE = 131;
/** Cells along the edge of the map of ground kinds. */
export const KINDS_SIDE = 64;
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

/** Where each landmark begins in their common file, and its size. */
export interface LandmarkIndex {
  file: string;
  bytes: number;
  list: {
    name: string;
    lat: number;
    lon: number;
    at: number;
    corners: number;
    triangles: number;
    /** Triangles without the thin parts, which come last. */
    thick: number;
    radius: number;
    low: number;
    high: number;
  }[];
}

export interface PackIndex {
  title: string;
  credits: string[];
  rootZoom: number;
  /** List of the airports in this pack. */
  airports?: string;
  /** List of the buildings. */
  city?: string;
  /** List of the roads and bridges. */
  roads?: string;
  landmarks?: LandmarkIndex;
  /** List of the piers and boats. */
  harbors?: string;
  /** List of the lamps and of the roads with far traffic. */
  lamps?: string;
  /** List of the trees. */
  trees?: string;
  /** The coarse map of the whole region. */
  land?: LandEntry;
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

interface Grid {
  z: number;
  heights: Float32Array;
  water: Uint8Array | null;
}

/** The water of a surface map on its own, or null for a tile that is all land. */
export function waterMask(surface: Uint8Array): Uint8Array | null {
  const out = new Uint8Array(CELLS * CELLS);
  let any = false;
  for (let k = 0; k < out.length; k++) {
    const w = surface[4 * k + 2]!;
    out[k] = w;
    any ||= w > 127;
  }
  return any ? out : null;
}

/** Edges of the triangles that a tile is drawn with: every second height. */
export const GRID = CELLS / 2;

/**
 * Height of the ground as it is drawn: on the triangles between every second sample, which can lie a meter
 * beside the full heights. Everything that stands on the ground has to follow what the eye sees.
 * x and y run from 0 to 1 over the tile, to the east and to the south.
 */
export function drawnHeight(heights: Float32Array, x: number, y: number): number {
  const [fx, fy] = [x * GRID, y * GRID];
  const i = Math.min(GRID - 1, Math.max(0, Math.floor(fx)));
  const j = Math.min(GRID - 1, Math.max(0, Math.floor(fy)));
  const at = (a: number, b: number) => heights[(2 * b + 1) * HEIGHT_SIDE + 2 * a + 1]!;
  const [tx, ty] = [fx - i, fy - j];
  const [right, down] = [at(i + 1, j), at(i, j + 1)];
  if (tx + ty <= 1) {
    const h = at(i, j);
    return h + (right - h) * tx + (down - h) * ty;
  }
  const h = at(i + 1, j + 1);
  return h + (down - h) * (1 - tx) + (right - h) * (1 - ty);
}

/** Heights of loaded tiles, kept for wheels, cameras and anything else that touches the ground. */
export class GroundHeights {
  private readonly grids = new Map<number, Grid>();
  private finest = 0;

  add(t: TileInfo, heights: Float32Array, water: Uint8Array | null = null): void {
    this.grids.set(t.key, { z: t.z, heights, water });
    this.finest = Math.max(this.finest, t.z);
  }

  remove(t: TileInfo): void {
    this.grids.delete(t.key);
  }

  /** Whether the finest loaded tile shows water. */
  water(u: number, v: number): boolean {
    for (let z = this.finest; z >= 0; z--) {
      const span = tileSpan(z);
      const x = Math.floor((u + Math.PI) / span);
      const y = Math.floor((Math.PI - v) / span);
      const g = this.grids.get(tileKey(z, x, y));
      if (!g) continue;
      if (!g.water) return false;
      const i = Math.min(CELLS - 1, Math.floor(((u - tileU(z, x)) / span) * CELLS));
      const j = Math.min(CELLS - 1, Math.floor(((tileV(z, y) - v) / span) * CELLS));
      return g.water[j * CELLS + i]! > 127;
    }
    return false;
  }

  /** Height above sea level from the finest loaded tile, or 0 where nothing is loaded. */
  at(u: number, v: number): number {
    for (let z = this.finest; z >= 0; z--) {
      const span = tileSpan(z);
      const x = Math.floor((u + Math.PI) / span);
      const y = Math.floor((Math.PI - v) / span);
      const g = this.grids.get(tileKey(z, x, y));
      if (!g) continue;
      return drawnHeight(g.heights, (u - tileU(z, x)) / span, (tileV(z, y) - v) / span);
    }
    return 0;
  }
}
