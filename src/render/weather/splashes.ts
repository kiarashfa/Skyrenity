import * as THREE from 'three';
import { GLSL_DEPTH, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { DEPTH_KEYS, LIGHT_KEYS, pick, type Shared } from '../shared.ts';

/** Drops that hit the ground around the eye at a time, in a square of this side, m. */
const MOST = 7000;
const FIELD = 30;
/** They are seen from up to this height above the ground, m. */
const HIGH = 9;

const VERTEX = /* glsl */ `
in vec3 aSpot;
uniform vec2 uOffset;
/** Height of the ground against the eye, and its slope to the east and south. */
uniform vec3 uGround;
uniform float uTime;
uniform float uPixel;
out vec2 vAt;
out float vLife;
out float vShare;
out float vAway;
flat out int vUp;
float luck(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
void main() {
  float beat = uTime * (2.1 + aSpot.z) + aSpot.x * 13.0;
  float turn = floor(beat);
  vLife = beat - turn;
  // Each time at another place.
  vec2 at = vec2(luck(aSpot.xy + turn * 0.017), luck(aSpot.yx + turn * 0.031)) * ${FIELD.toFixed(1)};
  at = mod(at + uOffset, ${FIELD.toFixed(1)}) - ${(FIELD / 2).toFixed(1)};
  float dist = length(vec3(at.x, uGround.x, at.y));
  float big = 0.6 + 0.8 * aSpot.z;
  // One half of the shapes are rings on the wet ground, the others the drop that jumps up again.
  vUp = gl_InstanceID % 2;
  vec3 p = vec3(at.x, uGround.x + dot(at, uGround.yz) + 0.006, at.y);
  // Never smaller than a few pixels, but fainter then.
  float least = dist * uPixel * 3.4;
  float ring = (0.012 + 0.055 * vLife) * big;
  if (vUp == 0) p += vec3(position.x, 0.0, position.y) * max(ring, least);
  else {
    vec3 side = normalize(vec3(p.z, 0.0, -p.x) + 1e-5);
    float jump = 0.045 * big * sin(3.14159 * min(1.0, vLife * 2.2));
    p += side * position.x * max(0.010 * big, least * 0.4) + vec3(0.0, (position.y * 0.5 + 0.5) * max(jump, least), 0.0);
  }
  vAt = position.xy;
  vShare = min(1.0, 0.35 + 0.65 * ring / least) * (1.0 - smoothstep(${(FIELD * 0.3).toFixed(1)}, ${(FIELD / 2).toFixed(1)}, dist)) * (1.0 - vLife);
  if (vUp == 1 && vLife > 0.45) vShare = 0.0;
  vec4 seen = viewMatrix * vec4(p, 1.0);
  vAway = -seen.z;
  gl_Position = vShare > 0.01 ? projectionMatrix * seen : vec4(0.0, 0.0, -2.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
in vec2 vAt;
in float vLife;
in float vShare;
in float vAway;
flat in int vUp;
out vec4 color;
uniform sampler2D uDepth;
uniform float uAmount;
${GLSL_DEPTH}
${GLSL_SKY}
${GLSL_LIGHT}
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  // The ground is not quite level everywhere: a little below it still counts.
  if (isCockpit(d) || (!isSky(d) && worldDepth(d) < vAway - 0.25)) discard;
  float r = length(vAt);
  float a = vUp == 0
    ? smoothstep(0.45, 0.78, r) * (1.0 - smoothstep(0.82, 1.0, r)) * 0.75
    : (1.0 - vAt.x * vAt.x) * (1.0 - smoothstep(0.2, 1.0, vAt.y)) * 0.7;
  color = vec4(uAmbientUp * 1.05 + uSunColor * 0.12, 1.0) * a * vShare * uAmount;
}`;

/** Drops that burst on the ground beside a standing aircraft. */
export class Splashes {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly u = {
    uOffset: { value: new THREE.Vector2() },
    uGround: { value: new THREE.Vector3() },
    uAmount: { value: 0 },
    uPixel: { value: 0.001 },
  };

  constructor(shared: Shared, depth: { value: THREE.Texture | null }) {
    const g = new THREE.InstancedBufferGeometry();
    const quad = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(quad, 3));
    const spots = new Float32Array(MOST * 3);
    let seed = 11;
    for (let k = 0; k < spots.length; k++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      spots[k] = seed / 2 ** 32;
    }
    g.setAttribute('aSpot', new THREE.InstancedBufferAttribute(spots, 3));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: {
          ...pick(shared, 'uSky', 'uGray', 'uTime', ...DEPTH_KEYS, ...LIGHT_KEYS),
          ...this.u,
          uDepth: depth,
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** `moved` is the way of the eye since the last picture; `ground` gives its height at a place beside. */
  update(
    rain: number,
    over: number,
    moved: THREE.Vector3,
    ground: (east: number, south: number) => number,
    pixel: number,
  ): void {
    const { u } = this;
    const size = FIELD;
    const o = u.uOffset.value;
    o.set((o.x - moved.x) % size, (o.y - moved.z) % size);
    this.mesh.visible = rain > 0.03 && over < HIGH;
    if (!this.mesh.visible) return;
    this.mesh.geometry.instanceCount = 2 * Math.round((MOST / 2) * Math.min(1, rain * 1.2));
    const [e, w, s, n] = [ground(5, 0), ground(-5, 0), ground(0, 5), ground(0, -5)];
    u.uGround.value.set((e + w + s + n) / 4, (e - w) / 10, (s - n) / 10);
    u.uPixel.value = pixel;
    u.uAmount.value = Math.min(1, 0.5 + rain) * (1 - over / HIGH);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
