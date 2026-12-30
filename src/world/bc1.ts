/**
 * Packs pictures into BC1 blocks: 16 pixels in 8 bytes, which graphics chips read directly.
 * The two end colors of a block come from the main direction of its colors.
 */
function block(px: Uint8ClampedArray, stride: number, o: number, out: Uint16Array, at: number) {
  let r = 0;
  let g = 0;
  let b = 0;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const p = o + j * stride + i * 4;
      r += px[p]!;
      g += px[p + 1]!;
      b += px[p + 2]!;
    }
  }
  r /= 16;
  g /= 16;
  b /= 16;
  let rr = 0;
  let rg = 0;
  let rb = 0;
  let gg = 0;
  let gb = 0;
  let bb = 0;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const p = o + j * stride + i * 4;
      const x = px[p]! - r;
      const y = px[p + 1]! - g;
      const z = px[p + 2]! - b;
      rr += x * x;
      rg += x * y;
      rb += x * z;
      gg += y * y;
      gb += y * z;
      bb += z * z;
    }
  }
  if (rr + gg + bb < 1) {
    const q = (v: number, max: number) => Math.round((v / 255) * max);
    out[at] = out[at + 1] = (q(r, 31) << 11) | (q(g, 63) << 5) | q(b, 31);
    out[at + 2] = out[at + 3] = 0;
    return;
  }
  let ax = 0.58;
  let ay = 0.58;
  let az = 0.58;
  for (let n = 0; n < 3; n++) {
    const x = ax * rr + ay * rg + az * rb;
    const y = ax * rg + ay * gg + az * gb;
    const z = ax * rb + ay * gb + az * bb;
    const len = Math.sqrt(x * x + y * y + z * z) || 1;
    ax = x / len;
    ay = y / len;
    az = z / len;
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const p = o + j * stride + i * 4;
      const d = (px[p]! - r) * ax + (px[p + 1]! - g) * ay + (px[p + 2]! - b) * az;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
  }
  // Ends pulled in a little: the two middle colors then fit more pixels.
  const inset = (hi - lo) / 32;
  lo += inset;
  hi -= inset;
  const pack = (d: number): number => {
    const q = (v: number, max: number) => Math.max(0, Math.min(max, Math.round((v / 255) * max)));
    return (q(r + ax * d, 31) << 11) | (q(g + ay * d, 63) << 5) | q(b + az * d, 31);
  };
  let c0 = pack(hi);
  let c1 = pack(lo);
  let bits = 0;
  if (c0 !== c1) {
    const flip = c0 < c1;
    if (flip) [c0, c1] = [c1, c0];
    const scale = 3 / Math.max(1e-6, hi - lo);
    for (let j = 3; j >= 0; j--) {
      for (let i = 3; i >= 0; i--) {
        const p = o + j * stride + i * 4;
        const d = (px[p]! - r) * ax + (px[p + 1]! - g) * ay + (px[p + 2]! - b) * az;
        let k = Math.round((hi - d) * scale);
        k = k < 0 ? 0 : k > 3 ? 3 : k;
        if (flip) k = 3 - k;
        // Order of the codes: first end, second end, near the first, near the second.
        bits = (bits << 2) | (k === 0 ? 0 : k === 3 ? 1 : k + 1);
      }
    }
  }
  out[at] = c0;
  out[at + 1] = c1;
  out[at + 2] = bits & 0xffff;
  out[at + 3] = bits >>> 16;
}

const TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);

function halve(px: Uint8ClampedArray, size: number, high: number): Uint8ClampedArray {
  const [w, h] = [size >> 1, high >> 1];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let j = 0, k = 0; j < h; j++) {
    for (let i = 0; i < w; i++, k += 4) {
      const p = (2 * j * size + 2 * i) * 4;
      for (let c = 0; c < 3; c++) {
        const s =
          TO_LINEAR[px[p + c]!]! +
          TO_LINEAR[px[p + 4 + c]!]! +
          TO_LINEAR[px[p + size * 4 + c]!]! +
          TO_LINEAR[px[p + size * 4 + 4 + c]!]!;
        out[k + c] = 255 * (s / 4) ** (1 / 2.2);
      }
      out[k + 3] = 255;
    }
  }
  return out;
}

/**
 * All levels of a picture down to 4 pixels, either as BC1 blocks or as plain pixels. It is square
 * unless `high` says otherwise.
 */
export function pictureLevels(
  px: Uint8ClampedArray,
  size: number,
  packed: boolean,
  most = Infinity,
  high = size,
): Uint8Array<ArrayBuffer>[] {
  const levels: Uint8Array<ArrayBuffer>[] = [];
  for (let s = size, t = high, p = px; Math.min(s, t) >= 4 && levels.length < most;) {
    if (packed) {
      const n = s >> 2;
      const rows = t >> 2;
      const out = new Uint16Array(n * rows * 4);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < n; i++) block(p, s * 4, (j * s + i) * 16, out, (j * n + i) * 4);
      }
      levels.push(new Uint8Array(out.buffer));
    } else {
      levels.push(new Uint8Array(p));
    }
    if (Math.min(s, t) > 4 && levels.length < most) p = halve(p, s, t);
    s >>= 1;
    t >>= 1;
  }
  return levels;
}
