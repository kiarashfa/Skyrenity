import * as THREE from 'three';
import type { AirportHeader } from '../../world/airports.ts';
import { GLSL_PAVEMENT, GLSL_PHOTO } from './ground.ts';

/** Lines on the ground of one airport: eight numbers each, see traffic/apron.ts. */
export interface Strokes {
  ident: string;
  strokes: Float32Array;
}

/**
 * Half the edge length of each map, m, its pixels, those for dirt, and how far from an edge it knows the
 * way, m. The coarse one (0) holds the share of its pixels that is painted: a line is thinner than those.
 */
const LEVELS = [
  { half: 82, pixels: 2048, dirt: 512, reach: 0.4 },
  { half: 330, pixels: 2048, dirt: 512, reach: 0 },
] as const;
/** Share of a map that the camera may move before it is drawn anew. */
const STRAY = 0.14;
/** Higher than this above the airport nobody sees the lines of the near map, and of the far one, m. */
const HIGH = [160, 1500] as const;

const LINE_VERTEX = /* glsl */ `
in vec4 aEnds;
in vec4 aKind;
/** Middle of the map in the space of the airport, half its size, how far the way to an edge is known. */
uniform vec4 uMap;
uniform bool uDirt;
uniform float uPixel;
out vec2 vAt;
flat out vec4 vSize;
flat out vec4 vInk;
void main() {
  bool dirt = aKind.y > 3.5;
  vec2 way = aEnds.zw - aEnds.xy;
  float long_ = max(length(way), 1.0e-4);
  way /= long_;
  float more = aKind.x + max(uMap.w, uPixel);
  vec2 q = vec2(mix(-more, long_ + more, position.x), mix(-more, more, position.y));
  vec2 p = aEnds.xy + way * q.x + vec2(-way.y, way.x) * q.y;
  vAt = q;
  vSize = vec4(long_, aKind.x, aKind.zw);
  float k = dirt ? aKind.y - 4.0 : aKind.y;
  vInk = vec4(equal(vec4(k), vec4(0.0, 1.0, 2.0, 3.0)));
  gl_Position = vec4((p - uMap.xy) / uMap.z, 0.0, 1.0);
  if (dirt != uDirt) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

const LINE_FRAGMENT = /* glsl */ `
in vec2 vAt;
flat in vec4 vSize;
flat in vec4 vInk;
uniform vec4 uMap;
uniform bool uDirt;
uniform float uPixel;
out vec4 color;
void main() {
  float beside = max(-vAt.x, vAt.x - vSize.x);
  float d;
  if (vSize.w < 0.0) d = vSize.y - length(vec2(max(beside, 0.0), vAt.y));
  else {
    // Square ends, and gaps between dashes.
    float along = -beside;
    if (vSize.z > 0.0) {
      float s = mod(vAt.x, vSize.z + vSize.w);
      along = min(along, min(s, vSize.z - s));
      along = s > vSize.z ? -min(s - vSize.z, vSize.z + vSize.w - s) : along;
    }
    vec2 q = vec2(along, vSize.y - abs(vAt.y));
    d = min(q.x, q.y) < 0.0 ? -length(min(q, vec2(0.0))) : min(q.x, q.y);
  }
  // Dirt fades from the middle outward.
  float v = uDirt ? smoothstep(0.0, 1.0, (d + 0.3) / (vSize.y + 0.3))
    : uMap.w > 0.0 ? clamp(0.5 + 0.5 * d / uMap.w, 0.0, 1.0)
    : clamp(0.5 + d / uPixel, 0.0, min(1.0, 2.0 * vSize.y / uPixel));
  color = vInk * v;
}`;

/**
 * Two maps of the lines around the camera, a fine and a coarse one. They hold the way to the edge of
 * each paint, so that edges stay sharp close to the eye, and how much oil and rubber lies there.
 */
export class ApronMap {
  readonly uniforms = {
    uPaint0: { value: null as THREE.Texture | null },
    uPaint1: { value: null as THREE.Texture | null },
    uDirt0: { value: null as THREE.Texture | null },
    uDirt1: { value: null as THREE.Texture | null },
    /** Middle and half size of both maps, in the space of the airport from its lowest corner. */
    uNear: { value: new THREE.Vector4() },
    uFar: { value: new THREE.Vector4() },
    /** Strength of the wear, 0 to 1. */
    uWear: { value: 0.6 },
  };
  private readonly plans = new Map<string, Float32Array>();
  private readonly targets: { paint: THREE.WebGLRenderTarget; dirt: THREE.WebGLRenderTarget }[] =
    [];
  private readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  private ident = '';
  private readonly made = LEVELS.map(() => ({ x: NaN, y: NaN }));

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly anisotropy: number,
  ) {
    const g = new THREE.InstancedBufferGeometry();
    const corners = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    g.setAttribute('position', new THREE.BufferAttribute(corners, 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: LINE_VERTEX,
        fragmentShader: LINE_FRAGMENT,
        uniforms: {
          uMap: { value: new THREE.Vector4() },
          uDirt: { value: false },
          uPixel: { value: 0 },
        },
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        // Where lines meet, the one whose edge is farther away counts.
        blending: THREE.CustomBlending,
        blendEquation: THREE.MaxEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
      }),
    );
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** The lines of all airports of the region. */
  use(plans: readonly Strokes[]): void {
    for (const p of plans) this.plans.set(p.ident, p.strokes);
    this.ident = '';
  }

  private open(): void {
    if (this.targets.length) return;
    const target = (pixels: number, format: THREE.PixelFormat, sharp: number) =>
      new THREE.WebGLRenderTarget(pixels, pixels, {
        ...{ format, type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: true },
        ...{ minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter },
        anisotropy: sharp,
      });
    for (const l of LEVELS) {
      this.targets.push({
        paint: target(l.pixels, THREE.RGBAFormat, this.anisotropy),
        dirt: target(l.dirt, THREE.RGFormat, 2),
      });
    }
    const [near, far] = this.targets;
    const u = this.uniforms;
    u.uPaint0.value = near!.paint.texture;
    u.uDirt0.value = near!.dirt.texture;
    u.uPaint1.value = far!.paint.texture;
    u.uDirt1.value = far!.dirt.texture;
  }

  /**
   * Draws what the camera has come close to. `eye` is its place from the lowest corner of the airport,
   * `out` tells the ground where the fine lines are.
   */
  update(h: AirportHeader, eye: { x: number; y: number }, up: number, out: THREE.Vector4): void {
    const plan = this.plans.get(h.ident);
    if (!plan || up > HIGH[1]) {
      out.set(0, 0, 0, 0);
      return;
    }
    this.open();
    if (this.ident !== h.ident) {
      this.ident = h.ident;
      const g = this.mesh.geometry;
      // The chip lets go of the lines of the last airport.
      g.dispose();
      const all = new THREE.InstancedInterleavedBuffer(plan, 8);
      g.setAttribute('aEnds', new THREE.InterleavedBufferAttribute(all, 4, 0));
      g.setAttribute('aKind', new THREE.InterleavedBufferAttribute(all, 4, 4));
      g.instanceCount = plan.length / 8;
      for (const m of this.made) m.x = m.y = NaN;
    }
    LEVELS.forEach((l, k) => {
      const m = this.made[k]!;
      const stray = Math.max(Math.abs(eye.x - m.x), Math.abs(eye.y - m.y));
      if (stray < STRAY * l.half || (up > HIGH[k]! && stray < l.half)) return;
      m.x = eye.x;
      m.y = eye.y;
      this.draw(k, h);
      const place = k ? this.uniforms.uFar : this.uniforms.uNear;
      place.value.set(eye.x, eye.y, l.half, l.reach);
    });
    const { uFar } = this.uniforms;
    out.copy(uFar.value);
  }

  private draw(k: number, h: AirportHeader): void {
    const { renderer, mesh, made } = this;
    const l = LEVELS[k]!;
    const { paint, dirt } = this.targets[k]!;
    const u = mesh.material.uniforms;
    const before = renderer.getRenderTarget();
    // Strokes are told from the middle of the airport, the shader counts from its lowest corner.
    u['uPixel']!.value = (2 * l.half) / l.pixels;
    u['uMap']!.value.set(made[k]!.x + h.low[0], made[k]!.y + h.low[1], l.half, l.reach);
    const color = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0, 0);
    for (const [target, isDirt] of [
      [paint, false],
      [dirt, true],
    ] as const) {
      u['uDirt']!.value = isDirt;
      renderer.setRenderTarget(target);
      renderer.clear(true, false, false);
      renderer.render(this.scene, this.camera);
    }
    renderer.setClearColor(color, alpha);
    renderer.setRenderTarget(before);
  }

  dispose(): void {
    for (const t of this.targets) {
      t.paint.dispose();
      t.dirt.dispose();
    }
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/**
 * Paint, oil, rubber and cracks on the pavement. The same tiles as the ground are drawn once more and
 * change what is there by a factor: light, shadow and rain come from the ground.
 */
export const APRON_FRAGMENT = /* glsl */ `
in vec3 vPos;
out vec4 color;
uniform sampler2D uNoise;
uniform sampler2D uArea;
uniform sampler2D uTone;
uniform sampler2D uPaint0;
uniform sampler2D uPaint1;
uniform sampler2D uDirt0;
uniform sampler2D uDirt1;
uniform mat2 uToAirport;
uniform vec2 uAirportEye;
uniform vec4 uAreaSize;
uniform vec2 uToneSize;
uniform float uPale;
uniform vec4 uNear;
uniform vec4 uFar;
uniform float uWear;
${GLSL_PHOTO}
${GLSL_PAVEMENT}
float some(vec2 p) {
  p = fract(p * vec2(0.1231, 0.4567));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float soft(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(some(i), some(i + vec2(1, 0)), f.x), mix(some(i + vec2(0, 1)), some(i + 1.0), f.x), f.y);
}
/** Share of the pixel that each paint covers: black, yellow, red, white. */
vec4 paint(sampler2D map, vec4 at, vec2 p, vec2 px, vec2 py) {
  float scale = 0.5 / at.z;
  vec2 uv = (p - at.xy) * scale + 0.5;
  vec2 ux = px * scale;
  vec2 uy = py * scale;
  vec4 v = textureGrad(map, uv, ux, uy);
  if (at.w <= 0.0) return v;
  vec4 a = textureGrad(map, uv + ux * 0.5, ux, uy) - textureGrad(map, uv - ux * 0.5, ux, uy);
  vec4 b = textureGrad(map, uv + uy * 0.5, ux, uy) - textureGrad(map, uv - uy * 0.5, ux, uy);
  // The way to the edge, and how much of it one pixel sees.
  vec4 way = (v - 0.5) * 2.0 * at.w;
  vec4 wide = max(sqrt(a * a + b * b) * 2.0 * at.w, vec4(0.004));
  vec4 sharp = clamp(0.5 + way / wide, 0.0, 1.0);
  // Far away one pixel holds the whole line: then its share counts.
  vec4 share = clamp(v * 1.15, 0.0, 1.0);
  float foot = max(length(px), length(py));
  return mix(sharp, share, smoothstep(0.7, 1.8, foot / at.w));
}
void main() {
  color = vec4(1.0);
  vec2 p = uToAirport * vPos.xz + uAirportEye;
  vec2 px = dFdx(p);
  vec2 py = dFdy(p);
  vec2 uv = p * uAreaSize.xy;
  float here = fineLines(p, uFar);
  if (here <= 0.0 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) discard;
  float edge = (textureLod(uArea, uv, 0.0).r * 255.0 - 128.0) / 127.0 * 8.0 * uAreaSize.z;
  if (edge <= 0.0) discard;
  float dist = length(vPos);
  float cement;
  vec3 ground = pavement(textureLod(uTone, p * uToneSize, 0.0).rgb, uPale, cement);

  vec2 inNear = abs(p - uNear.xy) / max(uNear.z, 1.0);
  float near = uNear.z > 0.0 ? 1.0 - smoothstep(0.8, 0.96, max(inNear.x, inNear.y)) : 0.0;
  vec4 ink = vec4(0.0);
  vec2 dirt = vec2(0.0);
  if (near < 1.0) {
    ink = paint(uPaint1, uFar, p, px, py);
    dirt = textureGrad(uDirt1, (p - uFar.xy) * 0.5 / uFar.z + 0.5, px * 0.5 / uFar.z, py * 0.5 / uFar.z).rg;
  }
  if (near > 0.0) {
    vec2 q = (p - uNear.xy) * 0.5 / uNear.z + 0.5;
    ink = mix(ink, paint(uPaint0, uNear, p, px, py), near);
    dirt = mix(dirt, textureGrad(uDirt0, q, px * 0.5 / uNear.z, py * 0.5 / uNear.z).rg, near);
  }

  // Slow and fast stains; the picture of noise repeats, so two sizes that do not fit are mixed.
  vec4 n0 = texture(uNoise, p * 0.021);
  vec4 n1 = texture(uNoise, p * vec2(0.093, 0.087));
  vec4 n2 = texture(uNoise, p * 0.41);
  float close = 1.0 - smoothstep(25.0, 110.0, dist);
  float grain = mix(0.5, n2.x, close);
  float stain = n0.x * 0.55 + n1.y * 0.45;
  vec3 f = vec3(1.0);
  f *= 1.0 - 0.30 * uWear * smoothstep(0.46, 0.72, stain) * mix(0.6, 1.0, cement);

  // Slabs that were cast anew, joints that hold dirt, cracks.
  vec2 cell = floor(p / 6.1);
  vec2 away = (0.5 - abs(fract(p / 6.1) - 0.5)) * 6.1;
  float joint = min(away.x, away.y);
  float slab = some(cell);
  float foot = max(length(px), length(py));
  float mended = step(0.955, slab) * cement * uWear * smoothstep(0.0, 0.05 + foot, joint - 0.12);
  f = mix(f, vec3(0.62, 0.64, 0.68) * (0.9 + 0.2 * grain), mended);
  f *= 1.0 - 0.24 * uWear * cement * close * smoothstep(0.5, 0.0, joint + 0.35 * n1.z);
  if (close > 0.0) {
    vec2 c = p + (vec2(soft(p * 0.9), soft(p * 0.9 + 9.0)) - 0.5) * 1.1;
    // Longer in one direction than in the other, so that they run and do not curl.
    float line = abs(soft(c * vec2(0.42, 0.07) + c.yx * 0.03) - 0.5);
    float some_ = mix(0.35, step(0.7, some(cell + 5.0)), cement);
    // Cracks in asphalt are sealed with tar, which makes them wider.
    float wide = mix(0.009, 0.0035, cement);
    f *= 1.0 - mix(0.5, 0.6, cement) * uWear * close * some_ * smoothstep(wide + foot * 0.2, wide * 0.3, line);
  }

  // Rubber where wheels roll, oil where engines stand.
  float streak = 0.55 + 0.9 * (n1.x * 0.6 + n2.y * 0.4 * close + 0.2 * (1.0 - close));
  f *= 1.0 - 0.75 * uWear * clamp(dirt.g * streak, 0.0, 1.0);
  float oil = smoothstep(0.28, 0.75, dirt.r * (0.5 + 1.1 * n1.w) + dirt.r * (grain - 0.5) * 0.9);
  f = mix(f, vec3(0.20, 0.19, 0.18), oil * min(1.0, uWear * 1.25));

  // Paint: what is there in relation to the color of the pavement below.
  float worn = 1.0 - uWear * (0.62 * smoothstep(0.42, 0.7, n1.z * 0.6 + n0.y * 0.4) + 0.5 * close * smoothstep(0.5, 0.78, grain));
  worn *= 1.0 - 0.55 * oil;
  vec3 dirty = mix(vec3(1.0), f, 0.55);
  vec3 under = max(ground, vec3(0.02));
  f = mix(f, vec3(0.035) / under * dirty, ink.x * worn);
  f = mix(f, vec3(0.44, 0.25, 0.03) / under * dirty, ink.y * worn);
  f = mix(f, vec3(0.32, 0.045, 0.03) / under * dirty, ink.z * worn);
  f = mix(f, vec3(0.60, 0.60, 0.58) / under * dirty, ink.w * worn);
  // At the edge of the pavement grass takes over.
  color = vec4(mix(vec3(1.0), f, here * smoothstep(0.0, 0.6, edge)), 1.0);
}`;
