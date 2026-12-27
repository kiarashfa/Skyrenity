import { pictureLevels } from './bc1.ts';
import { pictureType, readTile, surfaceMap } from './tile-decode.ts';

export interface TileJob {
  id: number;
  url: string;
  packed: boolean;
  cellEast: number;
  cellNorth: number;
}

export interface TileResult {
  id: number;
  heights: Float32Array<ArrayBuffer>;
  surface: Uint8Array<ArrayBuffer>;
  kinds: Uint8Array<ArrayBuffer>;
  levels: Uint8Array<ArrayBuffer>[];
  /** Time spent on unpacking and packing, without the download. */
  workMs: number;
}

export interface TileFailure {
  id: number;
  error: string;
}

const PICTURE = 512;
let canvas: OffscreenCanvasRenderingContext2D | null = null;

async function handle(job: TileJob): Promise<TileResult> {
  const reply = await fetch(job.url);
  if (!reply.ok) throw new Error(`${reply.status} for ${job.url}`);
  const buffer = await reply.arrayBuffer();
  const start = performance.now();
  const { heights, water, kinds, picture } = await readTile(buffer);
  const bitmap = await createImageBitmap(new Blob([picture], { type: pictureType(picture) }));
  canvas ??= new OffscreenCanvas(PICTURE, PICTURE).getContext('2d', { willReadFrequently: true })!;
  canvas.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = canvas.getImageData(0, 0, PICTURE, PICTURE).data;
  return {
    id: job.id,
    heights,
    surface: surfaceMap(heights, water, job.cellEast, job.cellNorth),
    kinds,
    levels: pictureLevels(pixels, PICTURE, job.packed),
    workMs: performance.now() - start,
  };
}

self.onmessage = (e: MessageEvent<TileJob>) => {
  handle(e.data).then(
    (r) =>
      self.postMessage(r, {
        transfer: [
          r.heights.buffer,
          r.surface.buffer,
          r.kinds.buffer,
          ...r.levels.map((l) => l.buffer),
        ],
      }),
    (error: unknown) => self.postMessage({ id: e.data.id, error: String(error) }),
  );
};
