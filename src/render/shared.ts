import * as THREE from 'three';
import { DEPTH_SPLIT } from './glsl.ts';

/** Uniforms that many materials read. Each value exists once; passes update it in place. */
export function createShared() {
  const u = <T>(value: T) => ({ value });
  return {
    uDepthK: u(new THREE.Vector3()),
    uDepthRange: u(new THREE.Vector4()),
    uSky: u<THREE.Texture | null>(null),
    uNoise: u<THREE.Texture | null>(null),
    /** Strength, scale height, density at the camera, spare. */
    uHaze: u(new THREE.Vector4(1, 1800, 1, 0)),
    uHazeTint: u(new THREE.Vector3(0.9e-5, 1.4e-5, 2.4e-5)),
    uCloudA: u<THREE.Texture | null>(null),
    uCloudB: u<THREE.Texture | null>(null),
    uCloudMix: u(0),
    uCloudWear: u(0.8),
    /** One over the width, base and top height above sea level, one over the thickness. */
    uCloudBox: u(new THREE.Vector4()),
    /** Camera position in the space of the cloud pattern. */
    uCloudShift: u(new THREE.Vector3()),
    uSunDir: u(new THREE.Vector3(0, 1, 0)),
    uSunColor: u(new THREE.Vector3(1, 1, 1)),
    uAmbientUp: u(new THREE.Vector3()),
    uAmbientDown: u(new THREE.Vector3()),
    uTime: u(0),
    uExposure: u(1),
  };
}
export type Shared = ReturnType<typeof createShared>;

export const pick = <K extends keyof Shared>(s: Shared, ...keys: K[]): Pick<Shared, K> =>
  Object.fromEntries(keys.map((k) => [k, s[k]])) as Pick<Shared, K>;

export const DEPTH_KEYS = ['uDepthK', 'uDepthRange'] as const;
export const HAZE_KEYS = ['uSky', 'uHaze', 'uHazeTint'] as const;
export const SHADOW_KEYS = [
  'uCloudA',
  'uCloudB',
  'uCloudMix',
  'uCloudBox',
  'uCloudShift',
  'uSunDir',
] as const;
export const LIGHT_KEYS = ['uSunColor', 'uAmbientUp', 'uAmbientDown'] as const;

/** Values that turn a depth sample back into a distance, for either depth direction. */
export function updateDepth(s: Shared, near: number, far: number, reversed: boolean): void {
  if (reversed) {
    s.uDepthK.value.set((far * near) / (far - near), 1, near / (far - near));
    s.uDepthRange.value.set(0, DEPTH_SPLIT, 0, 1);
  } else {
    s.uDepthK.value.set((2 * far * near) / (far - near), -2, (far + near) / (far - near) + 1);
    s.uDepthRange.value.set(1 - DEPTH_SPLIT, 1, 0, 0);
  }
}

/** A repeating noise picture with four independent channels, the same on every start. */
export function createNoise(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (let c = 0; c < 4; c++) {
    const sum = new Float32Array(size * size);
    for (let cells = 4 << (c & 1), weight = 1; cells <= size / 2; cells *= 2, weight *= 0.62) {
      const g = Float32Array.from({ length: cells * cells }, random);
      for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
          const [x, y] = [(i * cells) / size, (j * cells) / size];
          const [ix, iy] = [Math.floor(x), Math.floor(y)];
          const s = (t: number) => t * t * (3 - 2 * t);
          const [fx, fy] = [s(x - ix), s(y - iy)];
          const at = (a: number, b: number) => g[(b % cells) * cells + (a % cells)]!;
          sum[j * size + i]! +=
            weight *
            ((at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) +
              (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy);
        }
      }
    }
    let [lo, hi] = [Infinity, -Infinity];
    for (const v of sum) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    sum.forEach((v, i) => (data[i * 4 + c] = ((v - lo) / (hi - lo)) * 255));
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
