import { EARTH_A } from '../sim/math/geo.ts';
import { vToLat } from '../sim/math/mercator.ts';
import { type Land, LAND_LOW } from './land.ts';

/** Cells of the land map that make one cell of the fog map. */
const JOIN = 8;
/** What the fog loses in height on its way, m for each km: over water and over warm land. */
const OVER_WATER = 3.2;
const OVER_LAND = 9;

/** How far fog from the ocean gets. Two numbers for each cell, row 0 in the north. */
export interface FogReach {
  width: number;
  height: number;
  /** Height that the fog must have over the ocean to arrive here, and what it has lost by then, m. */
  data: Float32Array;
}

/**
 * Fog lies on the cold ocean and flows inland through the gaps in the hills. From the open sea this finds
 * for each place the easiest way: the one that needs the least height, counting the ground that has to be
 * crossed and the height that the fog loses on its way.
 */
export function fogReach(land: Land): FogReach | null {
  const { sea, entry } = land;
  if (!sea) return null;
  const [width, height] = [Math.floor(land.width / JOIN), Math.floor(land.height / JOIN)];
  const n = width * height;
  const ground = new Float32Array(n);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let sum = 0;
      for (let b = 0; b < JOIN; b += 2) {
        for (let a = 0; a < JOIN; a += 2) {
          sum += land.heights[(j * JOIN + b) * land.width + i * JOIN + a]!;
        }
      }
      ground[j * width + i] = Math.max(0, sum / (JOIN / 2) ** 2 + LAND_LOW);
    }
  }
  const lat = vToLat((entry.north + entry.south) / 2);
  const cellKm = (((entry.east - entry.west) * EARTH_A) / width / 1000) * Math.cos(lat);
  const need = new Float32Array(n).fill(Infinity);
  const lost = new Float32Array(n).fill(Infinity);
  const heap = new Heap();
  for (let k = 0; k < n; k++) {
    const x = Math.floor((((k % width) + 0.5) / width) * sea.width);
    const y = Math.floor(((Math.floor(k / width) + 0.5) / height) * sea.height);
    if (sea.data[4 * (y * sea.width + x) + 3]! < 150 || ground[k]! > 5) continue;
    need[k] = lost[k] = 0;
    heap.push(0, k);
  }
  if (!heap.size) return null;
  while (heap.size) {
    const [at, k] = heap.pop();
    if (at > need[k]!) continue;
    const [i, j] = [k % width, Math.floor(k / width)];
    for (let d = 0; d < 9; d++) {
      const [a, b] = [i + (d % 3) - 1, j + Math.floor(d / 3) - 1];
      if (d === 4 || a < 0 || b < 0 || a >= width || b >= height) continue;
      const to = b * width + a;
      const way = cellKm * (d % 2 ? 1 : Math.SQRT2);
      const loss = lost[k]! + way * (ground[to]! > 3 ? OVER_LAND : OVER_WATER);
      const asks = Math.max(need[k]!, ground[to]! + loss);
      if (asks < need[to]! - 1e-3) {
        need[to] = asks;
        lost[to] = loss;
        // As it is stored: with more digits it would never be found again.
        heap.push(need[to]!, to);
      }
    }
  }
  const data = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) {
    data[2 * k] = Math.min(need[k]!, 4000);
    data[2 * k + 1] = Math.min(lost[k]!, 4000);
  }
  return { width, height, data };
}

/**
 * Share of its full height that the fog has at an hour of the local day: full at night, burning off
 * through the morning, back with the evening wind.
 */
export function fogOfHour(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const smooth = (a: number, b: number) => {
    const t = Math.max(0, Math.min(1, (h - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return 1 - 0.72 * smooth(8, 13) * (1 - smooth(16, 20));
}

/** The smallest first. */
class Heap {
  private readonly keys: number[] = [];
  private readonly items: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, item: number): void {
    const { keys, items } = this;
    let k = keys.length;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (keys[up]! <= key) break;
      keys[k] = keys[up]!;
      items[k] = items[up]!;
      k = up;
    }
    keys[k] = key;
    items[k] = item;
  }

  pop(): [number, number] {
    const { keys, items } = this;
    const out: [number, number] = [keys[0]!, items[0]!];
    const [key, item] = [keys.pop()!, items.pop()!];
    const n = keys.length;
    if (n) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
        if (keys[c]! >= key) break;
        keys[k] = keys[c]!;
        items[k] = items[c]!;
        k = c;
      }
      keys[k] = key;
      items[k] = item;
    }
    return out;
  }
}
