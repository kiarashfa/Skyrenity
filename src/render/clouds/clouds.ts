import * as THREE from 'three';
import { Fullscreen } from '../fullscreen.ts';
import { GLSL_DEPTH, GLSL_HAZE, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { DEPTH_KEYS, HAZE_KEYS, LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { CELL, WIDE } from './volume.ts';

const MARCH = /* glsl */ `
in vec2 vUv;
layout(location = 0) out vec4 color;
layout(location = 1) out vec4 extra;
uniform sampler2D uDepth;
uniform sampler2D uNoise;
uniform highp sampler3D uCloudA;
uniform highp sampler3D uCloudB;
uniform float uCloudMix;
uniform float uCloudWear;
uniform vec4 uCloudBox;
uniform vec3 uCloudShift;
uniform vec3 uSunDir;
uniform vec4 uRay;
uniform vec2 uRayShift;
uniform mat3 uToWorld;
uniform float uFrame;
uniform int uSteps;
${GLSL_DEPTH}
${GLSL_SKY}
${GLSL_HAZE}
${GLSL_LIGHT}
const float WIDTH = ${WIDE * CELL}.0;
vec4 cloud(vec3 uvw) {
  // Two reads only while one state of the sky fades into the next.
  vec4 c = vec4(0.0);
  if (uCloudMix < 1.0) c = textureLod(uCloudA, uvw, 0.0);
  if (uCloudMix > 0.0) c = mix(c, textureLod(uCloudB, uvw, 0.0), uCloudMix);
  return c;
}
float phase(float mu, float g) {
  return 0.0795775 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
}
void main() {
  color = vec4(0.0, 0.0, 0.0, 1.0);
  extra = vec4(1.0, 0.0, 0.0, 0.0);
  float d = textureLod(uDepth, vUv, 0.0).r;
  // Nothing is drawn behind the cabin; the mark lets the next pass fill the rim from outside.
  if (isCockpit(d)) { color.a = -1.0; return; }
  vec3 view = vec3((vUv * 2.0 - 1.0) * uRay.xy + uRayShift, -1.0);
  float stretch = length(view);
  vec3 dir = uToWorld * (view / stretch);
  float limit = isSky(d) ? 90000.0 : min(worldDepth(d) * stretch, 90000.0);
  // The layer bends down with the earth: a shift of the height is close enough at these ranges.
  float eye = uCloudShift.y;
  float bottom = uCloudBox.y;
  float top = uCloudBox.z;
  float t0 = 0.0;
  float t1 = limit;
  float bend = 1.0 / 12742000.0;
  if (eye < bottom) {
    if (dir.y <= -0.02) return;
    float gap = bottom - eye;
    float b = max(dir.y, 0.0);
    t0 = (sqrt(b * b + 4.0 * gap * bend) - b) / (2.0 * bend);
    float gap2 = top - eye;
    t1 = min(t1, (sqrt(b * b + 4.0 * gap2 * bend) - b) / (2.0 * bend));
  } else if (eye > top) {
    if (dir.y >= 0.0) return;
    t0 = (eye - top) / -dir.y;
    t1 = min(t1, (eye - bottom) / -dir.y);
  } else {
    float edge = dir.y > 0.0 ? (top - eye) : (eye - bottom);
    t1 = min(t1, edge / max(abs(dir.y), 0.004));
  }
  if (t0 >= t1) return;
  float mu = dot(dir, uSunDir);
  float forward = mix(phase(mu, 0.72), phase(mu, -0.18), 0.45) * 12.566 * 0.42 + 0.35;
  vec2 cell = floor(gl_FragCoord.xy);
  float dither = fract(52.9829189 * fract(dot(cell + 5.588238 * mod(uFrame, 32.0), vec2(0.06711056, 0.00583715))));
  float t = t0;
  float through = 1.0;
  vec3 light = vec3(0.0);
  float depthSum = 0.0;
  float weight = 0.0;
  bool inside = false;
  float detailFar = 14000.0;
  for (int i = 0; i < uSteps; i++) {
    if (t >= t1) break;
    vec3 p = uCloudShift + dir * t;
    float h = (p.y + t * t * bend - bottom) * uCloudBox.w;
    vec3 uvw = vec3(p.xz / WIDTH, h);
    vec4 c = cloud(uvw);
    float base = 45.0 + t * 0.011;
    if (c.r < 0.02) {
      // Empty air: jump as far as the nearest cloud allows.
      inside = false;
      t += max(c.a * 16.0 * 400.0 * 0.9, base * 1.3);
      continue;
    }
    if (!inside) {
      // First contact: back up a little and start with an offset per pixel to hide the steps.
      inside = true;
      t = max(t0, t - base * dither);
      continue;
    }
    float density = c.r;
    if (t < detailFar) {
      float fade = 1.0 - t / detailFar;
      vec4 n1 = textureLod(uNoise, p.xz * 0.00115 + p.y * 0.00037, 0.0);
      vec4 n2 = textureLod(uNoise, vec2(p.x + p.z, p.y * 1.7) * 0.0034, 0.0);
      vec4 n3 = textureLod(uNoise, vec2(p.z - p.x, p.y * 1.4 + p.x) * 0.0097, 0.0);
      float worn = n1.x * 0.45 + n2.y * 0.35 + n3.z * 0.20;
      density = clamp((density - worn * uCloudWear * fade * (1.0 - density * 0.6)) * mix(1.0, 2.4, fade), 0.0, 1.0);
    }
    if (density > 0.0) {
      float ext = density * 0.028;
      float keep = exp(-ext * base);
      // Thin edges scatter light only once and look darker from the lit side.
      float powder = 1.0 - 0.35 * exp(-density * 5.0);
      vec3 lit = uSunColor * c.g * forward * powder * 0.80 + mix(uAmbientDown, uAmbientUp, 0.35 + 0.65 * h) * c.b * 0.92;
      float part = through * (1.0 - keep);
      light += lit * part;
      depthSum += t * part;
      weight += part;
      through *= keep;
      if (through < 0.015) { through = 0.0; break; }
    }
    t += base;
  }
  if (weight <= 0.0) return;
  float mean = depthSum / weight;
  vec3 clear = hazeThrough(dir, mean);
  light = light * clear + hazeColor(dir) * (1.0 - clear) * weight;
  color = vec4(light, through);
  extra = vec4(min(mean / 90000.0, 1.0), 0.0, 0.0, 0.0);
}`;

const HISTORY = /* glsl */ `
in vec2 vUv;
layout(location = 0) out vec4 color;
layout(location = 1) out vec4 extra;
uniform sampler2D uNow;
uniform sampler2D uNowDepth;
uniform sampler2D uBefore;
uniform vec4 uRay;
uniform vec2 uRayShift;
uniform mat3 uToWorld;
uniform mat4 uOldView;
uniform vec3 uMoved;
uniform float uKeep;
uniform vec2 uPixel;
void main() {
  vec4 now = textureLod(uNow, vUv, 0.0);
  vec4 z = textureLod(uNowDepth, vUv, 0.0);
  bool hole = now.a < 0.0;
  vec4 lo = hole ? vec4(1e4) : now;
  vec4 hi = hole ? vec4(-1e4) : now;
  vec4 sum = vec4(0.0);
  float count = 0.0;
  float near = z.r;
  for (int k = 0; k < 8; k++) {
    int m = k + (k >= 4 ? 1 : 0);
    vec2 o = vec2(float(m % 3 - 1), float(m / 3 - 1)) * uPixel;
    vec4 c = textureLod(uNow, vUv + o, 0.0);
    if (c.a < 0.0) continue;
    sum += c;
    count += 1.0;
    lo = min(lo, c);
    hi = max(hi, c);
    if (k == 1 || k == 3 || k == 4 || k == 6) near = min(near, textureLod(uNowDepth, vUv + o, 0.0).r);
  }
  if (hole) {
    extra = vec4(1.0);
    color = count > 0.0 ? sum / count : vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  extra = vec4(z.r);
  vec3 view = vec3((vUv * 2.0 - 1.0) * uRay.xy + uRayShift, -1.0);
  vec3 p = uToWorld * normalize(view) * near * 90000.0 + uMoved;
  vec4 old = uOldView * vec4(p, 1.0);
  vec2 uv = old.xy / old.w * 0.5 + 0.5;
  bool gone = old.w <= 0.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)));
  if (gone) { color = now; return; }
  vec4 before = textureLod(uBefore, uv, 0.0);
  vec4 room = (hi - lo) * 0.15;
  before = clamp(before, lo - room, hi + room);
  color = mix(now, before, uKeep);
}`;

/** Draws the clouds small, and smooths them with what earlier frames saw. */
export class Clouds {
  private targets: THREE.WebGLRenderTarget[] = [];
  private readonly march: Fullscreen;
  private readonly history: Fullscreen;
  private readonly uSteps = { value: 64 };
  private readonly uFrame = { value: 0 };
  private readonly uDepth = { value: null as THREE.Texture | null };
  private readonly uRay = { value: new THREE.Vector4() };
  private readonly uRayShift = { value: new THREE.Vector2() };
  private readonly uToWorld = { value: new THREE.Matrix3() };
  private readonly uOldView = { value: new THREE.Matrix4() };
  private readonly uMoved = { value: new THREE.Vector3() };
  private readonly uKeep = { value: 0 };
  private readonly uPixel = { value: new THREE.Vector2() };
  private readonly uNow = { value: null as THREE.Texture | null };
  private readonly uNowDepth = { value: null as THREE.Texture | null };
  private readonly uBefore = { value: null as THREE.Texture | null };
  private turn = 0;
  private fresh = true;

  constructor(shared: Shared) {
    const ray = { uRay: this.uRay, uRayShift: this.uRayShift, uToWorld: this.uToWorld };
    this.march = new Fullscreen(MARCH, {
      ...pick(
        shared,
        'uNoise',
        'uCloudWear',
        ...DEPTH_KEYS,
        ...HAZE_KEYS,
        ...SHADOW_KEYS,
        ...LIGHT_KEYS,
      ),
      uSunColor: shared.uSunCloud,
      ...ray,
      uDepth: this.uDepth,
      uFrame: this.uFrame,
      uSteps: this.uSteps,
    });
    this.history = new Fullscreen(HISTORY, {
      ...ray,
      uNow: this.uNow,
      uNowDepth: this.uNowDepth,
      uBefore: this.uBefore,
      uOldView: this.uOldView,
      uMoved: this.uMoved,
      uKeep: this.uKeep,
      uPixel: this.uPixel,
    });
  }

  get texture(): THREE.Texture {
    return this.targets[1 + this.turn]!.textures[0]!;
  }

  get pixels(): number {
    const t = this.targets[0];
    return t ? t.width * t.height : 0;
  }

  resize(width: number, height: number, scale: number): void {
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (this.targets[0]?.width === w && this.targets[0].height === h) return;
    for (const t of this.targets) t.dispose();
    this.targets = [0, 1, 2].map(
      () =>
        new THREE.WebGLRenderTarget(w, h, {
          count: 2,
          type: THREE.HalfFloatType,
          depthBuffer: false,
        }),
    );
    this.fresh = true;
  }

  /** Forget earlier frames, after a jump of the camera. */
  cut(): void {
    this.fresh = true;
  }

  draw(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    depth: THREE.Texture,
    moved: THREE.Vector3,
    previous: THREE.Matrix4,
    steps: number,
  ): void {
    const p = camera.projectionMatrix.elements;
    this.uRay.value.set(1 / p[0]!, 1 / p[5]!, 0, 0);
    this.uRayShift.value.set(p[8]! / p[0]!, p[9]! / p[5]!);
    this.uToWorld.value.setFromMatrix4(camera.matrixWorld);
    this.uDepth.value = depth;
    this.uSteps.value = steps;
    this.uFrame.value = (this.uFrame.value + 1) % 1024;
    const raw = this.targets[0]!;
    this.march.draw(renderer, raw);
    this.uNow.value = raw.textures[0]!;
    this.uNowDepth.value = raw.textures[1]!;
    this.uBefore.value = this.texture;
    this.uMoved.value.copy(moved);
    this.uOldView.value.copy(previous);
    this.uKeep.value = this.fresh ? 0 : 0.9;
    this.uPixel.value.set(1 / raw.width, 1 / raw.height);
    this.turn = 1 - this.turn;
    this.history.draw(renderer, this.targets[1 + this.turn]!);
    this.fresh = false;
  }

  dispose(): void {
    for (const t of this.targets) t.dispose();
  }
}
