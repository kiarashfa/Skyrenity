import * as THREE from 'three';
import { GLSL_DEPTH, GLSL_LIGHT } from '../glsl.ts';
import { DEPTH_KEYS, LIGHT_KEYS, pick, type Shared } from '../shared.ts';

/** Most drops at a time, in a box of this size around the eye, m. */
const MOST = 6500;
const BOX = 15;
/** Speed at which they fall, m/s. */
const RAIN = 8.5;
const SNOW = 1.3;

const VERTEX = /* glsl */ `
in vec4 aDrop;
uniform vec3 uOffset;
/** Way of a drop against the eye while the picture is taken, m. */
uniform vec3 uStreak;
uniform float uPixel;
uniform float uNearest;
uniform float uSnow;
uniform float uTime;
out vec2 vAt;
out float vShare;
out float vAway;
void main() {
  vec3 p = mod(aDrop.xyz * ${BOX.toFixed(2)} + uOffset, ${BOX.toFixed(2)}) - ${(BOX / 2).toFixed(2)};
  // Flakes sway on their way down.
  p.xz += uSnow * 0.35 * sin(uTime * (0.7 + aDrop.w) + aDrop.zx * 40.0);
  float dist = length(p);
  float size = mix(0.0026, 0.0065, uSnow) * (0.7 + 0.6 * aDrop.w);
  // Never thinner than a pixel, but fainter instead.
  float wide = max(size, dist * uPixel * 0.75);
  vec3 streak = uStreak;
  float len = length(streak);
  vec3 along = len > wide ? streak : vec3(0.0, wide, 0.0);
  vec3 side = normalize(cross(p, along)) * wide;
  if (len <= wide) along = normalize(cross(side, p)) * wide;
  p += along * position.y * 0.5 + side * position.x * 0.5;
  vAt = position.xy;
  float edge = 1.0 - smoothstep(${(BOX * 0.32).toFixed(2)}, ${(BOX / 2).toFixed(2)}, dist);
  vShare = edge * (size / wide) * mix(0.75, 1.0, uSnow) * smoothstep(uNearest, uNearest + 0.8, dist);
  vec4 seen = viewMatrix * vec4(p, 1.0);
  vAway = -seen.z;
  gl_Position = vShare > 0.004 ? projectionMatrix * seen : vec4(0.0, 0.0, -2.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
in vec2 vAt;
in float vShare;
in float vAway;
out vec4 color;
uniform float uSnow;
uniform sampler2D uDepth;
${GLSL_DEPTH}
${GLSL_LIGHT}
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  if (isCockpit(d) || (!isSky(d) && worldDepth(d) < vAway)) discard;
  float r = uSnow > 0.5 ? 1.0 - smoothstep(0.35, 1.0, length(vAt)) : (1.0 - vAt.x * vAt.x) * (1.0 - vAt.y * vAt.y);
  // Drops gather light from all around.
  color = vec4(uAmbientUp * mix(1.15, 1.0, uSnow) + uSunColor * 0.25, 1.0) * vShare * r;
}`;

/** Falling rain and snow close to the eye. The mist farther away belongs to the air. */
export class Rain {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly u = {
    uOffset: { value: new THREE.Vector3() },
    uStreak: { value: new THREE.Vector3() },
    uPixel: { value: 0.001 },
    uNearest: { value: 0.5 },
    uSnow: { value: 0 },
  };
  private readonly speed = new THREE.Vector3();

  constructor(shared: Shared, depth: { value: THREE.Texture | null }) {
    const g = new THREE.InstancedBufferGeometry();
    const quad = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(quad, 3));
    const drops = new Float32Array(MOST * 4);
    let seed = 5;
    for (let k = 0; k < drops.length; k++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      drops[k] = seed / 2 ** 32;
    }
    g.setAttribute('aDrop', new THREE.InstancedBufferAttribute(drops, 4));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: {
          ...pick(shared, 'uTime', ...DEPTH_KEYS, ...LIGHT_KEYS),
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
  }

  /**
   * `eye` is the speed of the camera and `wind` that of the air, m/s; `pixel` the size of a pixel one
   * meter away. Nothing falls closer than `nearest`: the cabin keeps the rain out.
   */
  update(
    amount: { rain: number; snow: number },
    eye: THREE.Vector3,
    wind: { x: number; z: number },
    dt: number,
    pixel: number,
    nearest: number,
  ): void {
    const share = Math.max(amount.rain, amount.snow);
    this.mesh.visible = share > 0.01;
    if (!this.mesh.visible) return;
    const { u, speed } = this;
    const snow = amount.snow > amount.rain;
    this.mesh.geometry.instanceCount = Math.round(MOST * Math.min(1, share * (snow ? 1.3 : 1)));
    speed.set(wind.x, snow ? -SNOW : -RAIN, wind.z).sub(eye);
    const o = u.uOffset.value.addScaledVector(speed, dt);
    o.set(o.x % BOX, o.y % BOX, o.z % BOX);
    // The shutter is open for a sixtieth of a second, and never draws longer lines than these.
    u.uStreak.value.copy(speed).multiplyScalar(1 / 60);
    u.uStreak.value.multiplyScalar(snow ? 0.4 : 1).clampLength(0, 1.6);
    u.uSnow.value = snow ? 1 : 0;
    u.uPixel.value = pixel;
    u.uNearest.value = nearest;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
