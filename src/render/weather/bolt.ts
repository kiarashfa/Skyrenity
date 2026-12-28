import * as THREE from 'three';
import { type Channel, growChannel } from '../../world/channel.ts';
import type { Strike } from '../../world/storm.ts';
import { GLSL_DEPTH } from '../glsl.ts';
import { DEPTH_KEYS, pick, type Shared } from '../shared.ts';

/** Shapes that are kept. Turned and mirrored, no two flashes look alike. */
const SHAPES = 7;
const MOST = 1800;

const VERTEX = /* glsl */ `
in vec3 aFrom;
in vec3 aTo;
in vec2 aLook;
uniform vec3 uFoot;
/** Height of the shape, its turn, mirrored or not. */
uniform vec4 uShape;
/** Foot of the cloud, m. */
uniform float uCloud;
uniform float uPixel;
/** How far the leader has come. */
uniform float uGrown;
/** Width of the core or of the halo, m and pixels. */
uniform vec2 uWide;
out float vAcross;
out float vShare;
out float vAway;
out float vBare;
out vec2 vAlong;
vec3 put(vec3 p) {
  // Wider than it grew: channels wander far to the sides.
  p.xz *= vec2(uShape.w, 1.0) * 1.35;
  return uFoot + uShape.x * vec3(p.x * uShape.y - p.z * uShape.z, p.y, p.x * uShape.z + p.z * uShape.y);
}
void main() {
  vec3 a = put(aFrom);
  vec3 b = put(aTo);
  vec3 middle = 0.5 * (a + b);
  float wide = max(uWide.x * aLook.x, length(middle) * uPixel * uWide.y * (0.35 + 0.65 * aLook.x));
  // Each piece goes on by half its width at both ends, and ends round: so the joints close.
  float len = max(length(b - a), 1e-3);
  vec3 along = (b - a) / len;
  float at = mix(-0.5 * wide, len + 0.5 * wide, position.y);
  vec3 p = a + along * at;
  p += normalize(cross(along, middle)) * position.x * wide;
  vAcross = position.x * 2.0;
  vAlong = vec2(at, len) / (0.5 * wide);
  vShare = aLook.x;
  // Inside the cloud it is only a glow, and soon hidden.
  float inside = max(0.0, p.y - uFoot.y - uCloud);
  vBare = exp(-inside / 260.0) * (inside > 0.0 ? 0.55 : 1.0);
  vec4 seen = viewMatrix * vec4(p, 1.0);
  vAway = -seen.z;
  gl_Position = aLook.y <= uGrown ? projectionMatrix * seen : vec4(0.0, 0.0, -2.0, 1.0);
}`;

const CORE = /* glsl */ `
in float vShare;
out vec4 color;
uniform float uLight;
void main() { color = vec4(vec3(0.86, 0.90, 1.0) * uLight * (0.25 + 0.75 * vShare), 1.0); }`;

/** Light that the air around the channel throws to the eye. */
const HALO = /* glsl */ `
in float vAcross;
in float vShare;
in float vAway;
in float vBare;
in vec2 vAlong;
out vec4 color;
uniform float uLight;
uniform float uMist;
uniform sampler2D uDepth;
${GLSL_DEPTH}
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  if (isCockpit(d) || (!isSky(d) && worldDepth(d) < vAway * 0.96)) discard;
  float past = max(0.0, max(-vAlong.x, vAlong.x - vAlong.y));
  float r = min(1.0, length(vec2(vAcross, past)));
  float soft = (1.0 - r) * (1.0 - r);
  // The core is so bright that it shines through rain and thin cloud.
  float core = exp(-r * r * 120.0) * 0.6 * vBare * vBare;
  vec3 c = vec3(0.42, 0.52, 1.0) * 0.075 * soft * soft + vec3(0.88, 0.92, 1.0) * core;
  color = vec4(c * uLight * vShare * vBare * exp(-uMist * vAway * 0.7), 0.0);
}`;

/** The channel of a flash that reaches the ground: a thin bright core, and a halo around it. */
export class Bolt {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** Belongs in front of haze and clouds. */
  readonly halo: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly from = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
  private readonly to = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 2), 2);
  private readonly u = {
    uFoot: { value: new THREE.Vector3() },
    uShape: { value: new THREE.Vector4(1000, 1, 0, 1) },
    uCloud: { value: 1000 },
    uPixel: { value: 0.001 },
    uLight: { value: 0 },
    uGrown: { value: 1 },
    uMist: { value: 0 },
  };
  private readonly shapes: Channel[] = [];
  private growing: Generator<void, Channel> | null = null;
  private drawn = -1;
  private readonly place = new THREE.Vector3();

  constructor(shared: Shared, depth: { value: THREE.Texture | null }) {
    const g = new THREE.InstancedBufferGeometry();
    const quad = [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(quad, 3));
    g.setAttribute('aFrom', this.from);
    g.setAttribute('aTo', this.to);
    g.setAttribute('aLook', this.look);
    g.instanceCount = 0;
    const make = (
      fragmentShader: string,
      wide: THREE.Vector2,
      more: THREE.ShaderMaterialParameters,
      uniforms = {},
    ) => {
      const mesh = new THREE.Mesh(
        g,
        new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3,
          uniforms: { ...this.u, uWide: { value: wide }, ...uniforms },
          vertexShader: VERTEX,
          fragmentShader,
          side: THREE.DoubleSide,
          ...more,
        }),
      );
      mesh.frustumCulled = false;
      mesh.visible = false;
      return mesh;
    };
    this.mesh = make(CORE, new THREE.Vector2(2.4, 3), {});
    this.halo = make(
      HALO,
      new THREE.Vector2(56, 46),
      {
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        // Where pieces overlap, the brighter one counts: joints must not shine.
        blendEquation: THREE.MaxEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      },
      { ...pick(shared, ...DEPTH_KEYS), uDepth: depth },
    );
  }

  /** Lets new shapes grow a little further. Call for every picture in a storm. */
  grow(steps = 4): void {
    if (this.shapes.length >= SHAPES) return;
    this.growing ??= growChannel(Math.random);
    for (let k = 0; k < steps; k++) {
      const next = this.growing.next();
      if (!next.done) continue;
      this.shapes.push(next.value);
      this.growing = null;
      return;
    }
  }

  /** `eye` in local axes; `light` in the units of the picture. A new `number` makes a new channel. */
  update(
    strike: Strike | null,
    number: number,
    grown: number,
    eye: THREE.Vector3,
    cloudM: number,
    light: number,
    pixel: number,
    mist: number,
  ): void {
    const { u } = this;
    if (strike?.bolt && number !== this.drawn) {
      this.drawn = number;
      this.place.set(eye.x + strike.x, 0, eye.z + strike.z);
      const shape = this.shapes[Math.floor(Math.random() * this.shapes.length)];
      this.show(shape);
      const turn = Math.random() * 2 * Math.PI;
      const mirror = Math.random() < 0.5 ? -1 : 1;
      // It begins high up in the cloud.
      u.uCloud.value = cloudM;
      u.uShape.value.set(cloudM + 850, Math.cos(turn), Math.sin(turn), mirror);
    }
    this.mesh.visible = !!strike?.bolt && light > 0.02 && this.mesh.geometry.instanceCount > 0;
    this.halo.visible = this.mesh.visible;
    u.uFoot.value.copy(this.place).sub(eye);
    u.uLight.value = light;
    u.uGrown.value = grown;
    u.uPixel.value = pixel;
    u.uMist.value = mist;
  }

  private show(shape: Channel | undefined): void {
    const g = this.mesh.geometry;
    g.instanceCount = Math.min(MOST, shape?.count ?? 0);
    if (!shape) return;
    for (let k = 0; k < g.instanceCount; k++) {
      this.from.array.set(shape.pieces.subarray(6 * k, 6 * k + 3), 3 * k);
      this.to.array.set(shape.pieces.subarray(6 * k + 3, 6 * k + 6), 3 * k);
    }
    this.look.array.set(shape.looks.subarray(0, 2 * g.instanceCount));
    for (const a of [this.from, this.to, this.look]) a.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.halo.material.dispose();
  }
}
