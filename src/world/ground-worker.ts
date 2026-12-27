import { pictureLevels } from './bc1.ts';
import { halvePlain, packChannel } from './bc4.ts';

/** Loads the scanned ground materials and packs them for the graphics chip. */
export interface GroundJob {
  folder: string;
  size: number;
  count: number;
  packed: boolean;
}

export interface GroundLevels {
  /** For each level all materials one after another: color with height, and slopes. */
  color: Uint8Array<ArrayBuffer>[];
  slope: Uint8Array<ArrayBuffer>[];
}

async function pixels(address: string, size: number, count: number) {
  const reply = await fetch(address);
  if (!reply.ok) throw new Error(`${reply.status} for ${address}`);
  const image = await createImageBitmap(await reply.blob(), { colorSpaceConversion: 'none' });
  const pen = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })!;
  const out = Array.from({ length: count }, (_, k) => {
    pen.drawImage(image, 0, -k * size);
    return pen.getImageData(0, 0, size, size).data;
  });
  image.close();
  return out;
}

async function handle({ folder, size, count, packed }: GroundJob): Promise<GroundLevels> {
  const [colors, surfaces] = await Promise.all([
    pixels(`${folder}color.webp`, size, count),
    pixels(`${folder}surface.webp`, size, count),
  ]);
  const out: GroundLevels = { color: [], slope: [] };
  for (let s = size; s >= 4; s >>= 1) {
    const bytes = packed ? s * s : s * s * 4;
    out.color.push(new Uint8Array(bytes * count));
    out.slope.push(new Uint8Array(bytes * count));
  }
  for (let k = 0; k < count; k++) {
    const color = pictureLevels(colors[k]!, size, packed);
    let surface: Uint8ClampedArray = surfaces[k]!;
    for (let level = 0, s = size; s >= 4; level++, s >>= 1) {
      const from = color[level]!;
      const [c, d] = [out.color[level]!, out.slope[level]!];
      const at = k * (packed ? s * s : s * s * 4);
      if (packed) {
        // BC3: the block of the height, then the block of the color.
        packChannel(surface, s, 2, c, at, 16);
        for (let b = 0; b < (s * s) / 16; b++)
          c.set(from.subarray(b * 8, b * 8 + 8), at + b * 16 + 8);
        packChannel(surface, s, 0, d, at, 16);
        packChannel(surface, s, 1, d, at + 8, 16);
      } else {
        c.set(from, at);
        for (let p = 0; p < s * s; p++) c[at + 4 * p + 3] = surface[4 * p + 2]!;
        d.set(surface, at);
      }
      if (s > 4) surface = halvePlain(surface, s);
    }
  }
  return out;
}

self.onmessage = (e: MessageEvent<GroundJob>) => {
  handle(e.data).then(
    (r) => self.postMessage(r, { transfer: [...r.color, ...r.slope].map((l) => l.buffer) }),
    (error: unknown) => self.postMessage({ error: String(error) }),
  );
};
