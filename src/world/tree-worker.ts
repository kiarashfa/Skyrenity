import { getData } from '../platform/data.ts';
import { pictureLevels } from './bc1.ts';
import { halvePlain, packChannel } from './bc4.ts';
import { pictureType, readTile } from './tile-decode.ts';
import { type Below, type GroundTile, type Planted, plantTrees, readTrees } from './trees.ts';

export interface TreeJob {
  id: number;
  url: string;
  z: number;
  x: number;
  y: number;
  below: Below[];
  /** Outlines on which nothing grows. */
  bare?: number[][];
}

/** The pictures of all kinds of trees, one square below the other. */
export interface TreePictureJob {
  pictures: Blob;
  size: number;
  count: number;
  levels: number;
  packed: boolean;
}

export type TreeAnswer =
  | { id: number; planted: Planted }
  | { levels: Uint8Array<ArrayBuffer>[] }
  | { id: number; error: string };

const COLORS = 256;
let pen: OffscreenCanvasRenderingContext2D | null = null;

async function load(url: string): Promise<ArrayBuffer> {
  return (await getData(url)).arrayBuffer();
}

/** Heights and colors of the ground, from the same files that the ground is drawn from. */
async function readGround({ z, x, y, url }: Below): Promise<GroundTile> {
  const { heights, picture } = await readTile(await load(url));
  const image = await createImageBitmap(new Blob([picture], { type: pictureType(picture) }));
  pen ??= new OffscreenCanvas(COLORS, COLORS).getContext('2d', { willReadFrequently: true })!;
  pen.drawImage(image, 0, 0, COLORS, COLORS);
  image.close();
  return { z, x, y, heights, pixels: pen.getImageData(0, 0, COLORS, COLORS).data };
}

async function plant(job: TreeJob): Promise<void> {
  const [list, ...ground] = await Promise.all([
    load(job.url).then(readTrees),
    ...job.below.map(readGround),
  ]);
  const planted = plantTrees(list, job, ground, job.bare);
  self.postMessage({ id: job.id, planted } satisfies TreeAnswer, {
    transfer: [planted.data, planted.count, planted.low, planted.high].map((a) => a.buffer),
  });
}

/** Packs the pictures for the graphics chip: color blocks for directions, the last channel apart. */
async function pictures(job: TreePictureJob): Promise<void> {
  const { size, count, packed } = job;
  const image = await createImageBitmap(job.pictures, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const plain = new OffscreenCanvas(size, size).getContext('webgl2')!;
  const out: Uint8Array<ArrayBuffer>[] = [];
  for (let k = 0; k < job.levels; k++) {
    out.push(new Uint8Array((size >> k) ** 2 * count * (packed ? 1 : 4)));
  }
  // A canvas for drawing loses the values where nothing covers: a texture read back keeps them.
  const texture = plain.createTexture();
  plain.bindTexture(plain.TEXTURE_2D, texture);
  plain.texImage2D(plain.TEXTURE_2D, 0, plain.RGBA8, plain.RGBA, plain.UNSIGNED_BYTE, image);
  image.close();
  const frame = plain.createFramebuffer();
  plain.bindFramebuffer(plain.FRAMEBUFFER, frame);
  plain.framebufferTexture2D(
    plain.FRAMEBUFFER,
    plain.COLOR_ATTACHMENT0,
    plain.TEXTURE_2D,
    texture,
    0,
  );
  for (let n = 0; n < count; n++) {
    let px = new Uint8ClampedArray(size * size * 4);
    const bytes = new Uint8Array(px.buffer);
    plain.readPixels(0, n * size, size, size, plain.RGBA, plain.UNSIGNED_BYTE, bytes);
    for (let level = 0, s = size; level < job.levels; level++, s >>= 1) {
      const to = out[level]!;
      if (packed) {
        const color = pictureLevels(px, s, true, 1)[0]!;
        const at = n * s * s;
        packChannel(px, s, 3, to, at, 16);
        for (let b = 0; b < (s * s) / 16; b++) {
          to.set(color.subarray(b * 8, b * 8 + 8), at + b * 16 + 8);
        }
      } else to.set(px, n * s * s * 4);
      px = halvePlain(px, s) as typeof px;
    }
  }
  plain.getExtension('WEBGL_lose_context')?.loseContext();
  self.postMessage({ levels: out } satisfies TreeAnswer, { transfer: out.map((l) => l.buffer) });
}

self.onmessage = (e: MessageEvent<TreeJob | TreePictureJob>) => {
  const job = e.data;
  const id = 'id' in job ? job.id : -1;
  ('id' in job ? plant(job) : pictures(job)).catch((error: unknown) =>
    self.postMessage({ id, error: String(error) } satisfies TreeAnswer),
  );
};
