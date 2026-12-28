import * as THREE from 'three';
import { Fullscreen } from '../fullscreen.ts';
import type { Shared } from '../shared.ts';

/** Cells of the map in each direction; it repeats with the clouds. */
const SIZE = 128;

/** How thick the low clouds stand over each place: where they are thick, it rains out of them. */
const COLLECT = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform highp sampler3D uCloudA;
uniform highp sampler3D uCloudB;
vec2 thick(highp sampler3D c) {
  float sum = 0.0;
  for (int j = 0; j < 9; j++) {
    vec2 o = vec2(float(j % 3 - 1), float(j / 3 - 1)) * 0.0085;
    float w = j == 4 ? 0.2 : 0.1;
    for (int k = 0; k < 10; k++) sum += w * textureLod(c, vec3(vUv + o, 0.03 + float(k) * 0.055), 0.0).r;
  }
  return vec2(smoothstep(0.14, 0.45, sum * 0.1), min(1.0, sum * 0.16));
}
// Rain in both states of the sky, then thickness in both.
void main() { color = vec4(thick(uCloudA), thick(uCloudB)).xzyw; }`;

/** Where it rains out of single clouds, for the picture and, a moment later, for everything else. */
export class Showers {
  readonly map: THREE.Texture;
  /** Rain is blown aside on its way down, where the wind above is not the wind below: m for each m. */
  readonly lean = { value: new THREE.Vector2(0.16, 0.07) };
  private readonly target = new THREE.WebGLRenderTarget(SIZE, SIZE, {
    depthBuffer: false,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  private readonly pass: Fullscreen;
  private seen: Uint8Array | null = null;
  private asked = 0;
  /** Thickness of the clouds in both states: the mean of the sky, and one over what thick ones have more. */
  private readonly usual = [
    { mean: 0, more: 0 },
    { mean: 0, more: 0 },
  ];

  constructor(private readonly shared: Shared) {
    this.map = this.target.texture;
    this.pass = new Fullscreen(COLLECT, { uCloudA: shared.uCloudA, uCloudB: shared.uCloudB });
  }

  /** Call when one of the two states of the clouds is new. */
  draw(renderer: THREE.WebGLRenderer): void {
    this.pass.draw(renderer, this.target);
    const [data, ask] = [new Uint8Array(SIZE * SIZE * 4), ++this.asked];
    void renderer
      .readRenderTargetPixelsAsync(this.target, 0, 0, SIZE, SIZE, data)
      .then(() => {
        if (ask !== this.asked) return;
        this.seen = data;
        this.usual.forEach((u, k) => Object.assign(u, usualOf(data, 2 + k)));
      })
      .catch(() => {});
  }

  get ready(): boolean {
    return this.seen !== null;
  }

  /** How hard it rains out of the clouds above the camera, 0 to 1. */
  here(): number {
    const { x, y, z } = this.shared.uCloudShift.value;
    return this.rain(x, y, z);
  }

  /** The same at any place in the space of the cloud pattern, m. */
  rain(x: number, height: number, z: number): number {
    const { lean, shared } = this;
    const down = Math.max(0, shared.uCloudBox.value.y - height);
    const mix = shared.uCloudMix.value;
    const [a, b] = [x + lean.value.x * down, z + lean.value.y * down];
    return this.read(a, b, 0) * (1 - mix) + this.read(a, b, 1) * mix;
  }

  /** Cloud above a place: 0 is the mean of this sky, 1 the middle of a thick one, below 0 the gaps. */
  heap(x: number, z: number): number {
    const mix = this.shared.uCloudMix.value;
    const one = (k: 0 | 1) => {
      const u = this.usual[k]!;
      return (this.read(x, z, 2 + k) - u.mean) * u.more;
    };
    return one(0) * (1 - mix) + one(1) * mix;
  }

  /** One of the four pictures at a place, 0 to 1, smoothed between its cells. */
  private read(east: number, south: number, part: number): number {
    const { seen, shared } = this;
    if (!seen) return 0;
    const wide = shared.uCloudBox.value.x;
    const cell = (v: number) => (((v * wide) % 1) + 1) % 1;
    const x = cell(east) * SIZE - 0.5;
    const y = cell(south) * SIZE - 0.5;
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const read = (a: number, b: number) =>
      seen[(((b + SIZE) % SIZE) * SIZE + ((a + SIZE) % SIZE)) * 4 + part]! / 255;
    const [u, v] = [x - i, y - j];
    return (
      (read(i, j) * (1 - u) + read(i + 1, j) * u) * (1 - v) +
      (read(i, j + 1) * (1 - u) + read(i + 1, j + 1) * u) * v
    );
  }

  dispose(): void {
    this.target.dispose();
    this.pass.dispose();
  }
}

/** Mean of a picture, and one over what its thickest places have more. */
function usualOf(data: Uint8Array, part: number): { mean: number; more: number } {
  const many = new Uint32Array(256);
  let sum = 0;
  for (let k = part; k < data.length; k += 4) {
    many[data[k]!]!++;
    sum += data[k]!;
  }
  const n = data.length / 4;
  let [left, top] = [n * 0.03, 255];
  while (top > 0 && (left -= many[top]!) > 0) top--;
  const mean = sum / n / 255;
  const more = top / 255 - mean;
  return { mean, more: more > 0.02 ? 1 / more : 0 };
}

/** Needs `cloud`, the light and the haze. */
export const GLSL_SHOWERS = /* glsl */ `
uniform sampler2D uShowerMap;
/** Strength of the showers, rainbow on or off, rain that falls everywhere. */
uniform vec3 uShower;
uniform vec2 uRainLean;
/** Rain at a place: in the space of the cloud pattern, by its height above the sea. */
float rainAt(vec2 at, float height) {
  float down = max(0.0, uCloudBox.y - height);
  vec2 r = textureLod(uShowerMap, (at + uRainLean * down) * uCloudBox.x, 0.0).rg;
  float rain = mix(r.x, r.y, uCloudMix);
  // Weak rain dries up before it reaches the ground.
  return rain * smoothstep(0.0, 0.3, rain * 1.5 + 0.25 - 0.55 * down / max(uCloudBox.y, 1.0));
}
/** Share of each color that drops send back at an angle around the point opposite the sun, in degrees. */
vec3 bow(float angle) {
  vec3 first = (vec3(42.25, 41.5, 40.75) - angle) / vec3(0.72, 0.70, 0.74);
  vec3 second = (vec3(50.6, 51.7, 53.0) - angle) / vec3(1.1, 1.1, 1.2);
  // It is brighter inside the bow than between the two.
  float inner = 0.16 * smoothstep(41.6, 39.5, angle) * smoothstep(34.2, 39.0, angle);
  vec3 c = exp(-first * first) + 0.13 * exp(-second * second);
  // The disk of the sun and drops of many sizes blur the colors: they are pale.
  return mix(c, vec3(dot(c, vec3(0.34, 0.40, 0.26))), 0.30) + inner;
}
/** Curtains of rain below thick clouds, and the bow in them. */
vec4 showers(vec3 dir, float limit, float dither, out float far) {
  far = 1e9;
  const vec4 NOTHING = vec4(0.0, 0.0, 0.0, 1.0);
  float eye = uCloudShift.y;
  float top = uCloudBox.y + 120.0;
  if (uShower.x <= 0.0 || (eye > top && dir.y >= -0.002)) return NOTHING;
  float t = eye > top ? (eye - top) / -dir.y : 0.0;
  float t1 = min(limit, 48000.0);
  if (dir.y > 0.0) t1 = min(t1, (top - eye) / dir.y);
  if (t >= t1) return NOTHING;
  float first = t;
  float angle = degrees(acos(clamp(-dot(dir, uSunDir), -1.0, 1.0)));
  bool colored = uShower.y > 0.0 && angle < 55.0 && angle > 34.0 && uSunDir.y > 0.0;
  float through = 1.0;
  float shown = 0.0;
  float lit = 0.0;
  float depthSum = 0.0;
  float weight = 0.0;
  float base = 130.0;
  t += base * dither;
  for (int i = 0; i < 22; i++) {
    if (t >= t1) break;
    base = 130.0 + (t - first) * 0.07 + t * 0.085;
    vec2 at = uCloudShift.xz + dir.xz * t;
    float height = eye + dir.y * t + t * t * BEND;
    float rain = rainAt(at, height);
    if (rain > 0.004) {
      // Curtains: denser and thinner folds that hang down from the cloud.
      float fold = textureLod(uNoise, (at + vec2(0.35, 0.2) * height) * (1.0 / 2300.0), 0.0).g;
      float keep = exp(-rain * uShower.x * (0.35 + 1.9 * fold * fold) * 0.0021 * min(base, t1 - t + 1.0));
      float part = through * (1.0 - keep);
      if (colored) {
        // Only drops in the sunlight make a bow.
        vec2 up = at + uSunDir.xz / max(uSunDir.y, 0.05) * max(0.0, uCloudBox.y - height);
        lit += part * max(0.0, cloud(vec3(up * uCloudBox.x, 0.5 / 64.0)).g - 0.25) * 1.33;
      }
      shown += part * (1.0 - 0.45 * rain);
      depthSum += t * part;
      weight += part;
      through *= keep;
      if (through < 0.02) break;
    }
    t += base;
  }
  if (weight <= 0.0) return NOTHING;
  far = depthSum / weight;
  float mu = dot(dir, uSunDir);
  vec3 light = (uAmbientUp * 0.62 + uSunColor * (0.035 + 0.10 * phase(mu, 0.6))) * shown;
  if (colored) light += uSunColor * bow(angle) * lit * 0.055;
  vec3 clear = hazeThrough(dir, far);
  return vec4(light * clear + hazeColor(dir) * (1.0 - clear) * weight, through);
}
`;
