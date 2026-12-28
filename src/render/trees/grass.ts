import * as THREE from 'three';
import type { Vec3 } from '../../sim/math/geo.ts';
import { AIR_KEYS, LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT } from '../glsl.ts';
import { GLSL_AIRPORT } from '../terrain/airport-paint.ts';
import { GLSL_GROUND, GLSL_PHOTO, GROUND_REPEAT } from '../terrain/ground.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { TERRAIN_VERTEX } from '../terrain/shaders.ts';
import type { Terrain } from '../terrain/terrain.ts';
import { GLSL_ROADS } from '../roads/shaders.ts';

/** Height of the grass in open fields and on mown fields of airports, m. */
const TALL = 0.41;
const MOWN = 0.17;
const DENSE = 0.9;
/** Changes the color of the ground into that of the blades. */
const TINT = [1.08, 0.99, 0.79] as const;
/** Share of blades with seeds, and their color. */
const HEADS = 0.25;
const HEAD = [0.52, 0.39, 0.195] as const;

/** Edge length of the map of the ground around the camera, m, and its pixels. */
const MAP = 150;
const PIXELS = 256;
/** Rings of patches: edge length, blades in each patch, up to which distance, width of a blade, m. */
const RINGS = [
  [1, 110, 13, 0.011],
  [2, 120, 32, 0.022],
  [4, 130, 62, 0.05],
] as const;
/** Above this height over the ground no grass is drawn, m. */
const HIGHEST = 55;

const MAP_FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
in vec3 vPos;
in vec3 vUvLayer;
in vec2 vGround;
in vec2 vScan;
in float vHeight;
layout(location = 0) out vec4 color;
layout(location = 1) out vec4 shape;
uniform sampler2DArray uSurface;
uniform sampler2DArray uPicture;
uniform sampler2D uNoise;
${GLSL_PHOTO}
${GLSL_AIRPORT}
${GLSL_GROUND}
${GLSL_ROADS}
void main() {
  vec4 s = texture(uSurface, vUvLayer);
  vec3 photo = fromPhoto(texture(uPicture, vUvLayer).rgb);
  vec4 k = texture(uKinds, vUvLayer);
  photo = mix(photo, dot(photo, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.96, 0.95, 0.93), 0.75 * k.b);
  vec4 a = texture(uNoise, vGround * 0.13);
  vec4 b = texture(uNoise, vGround * 0.011);
  const mat2 turn = mat2(0.80, 0.60, -0.60, 0.80);
  vec4 e = texture(uNoise, turn * vGround * 0.049);
  float paved = 0.0;
  float field = 0.0;
  if (uAirport == 1) {
    vec2 q = uToAirport * vPos.xz + uAirportEye;
    paved = groundPaint(photo, q, dFdx(q), dFdy(q), 30.0, b.y - 0.5, a.x - 0.5);
    // Grass beside runways and taxiways is kept short.
    vec2 uv = q * uAreaSize.xy;
    if (min(uv.x, uv.y) > 0.0 && max(uv.x, uv.y) < 1.0) field = 1.0;
  }
  if (paved < 0.5) paved = max(paved, groundRoads(photo, vPos, 30.0, e.x));
  photo *= mix(1.0 + (b.y - 0.5) * 0.35, 1.0, paved);
  vec2 tilt = s.xy * 2.0 - 1.0;
  float steep = length(tilt);
  scannedGround(photo, tilt, vUvLayer, vScan, dFdx(vScan), dFdy(vScan), 40.0, vHeight, steep, vec3(e.xy, b.z), paved, fieldEdge);
  float amount = 1.0 - max(k.b * 1.3, max(k.a * 0.9, k.g * 0.75));
  amount *= 1.0 - smoothstep(0.55, 0.75, steep);
  amount *= 1.0 - smoothstep(0.0, 0.3, paved);
  amount *= 1.0 - smoothstep(0.1, 0.35, s.b);
  amount *= 0.55 + 0.9 * e.y;
  color = vec4(sqrt(max(photo, 0.0)), clamp(amount, 0.0, 1.0));
  shape = vec4(vPos.y, field, 0.6 + 0.8 * b.w, 1.0);
}`;

const VERTEX = /* glsl */ `
/** Corner of the blade: side, share of the height, number of the blade. */
in vec3 position_;
/** Southwestern corner of the patch from the eye, its number. */
in vec4 aPatch;
uniform sampler2D uGroundColor;
uniform sampler2D uGroundShape;
/** Middle of the map from the eye and how much the eye has risen since; edge length. */
uniform vec4 uGrassMap;
/** Edge length of a patch, where the ring ends, width of a blade, where the ring begins. */
uniform vec4 uRing;
/** Height in the open and where it is mown, m; share of blades that stand. */
uniform vec3 uGrassShape;
uniform float uHeads;
uniform float uTime;
uniform sampler2D uNoise;
uniform vec2 uNoiseOrigin;
uniform vec4 uAir;
uniform vec2 uAirWay;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vColor;
out vec3 vLight;
out float vUp;
/** Far blades take on the color of the ground behind them. */
flat out float vNear;
flat out float vHead;
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
uvec3 mixed(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
void main() {
  gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  uvec3 h = mixed(uvec3(uint(aPatch.z), uint(aPatch.w), uint(position_.z)));
  vec3 r = vec3(h & 0xffffu) / 65535.0;
  vec3 r2 = vec3(h >> 16u) / 65535.0;
  vec2 at = aPatch.xy + r.xy * uRing.x;
  float flat_ = length(at);
  if (flat_ > uRing.y * (0.8 + 0.2 * r2.x) || flat_ < uRing.w * (0.8 + 0.2 * r2.x)) return;
  vec2 uv = (at - uGrassMap.xy) / uGrassMap.w + 0.5;
  if (min(uv.x, uv.y) < 0.004 || max(uv.x, uv.y) > 0.996) return;
  vec4 ground = textureLod(uGroundColor, uv, 0.0);
  vec4 shape = textureLod(uGroundShape, uv, 0.0);
  if (shape.a < 0.5 || ground.a * uGrassShape.z < r.z) return;
  float fade = 1.0 - smoothstep(${(RINGS[2][2] * 0.6).toFixed(1)}, ${RINGS[2][2].toFixed(1)}, flat_);
  float tall = mix(uGrassShape.x, uGrassShape.y, shape.g) * shape.b * (0.55 + 0.75 * r2.y) * fade;
  vec3 foot = vec3(at.x, shape.r + uGrassMap.z, at.y);
  float dist = length(foot);
  // Blades stand broadside to the eye, more or less, and never get thinner than a pixel.
  vec2 way = at / max(flat_, 0.01);
  float turn = (r2.z - 0.5) * 2.0;
  vec2 side = normalize(vec2(-way.y, way.x) + way * turn);
  float wide = max(uRing.z * (0.7 + 0.6 * r2.x), dist * 0.0011);
  float up = position_.y;
  vec2 lean = (vec2(r2.x, r.z) - 0.5) * 0.9;
  // Gusts run over the grass with the wind, and in between it stands up again.
  float blow = min(uAir.w, 1.7);
  float gust = texture(uNoise, (at + uAirWay) * 0.012).x - 0.4 + 0.12 * max(0.0, blow - 1.0);
  lean += uAir.xy * gust * 0.68 * blow + 0.07 * min(1.4, blow + 0.15) * sin(uTime * (3.0 + 2.0 * r2.y) + r.x * 40.0);
  vec3 p = foot;
  p.xz += side * position_.x * wide * (1.0 - 0.75 * up * up) + lean * tall * up * up;
  p.y += tall * up * (1.0 - 0.18 * dot(lean, lean));
  vec2 land = landLight(uLandEye + at * uLandMeter);
  float sun = land.x * cloudShadow(foot) * sceneShadow(foot, vec3(0.0));
  vec3 n = normalize(vec3(lean.x * 0.5, 1.0, lean.y * 0.5));
  // Blades of a low sun are lit from the side as well.
  float facing = 0.75 * max(uSunDir.y, 0.0) + 0.25 * length(uSunDir.xz) * (0.5 + 0.5 * r2.z);
  float glow = pow(max(dot(normalize(foot), uSunDir), 0.0), 3.0) * 0.6;
  vLight = uSunColor * (facing + glow) * sun + ambient(n) * land.y + lampLight(foot, 0.0) * 0.8 + beamLight(foot, vec3(0.0, 1.0, 0.0)) * 1.4;
  vColor = ground.rgb * ground.rgb * (0.8 + 0.45 * r2.z);
  vHead = r2.y < uHeads ? 1.0 : 0.0;
  vUp = up;
  vNear = 1.0 - smoothstep(15.0, 50.0, flat_);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAGMENT = /* glsl */ `
in vec3 vColor;
uniform vec4 uWeather;
in vec3 vLight;
in float vUp;
flat in float vNear;
flat in float vHead;
uniform vec3 uBladeTint;
uniform vec3 uHead;
out vec4 color;
void main() {
  // Down between the blades it is dark; tips are dry and bright.
  vec3 c = vColor * mix(vec3(0.95), uBladeTint, smoothstep(0.0, 0.5, vUp) * vNear) * mix(mix(0.85, 0.55, vNear), mix(1.05, 1.25, vNear), vUp);
  if (vHead > 0.5) c = mix(c, uHead, smoothstep(0.72, 0.82, vUp));
  c = mix(c * (1.0 - 0.25 * uWeather.x), vec3(0.74, 0.78, 0.84), uWeather.y * 0.92);
  color = vec4(c * vLight, 1.0);
}`;

/** Blades of grass around a low camera. Their color and height come from a map of the ground there. */
export class Grass {
  readonly group = new THREE.Group();
  onDraw: () => void = () => {};
  readonly stats = { patches: 0 };
  private readonly map: THREE.WebGLRenderTarget;
  private readonly painter: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** What the map of the grass is painted from. */
  readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  private readonly rings: {
    mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
    patches: Float32Array;
  }[] = [];
  private readonly origin: THREE.Vector2;
  /** Where the eye was when the map was made, in the local frame. */
  private readonly made = new THREE.Vector3(NaN, 0, 0);
  private age = 0;

  constructor(
    shared: Shared,
    lit: Record<string, THREE.IUniform>,
    private readonly terrain: Terrain,
  ) {
    const u = terrain.mesh.material.uniforms;
    this.origin = u['uGroundOrigin']!.value as THREE.Vector2;
    this.map = new THREE.WebGLRenderTarget(PIXELS, PIXELS, {
      count: 2,
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', terrain.mesh.geometry.getAttribute('position'));
    g.setIndex(terrain.mesh.geometry.getIndex());
    g.setAttribute('aTile', new THREE.InstancedBufferAttribute(new Float32Array(8 * 4), 4));
    g.setAttribute('aMorph', new THREE.InstancedBufferAttribute(new Float32Array(8 * 2), 2));
    // The ground as seen from straight above; rows run south.
    const above = `gl_Position = vec4(vPos.x, vPos.z, 0.0, ${(MAP / 2).toFixed(1)});\n}`;
    const vertexShader = TERRAIN_VERTEX.replace(/gl_Position = [^;]+;\s*}\s*$/, above);
    this.painter = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader,
        fragmentShader: MAP_FRAGMENT,
        uniforms: u,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.painter.frustumCulled = false;
    this.scene.add(this.painter);
    const style = {
      uGrassShape: { value: new THREE.Vector3(TALL, MOWN, DENSE) },
      uHeads: { value: HEADS },
      uHead: { value: new THREE.Vector3(...HEAD) },
      uBladeTint: { value: new THREE.Vector3(...TINT) },
      uGrassMap: { value: new THREE.Vector4() },
    };
    let from = 0;
    for (const [side, blades, far, wide] of RINGS) {
      const ring = new THREE.InstancedBufferGeometry();
      const corners: number[] = [];
      const index: number[] = [];
      for (let b = 0; b < blades; b++) {
        const k = corners.length / 3;
        // Near blades bend; for the others one triangle is enough.
        if (side === 1) {
          corners.push(-1, 0, b, 1, 0, b, -1, 0.55, b, 1, 0.55, b, 0, 1, b);
          index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3, k + 2, k + 3, k + 4);
        } else {
          corners.push(-1, 0, b, 1, 0, b, 0, 1, b);
          index.push(k, k + 1, k + 2);
        }
      }
      ring.setAttribute('position_', new THREE.Float32BufferAttribute(corners, 3));
      ring.setIndex(index);
      const patches = new Float32Array(4 * Math.ceil((2 * (far / side + 1)) ** 2));
      const a = new THREE.InstancedBufferAttribute(patches, 4);
      a.setUsage(THREE.DynamicDrawUsage);
      ring.setAttribute('aPatch', a);
      const material = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          ...pick(shared, ...AIR_KEYS, ...SHADOW_KEYS, ...LIGHT_KEYS),
          ...lit,
          uNoiseOrigin: u['uNoiseOrigin']!,
          uGroundColor: { value: this.map.textures[0]! },
          uGroundShape: { value: this.map.textures[1]! },
          ...style,
          uRing: { value: new THREE.Vector4(side, far, wide, from) },
        },
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ring, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = 14;
      mesh.onBeforeRender = () => this.onDraw();
      this.group.add(mesh);
      this.rings.push({ mesh, patches });
      from = far;
    }
  }

  /** `at` is the camera in the local frame, `over` its height over the ground. */
  update(
    renderer: THREE.WebGLRenderer,
    at: Vec3,
    u: number,
    v: number,
    over: number,
    frustum: THREE.Frustum,
  ): void {
    this.group.visible = over < HIGHEST;
    this.stats.patches = 0;
    if (!this.group.visible) {
      this.made.x = NaN;
      return;
    }
    const moved = Math.hypot(at.x - this.made.x, at.z - this.made.z);
    // Now and then anew: finer tiles may have arrived.
    if (!(moved < 8) || ++this.age > 40) this.paint(renderer, at, u, v);
    const map = this.rings[0]!.mesh.material.uniforms['uGrassMap']!.value as THREE.Vector4;
    map.set(this.made.x - at.x, this.made.z - at.z, this.made.y - at.y, MAP);
    const sphere = new THREE.Sphere();
    for (const [k, [side, , far]] of RINGS.entries()) {
      const { mesh, patches } = this.rings[k]!;
      const start = k ? RINGS[k - 1]![2] * 0.8 : 0;
      const [x, z] = [at.x + this.origin.x, at.z + this.origin.y];
      const [i0, j0] = [Math.floor(x / side), Math.floor(z / side)];
      const reach = Math.ceil(far / side);
      const cells = GROUND_REPEAT / side;
      let n = 0;
      for (let j = -reach; j <= reach; j++) {
        for (let i = -reach; i <= reach; i++) {
          const [px, pz] = [(i0 + i) * side - x, (j0 + j) * side - z];
          const d = Math.hypot(px + side / 2, pz + side / 2);
          if (d - side > far || d + side < start) continue;
          sphere.center.set(px + side / 2, -over, pz + side / 2);
          // Room for ground that rises or falls.
          sphere.radius = side + d * 0.25;
          if (!frustum.intersectsSphere(sphere)) continue;
          patches[4 * n] = px;
          patches[4 * n + 1] = pz;
          patches[4 * n + 2] = (((i0 + i) % cells) + cells) % cells;
          patches[4 * n + 3] = (((j0 + j) % cells) + cells) % cells;
          n++;
        }
      }
      mesh.geometry.instanceCount = n;
      mesh.visible = n > 0;
      const a = mesh.geometry.getAttribute('aPatch') as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, 4 * n);
      a.needsUpdate = true;
      this.stats.patches += n;
    }
  }

  private paint(renderer: THREE.WebGLRenderer, at: Vec3, u: number, v: number): void {
    this.age = 0;
    this.made.set(at.x, at.y, at.z);
    const g = this.painter.geometry;
    const tiles = g.getAttribute('aTile') as THREE.InstancedBufferAttribute;
    const morphs = g.getAttribute('aMorph') as THREE.InstancedBufferAttribute;
    g.instanceCount = this.terrain.under(u, v, MAP * 0.72, tiles.array as Float32Array);
    for (let k = 0; k < 8; k++) morphs.setXY(k, 1e9, 1);
    tiles.needsUpdate = morphs.needsUpdate = true;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.map);
    renderer.clear(true, false, false);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(before);
  }

  dispose(): void {
    this.map.dispose();
    this.painter.geometry.dispose();
    this.painter.material.dispose();
    for (const { mesh } of this.rings) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
