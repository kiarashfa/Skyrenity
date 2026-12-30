import { pictureLevels } from '../../world/bc1.ts';
import { drawLivery, type Livery, LIVERY_HEIGHT, LIVERY_LEVELS, LIVERY_WIDTH } from './livery.ts';

export interface LiveryJob {
  /** The letters of the site. */
  font: string;
  packed: boolean;
  /** 1 for the full size. */
  scale: number;
  liveries: { layer: number; livery: Livery }[];
}

export interface LiveryPicture {
  layer: number;
  levels: Uint8Array<ArrayBuffer>[];
}

/** Letters of the site; without them those of the computer do. */
async function loadLetters(url: string): Promise<void> {
  try {
    const face = new FontFace('Hanken Grotesk', `url(${url})`, { weight: '100 900' });
    (self as unknown as { fonts: FontFaceSet }).fonts.add(await face.load());
  } catch {
    // The titles then look a little different.
  }
}

self.onmessage = async ({ data }: MessageEvent<LiveryJob>) => {
  await loadLetters(data.font);
  const [w, h] = [LIVERY_WIDTH * data.scale, LIVERY_HEIGHT * data.scale];
  const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  for (const { layer, livery } of data.liveries) {
    drawLivery(c, livery, data.scale);
    const px = c.getImageData(0, 0, w, h).data;
    const levels = pictureLevels(px, w, data.packed, LIVERY_LEVELS, h);
    const done: LiveryPicture = { layer, levels };
    self.postMessage(done, { transfer: levels.map((l) => l.buffer) });
  }
};
