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
    /** Mist: strength at sea level and height; density of mist and of plain air at the camera. */
    uHaze: u(new THREE.Vector4(1e-5, 1400, 1, 1)),
    /** What plain air at sea level takes from each color in one meter. */
    uHazeTint: u(new THREE.Vector3()),
    uLowAir: u(new THREE.Vector4()),
    uCloudA: u<THREE.Texture | null>(null),
    uCloudB: u<THREE.Texture | null>(null),
    uCloudMix: u(0),
    uCloudWear: u(0.8),
    /** Fine structure of the clouds, a block that repeats. */
    uCloudFine: u<THREE.Texture | null>(null),
    /** Wind near the ground: where it goes (east, south), m/s, and the same with a wind of 7.5 m/s as one. */
    uAir: u(new THREE.Vector4(0.89, 0.46, 7.5, 1)),
    /** Camera on the pattern of the gusts that the wind carries along, m; it begins again after 25 km. */
    uAirWay: u(new THREE.Vector2()),
    /** Middle and high clouds: share of the sky and height of each. */
    uCloudSheets: u(new THREE.Vector4(0, 4600, 0, 9000)),
    /** Light of a closed sky from below, and how much of it takes the place of the blue one. */
    uGray: u(new THREE.Vector4()),
    /** One over the width, base and top height above sea level, one over the thickness. */
    uCloudBox: u(new THREE.Vector4()),
    /** Camera position in the space of the cloud pattern. */
    uCloudShift: u(new THREE.Vector3()),
    /** Where the strongest light comes from: the sun, at night the moon. */
    uSunDir: u(new THREE.Vector3(0, 1, 0)),
    /** That light at the ground, at the height of the aircraft and at the clouds. */
    uSunColor: u(new THREE.Vector3(1, 1, 1)),
    uSunHere: u(new THREE.Vector3(1, 1, 1)),
    uSunCloud: u(new THREE.Vector3(1, 1, 1)),
    uSunHigh: u(new THREE.Vector3(1, 1, 1)),
    uTrueSun: u(new THREE.Vector3(0, 1, 0)),
    uMoonDir: u(new THREE.Vector3(0, -1, 0)),
    uAmbientUp: u(new THREE.Vector3()),
    uAmbientDown: u(new THREE.Vector3()),
    /** Lightning: place from the camera, and its light. */
    uFlash: u(new THREE.Vector4()),
    uTime: u(0),
    /** How wet and how white the ground is, how hard it rains and snows; 0 to 1 each. */
    uWeather: u(new THREE.Vector4()),
    uExposure: u(1),
    /** How far the eye has opened before anything is drawn. All light of the world contains it. */
    uEye: u(1),
    /** How bright a view should look on average after the exposure. */
    uKey: u(0.2),
    /** How brightly the lamps of an airport light the ground around the camera, 0 to 1. */
    uApron: u(0),
    /** From 0 by day to 1 when only moon and stars are left. */
    uNight: u(0),
    /** Light of lamps from above, and where its two maps lie; see lamps/shaders.ts. */
    uLampMap: u<THREE.Texture | null>(null),
    uLampAt: u(new THREE.Vector4()),
    uLampSize: u(new THREE.Vector2(1, 1)),
    uLampLayer: u(new THREE.Vector2()),
    /** Light of an avenue for the eye of the hour, nothing by day. */
    uLampPower: u(0),
    /** Share of homes and of offices with lit windows, and how bright those are. */
    uWindows: u(new THREE.Vector3()),
    /** Lamps of all towns from above, and where the camera is in it (east, south, one over its length, light). */
    uTown: u<THREE.Texture | null>(null),
    uTownAt: u(new THREE.Vector4(0, 0, 1, 0)),
    /** How points of light look, see lamps/spark.ts: pixels for one radian, light, how many are drawn, mist. */
    uSpark: u(new THREE.Vector4(1000, 1, 1, 0)),
    /** Landing light: place from the camera with its strength, and direction. */
    uBeamAt: u(new THREE.Vector4()),
    uBeamWay: u(new THREE.Vector3(0, 0, -1)),
  };
}
export type Shared = ReturnType<typeof createShared>;

export const pick = <K extends keyof Shared>(s: Shared, ...keys: K[]): Pick<Shared, K> =>
  Object.fromEntries(keys.map((k) => [k, s[k]])) as Pick<Shared, K>;

export const DEPTH_KEYS = ['uDepthK', 'uDepthRange'] as const;
export const HAZE_KEYS = ['uSky', 'uGray', 'uHaze', 'uHazeTint', 'uLowAir'] as const;
export const SHADOW_KEYS = [
  'uCloudA',
  'uCloudB',
  'uCloudMix',
  'uCloudBox',
  'uCloudShift',
  'uSunDir',
] as const;
export const AIR_KEYS = ['uNoise', 'uTime', 'uAir', 'uAirWay'] as const;
export const LAMP_KEYS = [
  ...(['uLampMap', 'uLampAt', 'uLampSize', 'uLampLayer', 'uLampPower'] as const),
  ...(['uWindows', 'uBeamAt', 'uBeamWay', 'uTown', 'uTownAt'] as const),
] as const;
export const LIGHT_KEYS = ['uSunColor', 'uAmbientUp', 'uAmbientDown', 'uWeather'] as const;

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
