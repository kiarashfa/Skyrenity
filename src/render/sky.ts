import * as THREE from 'three';
import { Fullscreen } from './fullscreen.ts';
import { GLSL_SKY } from './glsl.ts';
import { pick, type Shared } from './shared.ts';

const RAYLEIGH = [5.8e-6, 13.6e-6, 33.1e-6] as const;
const MIE = 6e-6;
const OZONE = [0.65e-6, 1.88e-6, 0.085e-6] as const;
const GROUND = 6360e3;
const TOP = 6440e3;
/** Light of the sun above the air, in scene units. */
const SUN = 20;

const TABLE = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform vec3 uSunDir;
uniform float uHeight;
const vec3 RAYLEIGH = vec3(${RAYLEIGH.join(',')});
const float MIE = ${MIE};
const vec3 OZONE = vec3(${OZONE.join(',')});
vec3 densities(float h) {
  return vec3(exp(-h / 8000.0), exp(-h / 1400.0), max(0.0, 1.0 - abs(h - 25000.0) / 15000.0));
}
vec3 extinction(vec3 d) { return RAYLEIGH * d.x + MIE * 1.1 * d.y + OZONE * d.z; }
float exitTop(vec3 p, vec3 d) {
  float b = dot(p, d);
  return -b + sqrt(max(0.0, b * b - dot(p, p) + ${TOP}.0 * ${TOP}.0));
}
vec3 toSun(vec3 p) {
  float b = dot(p, uSunDir);
  float c = dot(p, p) - ${GROUND}.0 * ${GROUND}.0;
  // A soft edge where the ground covers the sun.
  float graze = length(p - b * uSunDir) - ${GROUND}.0;
  float lit = b > 0.0 ? 1.0 : smoothstep(-6000.0, 6000.0, graze);
  if (lit <= 0.0) return vec3(0.0);
  float len = exitTop(p, uSunDir) / 10.0;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 10; i++) {
    float h = max(0.0, length(p + uSunDir * len * (float(i) + 0.5)) - ${GROUND}.0);
    sum += extinction(densities(h)) * len;
  }
  return exp(-sum) * lit;
}
void main() {
  float e = vUv.y * 2.0 - 1.0;
  e = sign(e) * e * e * 1.5707963;
  float a = (vUv.x - 0.5) * 6.2831853;
  vec3 dir = vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
  vec3 p = vec3(0.0, ${GROUND}.0 + max(uHeight, 50.0), 0.0);
  float b = dot(p, dir);
  float disc = b * b - dot(p, p) + ${GROUND}.0 * ${GROUND}.0;
  float len = b < 0.0 && disc > 0.0 ? -b - sqrt(disc) : exitTop(p, dir);
  float mu = dot(dir, uSunDir);
  float phaseR = 0.0596831 * (1.0 + mu * mu);
  const float g = 0.78;
  float phaseM = 0.0795775 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
  vec3 through = vec3(1.0);
  vec3 sum = vec3(0.0);
  vec3 spread = toSun(vec3(0.0, ${GROUND}.0 + 4000.0, 0.0));
  float last = 0.0;
  for (int i = 0; i < 28; i++) {
    float t = pow((float(i) + 1.0) / 28.0, 2.0) * len;
    float dt = t - last;
    vec3 q = p + dir * (last + 0.5 * dt);
    last = t;
    vec3 d = densities(max(0.0, length(q) - ${GROUND}.0));
    vec3 ext = extinction(d);
    vec3 step = exp(-ext * dt);
    vec3 light = toSun(q);
    // Light that was scattered more than once reaches every direction about equally.
    vec3 scatter = light * (RAYLEIGH * d.x * phaseR + MIE * d.y * phaseM)
      + spread * (RAYLEIGH * d.x + MIE * d.y) * 0.035;
    sum += through * scatter * (1.0 - step) / max(ext, 1e-9);
    through *= step;
  }
  color = vec4(sum * ${SUN}.0, 1.0);
}`;

const BACKGROUND = /* glsl */ `
in vec3 vDir;
out vec4 color;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
${GLSL_SKY}
void main() {
  vec3 dir = normalize(vDir);
  vec3 c = skyColor(dir);
  float mu = dot(dir, uSunDir);
  c += uSunColor * (smoothstep(0.999983, 0.99999, mu) * 60.0 + pow(max(mu, 0.0), 900.0) * 0.25);
  color = vec4(c, 1.0);
}`;

/** Sky colors, the light of the sun and the light of the sky, all from the same air. */
export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly target = new THREE.WebGLRenderTarget(256, 128, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    wrapS: THREE.RepeatWrapping,
  });
  private readonly table: Fullscreen;
  private readonly height = { value: 0 };
  private last = { x: 9, y: 9, z: 9, h: -1e9 };

  constructor(
    private readonly shared: Shared,
    reversed: boolean,
  ) {
    this.table = new Fullscreen(TABLE, { uSunDir: shared.uSunDir, uHeight: this.height });
    shared.uSky.value = this.target.texture;
    const g = new THREE.BufferGeometry();
    g.setDrawRange(0, 3);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: pick(shared, 'uSky', 'uSunDir', 'uSunColor'),
        vertexShader: /* glsl */ `
          out vec3 vDir;
          void main() {
            vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
            vec3 view = vec3(p.x / projectionMatrix[0][0], p.y / projectionMatrix[1][1], -1.0);
            view.xy += vec2(projectionMatrix[2][0], projectionMatrix[2][1]) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
            vDir = transpose(mat3(viewMatrix)) * view;
            gl_Position = vec4(p, ${reversed ? '0.0' : '1.0'}, 1.0);
          }`,
        fragmentShader: BACKGROUND,
        depthWrite: false,
        depthFunc: reversed ? THREE.LessEqualDepth : THREE.LessEqualDepth,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  /** Redraws the table when the sun or the height changed enough to be seen. */
  update(renderer: THREE.WebGLRenderer, height: number): boolean {
    const s = this.shared.uSunDir.value;
    const l = this.last;
    if (
      Math.abs(s.x - l.x) + Math.abs(s.y - l.y) + Math.abs(s.z - l.z) < 5e-4 &&
      Math.abs(height - l.h) < 60 + 0.05 * height
    ) {
      return false;
    }
    this.last = { x: s.x, y: s.y, z: s.z, h: height };
    this.height.value = height;
    this.table.draw(renderer, this.target);
    this.updateLight(s.y);
    return true;
  }

  /** Sun and sky light at the ground from the same air, with the path through it as a formula. */
  private updateLight(sinHeight: number): void {
    const up = Math.max(sinHeight, -0.05);
    const deg = (Math.asin(up) * 180) / Math.PI;
    const path = 1 / (Math.max(up, 0) + 0.15 * Math.max(deg + 3.885, 0.4) ** -1.253);
    const fade = Math.min(1, Math.max(0, (sinHeight + 0.01) / 0.03));
    const through = RAYLEIGH.map((r, i) =>
      Math.exp(-(r * 8000 + MIE * 1.1 * 1400 + OZONE[i]! * 15000) * path),
    );
    this.shared.uSunColor.value.fromArray(through.map((t) => t * SUN * fade * 0.32));
    const day = Math.min(1, Math.max(0.004, (sinHeight + 0.12) / 0.6)) ** 1.2;
    this.shared.uAmbientUp.value.set(0.62, 0.92, 1.45).multiplyScalar(day * 1.15);
    this.shared.uAmbientDown.value.set(0.34, 0.36, 0.36).multiplyScalar(day * 1.0);
  }
}
