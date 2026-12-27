import { CELLS, HEIGHT_SIDE, KINDS_SIDE } from './tiles.ts';

export interface TileParts {
  heights: Float32Array<ArrayBuffer>;
  water: Uint8Array<ArrayBuffer>;
  /** Shares of green plants, trees, pavement and bare ground, 4 bytes a cell. */
  kinds: Uint8Array<ArrayBuffer>;
  picture: Uint8Array<ArrayBuffer>;
}

/** Undoes the packing of one tile file, except for the picture. */
export async function readTile(buffer: ArrayBuffer): Promise<TileParts> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x31544b53) throw new Error('Not a tile file');
  const packed = head.getUint32(4, true);
  const pictureBytes = head.getUint32(8, true);
  const low = head.getFloat32(12, true);
  const step = head.getFloat32(16, true);
  const stream = new Blob([new Uint8Array(buffer, 20, packed)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());

  const n = HEIGHT_SIDE * HEIGHT_SIDE;
  const q = new Uint16Array(n);
  const heights = new Float32Array(n);
  for (let j = 0, k = 0; j < HEIGHT_SIDE; j++) {
    for (let i = 0; i < HEIGHT_SIDE; i++, k++) {
      const f = raw[k]! | (raw[n + k]! << 8);
      const left = i ? q[k - 1]! : 0;
      const up = j ? q[k - HEIGHT_SIDE]! : 0;
      const corner = i && j ? q[k - HEIGHT_SIDE - 1]! : 0;
      // Differences wrap at 16 bits, which the typed array does by itself.
      q[k] = left + up - corner + (f & 1 ? -((f + 1) >> 1) : f >> 1);
      heights[k] = low + q[k]! * step;
    }
  }
  return {
    heights,
    water: raw.slice(2 * n, 2 * n + CELLS * CELLS),
    kinds: readKinds(raw.subarray(2 * n + CELLS * CELLS)),
    picture: new Uint8Array(buffer, 20 + packed, pictureBytes),
  };
}

function readKinds(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const side = KINDS_SIDE;
  const out = new Uint8Array(side * side * 4);
  // Older packs end before this map: everything then counts as dry grass.
  if (raw.length < 2 * side * side) return out;
  // Eight steps, two values in each byte: plants with pavement, trees with bare ground.
  const step = 255 / 7;
  for (let k = 0; k < side * side; k++) {
    const [a, b] = [raw[k]!, raw[side * side + k]!];
    out[4 * k] = (a >> 4) * step;
    out[4 * k + 1] = (b >> 4) * step;
    out[4 * k + 2] = (a & 15) * step;
    out[4 * k + 3] = (b & 15) * step;
  }
  return out;
}

/** AVIF files name their kind in bytes 4 to 7; everything else here is WebP. */
export function pictureType(picture: Uint8Array): 'image/avif' | 'image/webp' {
  return String.fromCharCode(...picture.subarray(4, 8)) === 'ftyp' ? 'image/avif' : 'image/webp';
}

/** Slopes and water as one picture: east slope, north slope, water, spare. */
export function surfaceMap(
  heights: Float32Array,
  water: Uint8Array,
  cellEast: number,
  cellNorth: number,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(CELLS * CELLS * 4);
  const s = HEIGHT_SIDE;
  for (let j = 0, k = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++, k += 4) {
      const c = (j + 1) * s + i + 1;
      // The slope at the middle of a cell, from its four corners.
      const [a, b, d, e] = [heights[c]!, heights[c + 1]!, heights[c + s]!, heights[c + s + 1]!];
      const east = (b + e - a - d) / (2 * cellEast);
      const north = (a + b - d - e) / (2 * cellNorth);
      const len = 1 / Math.hypot(east, north, 1);
      out[k] = Math.round(127.5 - 127.5 * east * len);
      out[k + 1] = Math.round(127.5 - 127.5 * north * len);
      out[k + 2] = water[k >> 2]!;
      out[k + 3] = 255;
    }
  }
  return out;
}
