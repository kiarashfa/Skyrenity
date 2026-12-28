import * as THREE from 'three';
import { Fullscreen } from '../fullscreen.ts';
import { driftTo, SKIES, type Weather } from '../../world/weather.ts';
import type { Shared } from '../shared.ts';
import { Showers } from './showers.ts';

export const WIDE = 256;
export const TALL = 64;
export const CELL = 100;
export const CELL_UP = 40;
const COARSE = 64;
const COARSE_TALL = 32;

/** Side of the block with the fine structure, in cells. */
export const FINE = 64;
/** A sky at rest still changes: its shapes are worked out anew after this time, s. */
const EVOLVE = 45;

const NOISE = /* glsl */ `
float hash(ivec3 p, int period) {
  p = ((p % period) + period) % period;
  uint n = uint(p.x) * 1597334677u ^ uint(p.y) * 3812015801u ^ uint(p.z) * 2798796415u;
  n = (n ^ (n >> 15)) * 2246822519u;
  n = (n ^ (n >> 13)) * 3266489917u;
  return float(n ^ (n >> 16)) / 4294967295.0;
}
vec3 hash3(ivec3 p, int period) {
  return vec3(hash(p, period), hash(p + ivec3(91, 7, 0), period), hash(p + ivec3(13, 57, 0), period));
}
float value(vec3 p, int period) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float r = 0.0;
  for (int k = 0; k < 8; k++) {
    ivec3 o = ivec3(k & 1, (k >> 1) & 1, k >> 2);
    vec3 w = mix(1.0 - f, f, vec3(o));
    r += hash(i + o, period) * w.x * w.y * w.z;
  }
  return r;
}
/** Rounded bumps: distance to scattered points, inverted. */
float bumps(vec3 p, int period) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  float d = 1.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec3 o = ivec3(x, y, z);
    vec3 v = vec3(o) + hash3(i + o, period) - f;
    d = min(d, dot(v, v));
  }
  return 1.0 - sqrt(d);
}
`;

/** Shape of the clouds in one layer of the volume. Everything repeats at the edges. */
const SHAPE = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform float uLayer;
uniform float uCover;
uniform float uRim;
uniform float uTall;
/** Slow change of the shapes. */
uniform float uAge;
${NOISE}
void main() {
  // One unit is the width of the volume.
  vec3 p = vec3(vUv, (uLayer + 0.5) * ${CELL_UP}.0 / ${WIDE * CELL}.0);
  float up = (uLayer + 0.5) / ${TALL}.0;
  float place = value(vec3(p.xy * 6.0, 0.5 + uAge), 6) * 0.6 + value(vec3(p.xy * 13.0, 3.5 + uAge * 1.7), 13) * 0.4;
  // Towers grow where the weather is strongest; the edges of a cloud stay low.
  float patchy = value(vec3(p.xy * 3.0, 1.5 + uAge * 0.5), 3);
  float where = place * 0.72 + patchy * 0.28;
  float strength = clamp((where - (0.80 - uCover * 0.62)) / 0.24, 0.0, 1.0);
  // A closed sky has no holes.
  strength = max(strength, clamp((uCover - 0.86) * 6.0, 0.0, 0.8));
  float top = min(0.94, mix(0.10, uTall, strength * strength)) * mix(0.7, 1.1, value(vec3(p.xy * 21.0, 1.5), 21));
  float foot = 0.018 + 0.02 * value(vec3(p.xy * 27.0, 5.5), 27);
  float body = clamp(1.0 - up / max(top, 0.02), 0.0, 1.0);
  // Heads rise while the shape changes. The three sizes move apart, so that nothing turns as one.
  vec3 q = p - vec3(0.0, 0.0, uAge * 0.06);
  float form = bumps(q * 14.0, 14) * 0.50 + bumps(q * 33.0, 33) * 0.32 + bumps(p * 73.0, 73) * 0.18;
  // Wide and solid at the foot, breaking up into heads toward the top.
  float need = 0.80 - 0.46 * pow(body, 0.45) * smoothstep(0.0, 0.35, strength);
  need -= 0.24 * clamp((uCover - 0.86) * 7.0, 0.0, 1.0);
  float d = clamp((form - need) / uRim, 0.0, 1.0) * smoothstep(foot * 0.5, foot, up) * step(0.001, strength) * step(up, top);
  color = vec4(d * mix(0.5, 1.0, smoothstep(0.0, 0.25, up)), 0.0, 0.0, 0.0);
}`;

/** Light that reaches each cell, from the sun and from the open sky. */
const LIGHT = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform highp sampler3D uShape;
uniform highp sampler3D uFar;
uniform float uLayer;
uniform vec3 uSunDir;
const vec3 SCALE = vec3(1.0 / ${WIDE * CELL}.0, 1.0 / ${WIDE * CELL}.0, 1.0 / ${TALL * CELL_UP}.0);
void main() {
  vec3 p = vec3(vUv, (uLayer + 0.5) / ${TALL}.0);
  float d = texelFetch(uShape, ivec3(gl_FragCoord.xy, int(uLayer)), 0).r;
  // The sun lights clouds from below for a while after it has set on the ground.
  vec3 sun = normalize(vec3(uSunDir.x, uSunDir.z, max(uSunDir.y, -0.035)));
  float sum = 0.0;
  float t = 0.0;
  float dt = 45.0;
  for (int i = 0; i < 14; i++) {
    vec3 q = p + sun * SCALE * (t + 0.5 * dt);
    if (q.z > 1.0 || q.z < 0.0) break;
    sum += textureLod(uShape, q, 0.0).r * dt;
    t += dt;
    dt *= 1.28;
  }
  float open = 0.0;
  float under = 0.0;
  for (int i = 0; i < 5; i++) {
    float way = (float(i) + 0.6) * 0.085;
    if (p.z + way < 1.0) open += textureLod(uShape, vec3(p.xy, p.z + way), 0.0).r;
    if (p.z - way > 0.0) under += textureLod(uShape, vec3(p.xy, p.z - way), 0.0).r;
  }
  float step_ = 0.085 * ${TALL * CELL_UP}.0;
  // Light is scattered on many times: part of it gets far deeper than plain absorption says.
  float lit = 0.50 * exp(-sum * 0.018) + 0.27 * exp(-sum * 0.005) + 0.23 * exp(-sum * 0.0009);
  float sky = 0.72 * exp(-open * step_ * 0.0020) + 0.28 * exp(-under * step_ * 0.0030);
  float far = textureLod(uFar, p, 0.0).r;
  color = vec4(d, lit, sky, far);
}`;

/** Distance to the nearest cloud on a coarse grid, one direction per pass. */
const DISTANCE = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform highp sampler3D uFrom;
uniform float uLayer;
uniform int uAxis;
void main() {
  ivec3 c = ivec3(gl_FragCoord.xy, int(uLayer));
  if (uAxis < 0) {
    float most = 0.0;
    for (int k = 0; k < 32; k++) {
      ivec3 o = ivec3(k & 3, (k >> 2) & 3, k >> 4);
      most = max(most, texelFetch(uFrom, c * ivec3(4, 4, 2) + o, 0).r);
    }
    color = vec4(most > 0.004 ? 0.0 : 1.0, 0.0, 0.0, 1.0);
    return;
  }
  // Lengths in steps of 400 m, at most 16 of them. Upright cells are 80 m.
  float best = 1.0;
  int reach = uAxis == 2 ? ${COARSE_TALL - 1} : 16;
  for (int k = -reach; k <= reach; k++) {
    ivec3 q = c;
    q[uAxis] += k;
    if (uAxis == 2) { if (q.z < 0 || q.z >= ${COARSE_TALL}) continue; }
    else q[uAxis] = (q[uAxis] + ${COARSE}) % ${COARSE};
    float gap = max(0.0, float(abs(k)) - 1.0) * (uAxis == 2 ? 0.2 : 1.0) / 16.0;
    best = min(best, max(gap, texelFetch(uFrom, q, 0).r));
  }
  color = vec4(best, 0.0, 0.0, 1.0);
}`;

/** Fine structure: rounded heads in two sizes, and threads. Repeats in every direction. */
const FINE_PASS = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform float uLayer;
${NOISE}
void main() {
  vec3 p = vec3(vUv, (uLayer + 0.5) / ${FINE}.0);
  float large = bumps(p * 5.0, 5) * 0.55 + bumps(p * 11.0, 11) * 0.30 + bumps(p * 23.0, 23) * 0.15;
  float small = bumps(p * 8.0, 8) * 0.55 + bumps(p * 17.0, 17) * 0.45;
  float threads = value(p * 6.0, 6) * 0.5 + value(p * 13.0, 13) * 0.3 + value(p * 27.0, 27) * 0.2;
  color = vec4(smoothstep(0.15, 0.85, large), smoothstep(0.15, 0.85, small), smoothstep(0.2, 0.8, threads), 1.0);
}`;

const volume = (w: number, h: number, format: THREE.PixelFormat, mips = false) => {
  const t = new THREE.WebGL3DRenderTarget(w, w, h, { depthBuffer: false, format });
  t.texture.wrapS = t.texture.wrapT = THREE.RepeatWrapping;
  t.texture.wrapR = THREE.ClampToEdgeWrapping;
  t.texture.magFilter = THREE.LinearFilter;
  t.texture.minFilter = mips ? THREE.LinearMipmapNearestFilter : THREE.LinearFilter;
  t.texture.generateMipmaps = false;
  return t;
};

/**
 * Clouds as a block of cells that repeats over the land. The block is worked out in slices spread
 * over many frames, always into the copy that is not shown, which then fades in.
 */
export class CloudVolume {
  private readonly shape = volume(WIDE, TALL, THREE.RedFormat);
  private readonly far = [
    volume(COARSE, COARSE_TALL, THREE.RedFormat),
    volume(COARSE, COARSE_TALL, THREE.RedFormat),
  ];
  private readonly result = [
    volume(WIDE, TALL, THREE.RGBAFormat),
    volume(WIDE, TALL, THREE.RGBAFormat),
  ];
  private readonly layer = { value: 0 };
  private readonly cover = { value: 0 };
  private readonly rim = { value: 0.1 };
  private readonly tall = { value: 0.8 };
  private readonly sun = { value: new THREE.Vector3(0, 1, 0) };
  private readonly from = { value: null as THREE.Texture | null };
  private readonly axis = { value: -1 };
  private readonly fine = volume(FINE, FINE, THREE.RGBAFormat);
  private readonly age = { value: 0 };
  private readonly finePass: Fullscreen;
  readonly showers: Showers;
  private fineDone = false;
  private readonly shapePass: Fullscreen;
  private readonly lightPass: Fullscreen;
  private readonly distancePass: Fullscreen;
  private step = -1;
  private shown = 0;
  private fading = false;
  /** The sky as it is, and the one that it turns into. */
  readonly now: Weather = { ...SKIES.fair };
  goal: Readonly<Weather> = { ...SKIES.fair };
  private shapeDone = false;
  /** Seconds that the next change takes, and since the last one. */
  private fade = 4;
  private rested = 0;

  constructor(private readonly shared: Shared) {
    this.shapePass = new Fullscreen(SHAPE, {
      uLayer: this.layer,
      uCover: this.cover,
      uRim: this.rim,
      uTall: this.tall,
      uAge: this.age,
    });
    this.finePass = new Fullscreen(FINE_PASS, { uLayer: this.layer });
    this.fine.texture.wrapR = THREE.RepeatWrapping;
    shared.uCloudFine.value = this.fine.texture;
    this.distancePass = new Fullscreen(DISTANCE, {
      uFrom: this.from,
      uLayer: this.layer,
      uAxis: this.axis,
    });
    this.lightPass = new Fullscreen(LIGHT, {
      uShape: { value: this.shape.texture },
      uFar: { value: this.far[1]!.texture },
      uLayer: this.layer,
      uSunDir: this.sun,
    });
    this.showers = new Showers(shared);
    shared.uCloudA.value = this.result[0]!.texture;
    shared.uCloudB.value = this.result[1]!.texture;
    this.setWeather(SKIES.fair, true);
  }

  /** Turns the sky into another one, slowly while somebody watches. */
  setWeather(w: Weather, atOnce = false): void {
    this.goal = { ...w };
    if (atOnce) Object.assign(this.now, w);
    this.shapeDone = false;
    if (!this.fading) this.step = 0;
    this.tell();
  }

  /** Hands heights and shares to everything that looks at the clouds. */
  private tell(): void {
    const { now, shared } = this;
    const thick = TALL * CELL_UP;
    shared.uCloudBox.value.set(1 / (WIDE * CELL), now.baseM, now.baseM + thick, 1 / thick);
    shared.uCloudWear.value = now.wear;
    // The sheets never lie inside the block of low clouds.
    const middle = Math.max(now.middleM, now.baseM + thick + 200);
    shared.uCloudSheets.value.set(now.middle, middle, now.high, now.highM);
  }

  private get steps(): number {
    return TALL + COARSE_TALL * 4 + TALL;
  }

  /** Does the next few slices. Returns whether anything was drawn. */
  update(renderer: THREE.WebGLRenderer, dt: number, slices: number): boolean {
    if (this.fading) {
      const to = this.shown;
      const m = this.shared.uCloudMix;
      m.value = Math.max(0, Math.min(1, m.value + (to ? dt : -dt) / this.fade));
      if (m.value === to) this.fading = false;
    }
    if (driftTo(this.now, this.goal, 1 - Math.exp(-dt / 6))) this.tell();
    this.rested += dt;
    if (this.step < 0) {
      if (this.fading) return false;
      if (this.rested > EVOLVE) this.shapeDone = false;
      const moved = this.sun.value.distanceTo(this.shared.uSunDir.value);
      if (this.shapeDone && moved < 0.012) return false;
      this.step = this.shapeDone ? TALL + COARSE_TALL * 4 : 0;
    }
    if (this.fading) return false;
    for (let n = 0; n < slices && this.step >= 0; n++) this.slice(renderer);
    return true;
  }

  private slice(renderer: THREE.WebGLRenderer): void {
    const s = this.step;
    if (s === 0 || (this.shapeDone && s === TALL + COARSE_TALL * 4)) {
      this.sun.value.copy(this.shared.uSunDir.value);
      this.fade = 4;
    }
    if (s === 0) {
      this.cover.value = this.goal.cover;
      this.rim.value = this.goal.rim;
      this.tall.value = this.goal.tall;
      this.age.value += this.rested * 0.0011;
      this.rested = 0;
      this.fade = 12;
    }
    if (s < TALL) {
      this.layer.value = s;
      this.shapePass.draw(renderer, this.shape as unknown as THREE.WebGLRenderTarget, s);
    } else if (s < TALL + COARSE_TALL * 4) {
      const k = s - TALL;
      const pass = Math.floor(k / COARSE_TALL);
      this.layer.value = k % COARSE_TALL;
      this.axis.value = pass - 1;
      this.from.value = pass === 0 ? this.shape.texture : this.far[(pass + 1) % 2]!.texture;
      const to = this.far[pass % 2]! as unknown as THREE.WebGLRenderTarget;
      this.distancePass.draw(renderer, to, this.layer.value);
      this.shapeDone = true;
    } else {
      this.layer.value = s - TALL - COARSE_TALL * 4;
      const to = this.result[1 - this.shown]! as unknown as THREE.WebGLRenderTarget;
      this.lightPass.draw(renderer, to, this.layer.value);
    }
    this.step++;
    if (this.step === this.steps) {
      this.step = -1;
      this.shown = 1 - this.shown;
      this.fading = true;
      this.showers.draw(renderer);
    }
  }

  /** Works out everything at once, for the loading screen. */
  finish(renderer: THREE.WebGLRenderer): void {
    if (!this.fineDone) {
      for (let k = 0; k < FINE; k++) {
        this.layer.value = k;
        this.finePass.draw(renderer, this.fine as unknown as THREE.WebGLRenderTarget, k);
      }
      this.fineDone = true;
    }
    if (this.step < 0) this.step = 0;
    while (this.step >= 0) this.slice(renderer);
    this.fading = false;
    this.shared.uCloudMix.value = this.shown;
  }

  dispose(): void {
    this.showers.dispose();
    for (const t of [this.shape, this.fine, ...this.far, ...this.result]) t.dispose();
  }
}
