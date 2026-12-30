import { tileSpan, tileU, tileV } from '../sim/math/mercator.ts';
import { drawnHeight } from './tiles.ts';

/** Kinds in the order of scripts/pipeline/trees.py. */
export const TREE_KINDS = 8;
/** Fields along the edge of a square, and cells along the edge of a field. */
export const FIELDS = 16;
const PLACES = 64;
const GROWTH = 1.0353;
/** Pixels of the picture that the colors come from. */
const COLORS = 256;

export interface TreeIndex {
  zoom: number;
  tiles: [number, number, string, number][];
}

/** Trees of one square, field after field; within a field the largest come first. */
export interface TreeList {
  /** Trees in each field. */
  count: Uint16Array<ArrayBuffer>;
  /** Place as 1/1024 of the side: from the west, from the north. */
  east: Uint16Array<ArrayBuffer>;
  south: Uint16Array<ArrayBuffer>;
  height: Float32Array<ArrayBuffer>;
  radius: Float32Array<ArrayBuffer>;
  kind: Uint8Array<ArrayBuffer>;
}

/** Ground tile that lies under a square of trees, or under a part of it. */
export interface Below {
  z: number;
  x: number;
  y: number;
  url: string;
}

export async function readTrees(buffer: ArrayBuffer): Promise<TreeList> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x31464b53) {
    throw new Error('Not a tree file');
  }
  const n = head.getUint32(4, true);
  const stream = new Blob([new Uint8Array(buffer, 8)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const fields = FIELDS * FIELDS;
  if (raw.length !== 2 * fields + 4 * n) throw new Error('A tree file is damaged');
  const out: TreeList = {
    count: new Uint16Array(fields),
    east: new Uint16Array(n),
    south: new Uint16Array(n),
    height: new Float32Array(n),
    radius: new Float32Array(n),
    kind: new Uint8Array(n),
  };
  const at = 2 * fields;
  let from = 0;
  for (let f = 0; f < fields; f++) {
    const c = (out.count[f] = raw[f]! | (raw[fields + f]! << 8));
    const order = Uint32Array.from({ length: c }, (_, i) => from + i);
    const place = new Uint16Array(c);
    for (let i = 0, p = 0; i < c; i++) {
      p += raw[at + from + i]! | (raw[at + n + from + i]! << 8);
      place[i] = p;
    }
    // Large trees first: from afar the others are left out.
    const size = (i: number) => raw[at + 2 * n + i]! + 4 * (raw[at + 3 * n + i]! >> 3);
    order.sort((a, b) => size(b) - size(a));
    for (let i = 0; i < c; i++) {
      const own = order[i]!;
      const p = place[own - from]!;
      const look = raw[at + 3 * n + own]!;
      out.east[from + i] = (f % FIELDS) * PLACES + (p % PLACES);
      out.south[from + i] = Math.floor(f / FIELDS) * PLACES + Math.floor(p / PLACES);
      out.height[from + i] = 3 * GROWTH ** raw[at + 2 * n + own]!;
      out.radius[from + i] = 1 + 0.25 * (look >> 3);
      out.kind[from + i] = look & 7;
    }
    from += c;
  }
  return out;
}

export interface GroundTile {
  z: number;
  x: number;
  y: number;
  heights: Float32Array;
  /** Aerial picture with 256 pixels along each edge, 4 bytes each. */
  pixels: Uint8ClampedArray;
}

/** Whether a place lies inside of an outline of pairs. */
function within(ring: readonly number[], x: number, y: number): boolean {
  let odd = false;
  for (let k = 0, j = ring.length - 2; k < ring.length; j = k, k += 2) {
    const [ax, ay, bx, by] = [ring[k]!, ring[k + 1]!, ring[j]!, ring[j + 1]!];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) odd = !odd;
  }
  return odd;
}

export interface Planted {
  data: Uint32Array<ArrayBuffer>;
  /** Trees in each field, lowest foot and highest top, m. */
  count: Uint16Array<ArrayBuffer>;
  low: Float32Array<ArrayBuffer>;
  high: Float32Array<ArrayBuffer>;
}

/** Numbers that a tree takes in the texture. */
export const TREE_VALUES = 4;

/**
 * Trees as the graphics chip reads them, four whole numbers each: place (east and south in 1/32 768
 * of the side), foot in 0.1 m from 100 m below the sea with height in 0.4 m and kind, color with
 * radius in 0.05 m, chance.
 */
export function plantTrees(
  list: TreeList,
  square: { z: number; x: number; y: number },
  ground: GroundTile[],
  /** Outlines on which nothing grows: longitude and place to the north on the map, rad. */
  bare: readonly (readonly number[])[] = [],
): Planted {
  const n = list.kind.length;
  const data = new Uint32Array(n * TREE_VALUES);
  const span = tileSpan(square.z);
  const [west, north] = [tileU(square.z, square.x), tileV(square.z, square.y)];
  const low = new Float32Array(FIELDS * FIELDS).fill(1e9);
  const high = new Float32Array(FIELDS * FIELDS).fill(-1e9);
  for (let k = 0; k < n; k++) {
    // The file knows the place to about 2 m: chance fills in the rest.
    const h = hash(square.x * 7919 + square.y, k);
    const e = (list.east[k]! + (h & 1023) / 1024) / (FIELDS * PLACES);
    const s = (list.south[k]! + ((h >> 10) & 1023) / 1024) / (FIELDS * PLACES);
    const [u, v] = [west + e * span, north - s * span];
    let foot = 0;
    let color = 0x505848;
    for (const g of ground) {
      const own = tileSpan(g.z);
      const fx = (u - tileU(g.z, g.x)) / own;
      const fy = (tileV(g.z, g.y) - v) / own;
      if (fx < 0 || fy < 0 || fx >= 1 || fy >= 1) continue;
      foot = drawnHeight(g.heights, fx, fy);
      const p = (Math.floor(fy * COLORS) * COLORS + Math.floor(fx * COLORS)) * 4;
      color = g.pixels[p]! | (g.pixels[p + 1]! << 8) | (g.pixels[p + 2]! << 16);
      break;
    }
    const gone = bare.some((ring) => within(ring, u, v));
    const height = gone ? 0 : Math.min(255, Math.round(list.height[k]! * 2.5));
    const f = Math.floor(list.south[k]! / PLACES) * FIELDS + Math.floor(list.east[k]! / PLACES);
    low[f] = Math.min(low[f]!, foot);
    high[f] = Math.max(high[f]!, foot + list.height[k]!);
    data[4 * k] = Math.floor(e * 32768) | (Math.floor(s * 32768) << 16);
    data[4 * k + 1] =
      Math.min(65535, Math.max(0, Math.round((foot + 100) * 10))) |
      (height << 16) |
      (list.kind[k]! << 24);
    data[4 * k + 2] = color | ((gone ? 0 : Math.min(255, Math.round(list.radius[k]! * 20))) << 24);
    data[4 * k + 3] = hash(h, k);
  }
  return { data, count: list.count, low, high };
}

function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2545f491);
  return (h ^ (h >>> 13)) >>> 0;
}
