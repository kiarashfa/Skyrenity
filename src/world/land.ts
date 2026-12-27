/** Where the coarse map of the region lies, edges in radians on the map (east and north grow). */
export interface LandEntry {
  file: string;
  bytes: number;
  west: number;
  east: number;
  south: number;
  north: number;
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

export async function loadLand(
  address: string,
  entry: LandEntry | undefined,
): Promise<Land | null> {
  if (!entry) return null;
  const reply = await fetch(address + entry.file);
  if (!reply.ok) throw new Error('The map of the region could not be loaded.');
  return readLand(await reply.arrayBuffer(), entry);
}
