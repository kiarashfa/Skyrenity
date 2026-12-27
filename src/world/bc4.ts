/**
 * Packs one channel into BC4 blocks: 16 values in 8 bytes, with eight steps between the lowest and the
 * highest. Two of them make a BC5 block, one with colors a BC3 block.
 */
export function packChannel(
  px: Uint8ClampedArray,
  size: number,
  channel: number,
  out: Uint8Array,
  /** First byte and bytes from block to block. */
  at: number,
  step: number,
): void {
  const n = size >> 2;
  for (let by = 0, o = at; by < n; by++) {
    for (let bx = 0; bx < n; bx++, o += step) {
      const first = (by * 4 * size + bx * 4) * 4 + channel;
      let lo = 255;
      let hi = 0;
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 4; i++) {
          const v = px[first + (j * size + i) * 4]!;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      out[o] = hi;
      out[o + 1] = lo;
      // Two groups of eight pixels with three bits each. Code 0 is the high end, 1 the low end.
      const scale = hi > lo ? 7 / (hi - lo) : 0;
      for (let half = 0; half < 2; half++) {
        let bits = 0;
        for (let k = 7; k >= 0; k--) {
          const v = px[first + ((half * 2 + (k >> 2)) * size + (k & 3)) * 4]!;
          const s = Math.round((hi - v) * scale);
          bits = bits * 8 + (scale === 0 || s === 0 ? 0 : s === 7 ? 1 : s + 1);
        }
        const b = o + 2 + half * 3;
        out[b] = bits & 255;
        out[b + 1] = (bits >> 8) & 255;
        out[b + 2] = (bits >> 16) & 255;
      }
    }
  }
}

/** Half the size, each channel as the plain average of four pixels. */
export function halvePlain(px: Uint8ClampedArray, size: number): Uint8ClampedArray {
  const h = size >> 1;
  const out = new Uint8ClampedArray(h * h * 4);
  for (let j = 0, k = 0; j < h; j++) {
    for (let i = 0; i < h; i++) {
      const p = (2 * j * size + 2 * i) * 4;
      for (let c = 0; c < 4; c++, k++) {
        out[k] =
          (px[p + c]! + px[p + 4 + c]! + px[p + size * 4 + c]! + px[p + size * 4 + 4 + c]!) / 4;
      }
    }
  }
  return out;
}
