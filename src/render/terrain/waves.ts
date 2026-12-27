import * as THREE from 'three';
import { forgetPixels } from '../forget.ts';

/** Edge length of the two wave pictures on the water, m. */
export const BIG_WAVES = 460;
export const SMALL_WAVES = 41;

/** Inverse Fourier transform of rows, in place. The length is a power of two. */
function transform(re: Float32Array, im: Float32Array, n: number, step: number, from: number) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const [a, b] = [from + i * step, from + j * step];
      [re[a], re[b]] = [re[b]!, re[a]!];
      [im[a], im[b]] = [im[b]!, im[a]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const w = (2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const [c, s] = [Math.cos(w * k), Math.sin(w * k)];
      for (let i = k; i < n; i += len) {
        const [a, b] = [from + i * step, from + (i + len / 2) * step];
        const x = re[b]! * c - im[b]! * s;
        const y = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - x;
        im[b] = im[a]! - y;
        re[a] = re[a]! + x;
        im[a] = im[a]! + y;
      }
    }
  }
}

export interface WaveShape {
  /** Edge length of the picture, longest and shortest wave, m. */
  tile: number;
  longest: number;
  shortest: number;
  /** How strictly the waves run one way: 2 is a wide fan, 8 are long parallel crests. */
  spread: number;
  seed: number;
}

/**
 * A field of waves that repeats without a seam, made from many waves with random places. They run
 * toward +x. For each point: slope along x and y, height, and the square of the slope. All slopes
 * together have a mean square of 1, and heights spread by 1.
 */
export function waveField(size: number, shape: WaveShape): Float32Array<ArrayBuffer> {
  let seed = shape.seed;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed + 0.5) / 4294967296;
  };
  const n = size * size;
  const make = () => [new Float32Array(n), new Float32Array(n)] as const;
  // Two real fields travel together, as the two halves of a complex one.
  const [slope, rest] = [make(), make()];
  const unit = (2 * Math.PI) / shape.tile;
  const [low, high] = [(2 * Math.PI) / shape.longest, (2 * Math.PI) / shape.shortest];
  const half = size / 2;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const [a, b] = [i < half ? i : i - size, j < half ? j : j - size];
      const k = Math.hypot(a, b) * unit;
      const r = Math.sqrt(-2 * Math.log(random()));
      const phase = random() * 2 * Math.PI;
      if (k < low * 0.6 || k > high || a <= 0) continue;
      const way = (a * unit) / k;
      const power = Math.exp(-((low / k) ** 2)) / k ** 4;
      const h = Math.sqrt(power) * way ** (shape.spread / 2) * r;
      const [x, y] = [h * Math.cos(phase), h * Math.sin(phase)];
      const at = j * size + i;
      const back = ((size - j) % size) * size + ((size - i) % size);
      const [kx, ky] = [a * unit, b * unit];
      // Slopes are i k h. With the wave and its mirror image, every field stays real.
      const put = (f: readonly [Float32Array, Float32Array], u: number[], v: number[]) => {
        f[0][at]! += u[0]! - v[1]!;
        f[1][at]! += u[1]! + v[0]!;
        f[0][back]! += u[0]! + v[1]!;
        f[1][back]! += -u[1]! + v[0]!;
      };
      put(slope, [-kx * y, kx * x], [-ky * y, ky * x]);
      put(rest, [x, y], [0, 0]);
    }
  }
  for (const [re, im] of [slope, rest]) {
    for (let j = 0; j < size; j++) transform(re, im, size, 1, j * size);
    for (let i = 0; i < size; i++) transform(re, im, size, size, i);
  }
  let square = 0;
  let rise = 0;
  for (let p = 0; p < n; p++) {
    square += slope[0][p]! ** 2 + slope[1][p]! ** 2;
    rise += rest[0][p]! ** 2;
  }
  const [s, h] = [1 / Math.sqrt(square / n), 1 / Math.sqrt(rise / n)];
  const out = new Float32Array(n * 4);
  for (let p = 0; p < n; p++) {
    const [x, y] = [slope[0][p]! * s, slope[1][p]! * s];
    out.set([x, y, rest[0][p]! * h, x * x + y * y], p * 4);
  }
  return out;
}

/**
 * The same as a texture. In its coarser levels the mean of the squares stays larger than the square of
 * the mean: the difference is the roughness of all waves that have become too small to see.
 */
export function waveTexture(size: number, shape: WaveShape): THREE.DataTexture {
  const half = Uint16Array.from(waveField(size, shape), (v) => THREE.DataUtils.toHalfFloat(v));
  const t = new THREE.DataTexture(half, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  // What a coarser level loses comes back as roughness, so two samples are enough.
  t.anisotropy = 2;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return forgetPixels(t);
}
