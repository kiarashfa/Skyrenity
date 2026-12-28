import { getData } from '../platform/data.ts';

/** Where the coarse map of the region lies, edges in radians on the map (east and north grow). */
export interface LandEntry {
  file: string;
  bytes: number;
  west: number;
  east: number;
  south: number;
  north: number;
  /** Depth, shore and openness of the water, and small aerial pictures, both with the same edges. */
  sea?: string;
  color?: string;
  /** The region as a shaded map, for screens that show where a flight takes place. */
  chart?: string;
}

/** The whole region coarsely, see scripts/pipeline/land.py. Row 0 lies in the north. */
export interface Land {
  entry: LandEntry;
  width: number;
  height: number;
  /** Meters above `LAND_LOW`. */
  heights: Uint16Array<ArrayBuffer>;
  /** Share of the sky that is open, 255 is all of it. */
  sky: Uint8Array<ArrayBuffer>;
  sea?: SeaMap;
  color?: ImageBitmap;
}

/** Four bytes a cell, see scripts/pipeline/sea.py: depth, way to the shore, wind, swell. */
export interface SeaMap {
  width: number;
  height: number;
  data: Uint8Array<ArrayBuffer>;
}

export const LAND_LOW = -100;

export async function readLand(buffer: ArrayBuffer, entry: LandEntry): Promise<Land> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x314c4b53) throw new Error('Not a land file');
  const [width, height] = [head.getUint32(4, true), head.getUint32(8, true)];
  const stream = new Blob([new Uint8Array(buffer, 12)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const n = width * height;
  const heights = new Uint16Array(n);
  const sky = new Uint8Array(n);
  for (let j = 0, k = 0; j < height; j++) {
    let s = 0;
    for (let i = 0; i < width; i++, k++) {
      const f = raw[k]! | (raw[n + k]! << 8);
      const left = i ? heights[k - 1]! : 0;
      const up = j ? heights[k - width]! : 0;
      const corner = i && j ? heights[k - width - 1]! : 0;
      heights[k] = left + up - corner + (f & 1 ? -((f + 1) >> 1) : f >> 1);
      s = (s + raw[2 * n + k]!) & 255;
      // Six bits are stored; the largest value means all of the sky.
      sky[k] = Math.round((s * 255) / 252);
    }
  }
  return { entry, width, height, heights, sky };
}

export async function readSea(buffer: ArrayBuffer): Promise<SeaMap> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x31534b53) throw new Error('Not a sea file');
  const [width, height] = [head.getUint32(4, true), head.getUint32(8, true)];
  const stream = new Blob([new Uint8Array(buffer, 12)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const data = new Uint8Array(width * height * 4);
  for (let p = 0, from = 0; p < 4; p++) {
    for (let j = 0; j < height; j++) {
      let v = 0;
      for (let i = 0; i < width; i++) {
        v = (v + raw[from++]!) & 255;
        data[4 * (j * width + i) + p] = v;
      }
    }
  }
  return { width, height, data };
}

export async function loadLand(
  address: string,
  entry: LandEntry | undefined,
): Promise<Land | null> {
  if (!entry) return null;
  const get = (file: string) => getData(address + file);
  const [land, sea, color] = await Promise.all([
    get(entry.file).then(async (r) => readLand(await r.arrayBuffer(), entry)),
    entry.sea ? get(entry.sea).then(async (r) => readSea(await r.arrayBuffer())) : undefined,
    entry.color ? get(entry.color).then(async (r) => createImageBitmap(await r.blob())) : undefined,
  ]);
  return { ...land, ...(sea && { sea }), ...(color && { color }) };
}
