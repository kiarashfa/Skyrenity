import * as THREE from 'three';
import type { Vec3 } from '../sim/math/geo.ts';
import {
  Atmosphere,
  GROUND,
  MIST_TALL,
  MIST_WHITE,
  mistFor,
  OZONE,
  PASS_TALL,
  PASS_WIDE,
  RAYLEIGH,
  RAYLEIGH_TALL,
  type Rgb,
  TOP,
  TURNS_TALL,
  TURNS_WIDE,
} from '../world/atmosphere.ts';
import { Fullscreen } from './fullscreen.ts';
import { GLSL_SKY } from './glsl.ts';
import { moonFace } from './moon.ts';
import { pick, type Shared } from './shared.ts';

/** Light of the sun above the air, in scene units. */
const SUN = 20;
/** Light of the full moon against the sun. */
const MOON = 2.1e-6;
/** From 0 at `a` to 1 at `b`, softly. */
const step = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The sky is never quite black: the air glows a little, and far lamps shine on it. */
const NIGHT: Rgb = [0.9e-7, 1.15e-7, 1.6e-7];
/** What the air over a large town adds to that. */
const TOWN: Rgb = [1.35e-6, 0.95e-6, 0.65e-6];
/** Light that clouds and bright things around send into the shade, as share of the sunlight. */
const FILL = 0.1;
/** Mean brightness of a view over land and sea at noon, as the final picture measures it. */
const KEY = 0.2;
/** Below this sine of its height the sun gives no light anywhere we fly, and the moon takes over. */
const HANDOVER = -0.052;
/** Clouds are lit where they are; the sun sets later for them. */
const CLOUD_HEIGHT = 1800;

const TABLE = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform sampler2D uPass;
uniform sampler2D uTurns;
uniform vec3 uSunAt;
uniform vec3 uMoonAt;
/** Strength of sun and moon above the air, for eyes that are used to the hour. */
uniform vec2 uPower;
uniform vec3 uGlowing;
uniform float uHeight;
uniform float uMist;
const float GROUND = ${GROUND}.0;
const float TOP = ${TOP}.0;
const vec3 RAYLEIGH = vec3(${RAYLEIGH.join(',')});
const vec3 OZONE = vec3(${OZONE.join(',')});
vec2 cells(vec2 uv, vec2 size) { return (clamp(uv, 0.0, 1.0) * (size - 1.0) + 0.5) / size; }
float exitTop(float r, float mu) { return -r * mu + sqrt(max(0.0, r * r * (mu * mu - 1.0) + TOP * TOP)); }
vec3 sunlight(float r, float mu) {
  float edge = -sqrt(max(0.0, 1.0 - (GROUND / r) * (GROUND / r)));
  float lit = smoothstep(-0.00465, 0.00465, mu - edge);
  if (lit <= 0.0) return vec3(0.0);
  float h = sqrt(TOP * TOP - GROUND * GROUND);
  float rho = sqrt(max(0.0, r * r - GROUND * GROUND));
  float least = TOP - r;
  float x = (exitTop(r, mu) - least) / max(1.0, rho + h - least);
  return textureLod(uPass, cells(vec2(x, rho / h), vec2(${PASS_WIDE}.0, ${PASS_TALL}.0)), 0.0).rgb * lit;
}
vec3 turns(float r, float mu) {
  float y = sqrt(clamp((r - GROUND) / (TOP - GROUND), 0.0, 1.0));
  float x = 0.5 + 0.5 * sign(mu) * sqrt(abs(mu));
  return textureLod(uTurns, cells(vec2(x, y), vec2(${TURNS_WIDE}.0, ${TURNS_TALL}.0)), 0.0).rgb;
}
/** What light from one source adds at a place, before it travels to the eye. */
vec3 toward(vec3 q, float r, vec3 from, vec2 phase, vec3 air, float mist) {
  float mu = dot(q, from) / r;
  return sunlight(r, mu) * (air * phase.x + mist * phase.y) + turns(r, mu) * (air + mist);
}
vec2 phases(float nu) {
  const float g = 0.78;
  return vec2(0.0596831 * (1.0 + nu * nu), 0.0795775 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * nu, 1.5));
}
void main() {
  float e = vUv.y * 2.0 - 1.0;
  e = sign(e) * e * e * 1.5707963;
  float a = (vUv.x - 0.5) * 6.2831853;
  vec3 dir = vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
  float r = GROUND + max(uHeight, 50.0);
  float mu = dir.y;
  float down = r * r * (mu * mu - 1.0) + GROUND * GROUND;
  float len = mu < 0.0 && down > 0.0 ? -r * mu - sqrt(down) : exitTop(r, mu);
  vec2 sunPhase = phases(dot(dir, uSunAt));
  vec2 moonPhase = phases(dot(dir, uMoonAt));
  vec3 left = vec3(1.0);
  vec3 sum = vec3(0.0);
  float last = 0.0;
  for (int i = 0; i < 30; i++) {
    float t = pow((float(i) + 1.0) / 30.0, 2.0) * len;
    float dt = t - last;
    float at = last + 0.5 * dt;
    last = t;
    float qr = sqrt(r * r + at * at + 2.0 * r * mu * at);
    vec3 q = vec3(dir.x * at, r + mu * at, dir.z * at);
    float h = max(0.0, qr - GROUND);
    vec3 air = RAYLEIGH * exp(-h / ${RAYLEIGH_TALL}.0);
    float mist = uMist * exp(-h / ${MIST_TALL}.0);
    vec3 lost = air + mist + OZONE * max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
    vec3 step_ = exp(-lost * dt);
    vec3 got = vec3(0.0);
    if (uPower.x > 0.0) got += toward(q, qr, uSunAt, sunPhase, air, mist * ${MIST_WHITE}) * uPower.x;
    if (uPower.y > 0.0) got += toward(q, qr, uMoonAt, moonPhase, air, mist * ${MIST_WHITE}) * uPower.y;
    sum += left * got * (1.0 - step_) / max(lost, 1e-12);
    left *= step_;
  }
  // The glow of the night grows toward the horizon, where the way through the air is longer.
  sum += uGlowing * (1.0 + 1.6 * exp(-abs(e) * 7.0));
  color = vec4(sum, 1.0);
}`;

const BACKGROUND = /* glsl */ `
in vec3 vDir;
out vec4 color;
uniform vec3 uTrueSun;
uniform vec3 uMoonDir;
uniform vec3 uDisk;
uniform vec3 uMoonDisk;
uniform vec3 uPole;
uniform float uDark;
uniform float uHalo;
uniform mat3 uToStars;
uniform sampler2D uMoonFace;
uniform sampler2D uNoise;
${GLSL_SKY}
const float MOON_HALF = 0.0052;
void main() {
  vec3 dir = normalize(vDir);
  vec3 c = skyColor(dir);
  float mu = dot(dir, uTrueSun);
  c += uDisk * (smoothstep(0.999983, 0.99999, mu) * 60.0 + pow(max(mu, 0.0), 900.0) * 0.25);
  if (uDark > 0.0) {
    // The band of the Milky Way, from its pole and its middle.
    vec3 s = uToStars * dir;
    float off = dot(s, vec3(-0.8677, -0.1981, 0.4560));
    float core = 0.5 + 0.5 * dot(s, vec3(-0.0548, -0.8734, -0.4838));
    vec2 at = vec2(atan(s.y, s.x), s.z);
    float cloudy = texture(uNoise, at * vec2(0.55, 0.9)).r * 0.6 + texture(uNoise, at * vec2(1.9, 3.1)).g * 0.4;
    float lane = smoothstep(0.03, 0.13, abs(off + (cloudy - 0.5) * 0.16));
    float band = exp(-off * off * 26.0) * (0.25 + 0.75 * core * core) * (0.35 + 1.1 * cloudy) * mix(0.45, 1.0, lane);
    c += vec3(0.80, 0.88, 1.0) * band * uDark * smoothstep(0.0, 0.25, dir.y);
  }
  float near = dot(dir, uMoonDir);
  if (near > 0.9) {
    float glow = pow(near, 2600.0) * 0.045 + pow(near, 220.0) * 0.006;
    c += uMoonDisk * glow * uHalo;
    if (near > 0.99997) {
      vec3 right = normalize(cross(uPole, uMoonDir));
      vec2 p = vec2(dot(dir, right), dot(dir, cross(uMoonDir, right))) / MOON_HALF;
      float rr = dot(p, p);
      vec3 n = right * p.x + cross(uMoonDir, right) * p.y - uMoonDir * sqrt(max(0.0, 1.0 - rr));
      // The edge of the light is sharp; the full moon looks flat, not like a ball.
      float lit = smoothstep(-0.02, 0.16, dot(n, uTrueSun)) + 0.004;
      float face = textureLod(uMoonFace, p * 0.5 + 0.5, 0.0).r;
      c += uMoonDisk * lit * face * (1.0 - smoothstep(0.92, 1.04, sqrt(rr)));
    }
  }
  color = vec4(c, 1.0);
}`;

/** What stands on the sky, as directions in the axes of the place. */
export interface Heavens {
  sun: Vec3;
  moon: Vec3;
  /** Light of the moon against the full moon. */
  moonShare: number;
  /** From the grid of the stars to local axes, row by row. */
  stars: readonly number[];
}

const Y = (c: Readonly<Rgb>): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * How bright a scene looks when the eye is used to it, for light against a clear noon: every hour stays
 * darker than the one before, but far less than the light itself falls.
 */
export function looksAt(level: number): number {
  const l = Math.min(1, level);
  return l > 0.05 ? l ** 0.46 : 0.252 * (l / 0.05) ** 0.137;
}

/** Sky colors, the light of sun, moon and sky, all from the same air. */
export class Sky {
  readonly mesh: THREE.Mesh;
  readonly starsToLocal = new THREE.Matrix3();
  private readonly target = new THREE.WebGLRenderTarget(256, 128, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    wrapS: THREE.RepeatWrapping,
  });
  private readonly table: Fullscreen;
  private readonly u = {
    uPass: { value: null as THREE.Texture | null },
    uTurns: { value: null as THREE.Texture | null },
    uSunAt: { value: new THREE.Vector3(0, 1, 0) },
    uMoonAt: { value: new THREE.Vector3(0, -1, 0) },
    uPower: { value: new THREE.Vector2() },
    uGlowing: { value: new THREE.Vector3() },
    uHeight: { value: 0 },
    uMist: { value: 0 },
    uDisk: { value: new THREE.Vector3() },
    uMoonDisk: { value: new THREE.Vector3() },
    uPole: { value: new THREE.Vector3(0, 1, 0) },
    uDark: { value: 0 },
    uHalo: { value: 0 },
    uToStars: { value: new THREE.Matrix3() },
    uMoonFace: { value: moonFace() },
  };
  private air!: Atmosphere;
  /** Light of a clear noon on level ground. */
  private noon = 1;
  private share = 0;
  /** What the clouds do to the light: share of the sky that they shut, and heights of the low ones. */
  private readonly clouds = { shut: 0, base: 1000, top: 3500, middle: 0, middleM: 4600 };
  private last = { sun: new THREE.Vector3(9, 9, 9), moon: new THREE.Vector3(), h: -1e9 };

  constructor(
    private readonly shared: Shared,
    reversed: boolean,
  ) {
    const { u } = this;
    this.table = new Fullscreen(TABLE, u);
    this.setAir(140);
    shared.uSky.value = this.target.texture;
    const g = new THREE.BufferGeometry();
    g.setDrawRange(0, 3);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: { ...pick(shared, 'uSky', 'uGray', 'uNoise', 'uTrueSun', 'uMoonDir'), ...u },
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
        depthFunc: THREE.LessEqualDepth,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  /** How far one sees through the air at sea level, km. Takes about 70 ms. */
  setAir(seeKm: number): void {
    this.air = new Atmosphere(mistFor(seeKm));
    const { u, air } = this;
    const table = (data: Float32Array, wide: number, tall: number) => {
      const half = Uint16Array.from(data, (v) => THREE.DataUtils.toHalfFloat(v));
      const t = new THREE.DataTexture(half, wide, tall, THREE.RGBAFormat, THREE.HalfFloatType);
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      return t;
    };
    u.uPass.value?.dispose();
    u.uTurns.value?.dispose();
    u.uPass.value = table(air.pass, PASS_WIDE, PASS_TALL);
    u.uTurns.value = table(air.turns, TURNS_WIDE, TURNS_TALL);
    u.uMist.value = air.mist;
    this.shared.uHaze.value.x = air.mist;
    this.shared.uHaze.value.y = MIST_TALL;
    this.shared.uHazeTint.value.fromArray(RAYLEIGH as Rgb);
    this.noon = Y(air.skyLight(0, 0.95)) + Y(air.sunlight(0, 0.95)) * 0.95;
    this.last.h = -1e9;
  }

  /** Light of the sky without lightning. */
  private readonly plain = { up: new THREE.Vector3(), gray: new THREE.Vector3() };

  /** Lightning adds to the light of the sky for a moment. */
  flash(light: number): void {
    const { uAmbientUp, uGray } = this.shared;
    const add = new THREE.Vector3(0.72, 0.82, 1.15).multiplyScalar(light);
    uAmbientUp.value.copy(this.plain.up).add(add);
    const g = add.multiplyScalar(0.8).add(this.plain.gray);
    uGray.value.set(g.x, g.y, g.z, uGray.value.w);
  }

  /** What the mist of clear weather takes from light in one meter. */
  get mist(): number {
    return this.air.mist;
  }

  /** Places sun, moon and stars. The light follows with the next `update`. */
  set(h: Heavens): void {
    const { shared, u } = this;
    shared.uTrueSun.value.set(h.sun.x, h.sun.y, h.sun.z).normalize();
    shared.uMoonDir.value.set(h.moon.x, h.moon.y, h.moon.z).normalize();
    this.share = h.moonShare;
    const s = h.stars as [number, number, number, number, number, number, number, number, number];
    // Turned around: from local axes to the grid of the stars.
    this.starsToLocal.set(...s);
    u.uToStars.value.copy(this.starsToLocal).transpose();
    u.uPole.value.set(s[2], s[5], s[8]);
    const moonUp = shared.uMoonDir.value.y > -0.02;
    const byMoon = shared.uTrueSun.value.y < HANDOVER && moonUp;
    shared.uSunDir.value.copy(byMoon ? shared.uMoonDir.value : shared.uTrueSun.value);
  }

  setClouds(shut: number, base: number, top: number, middle: number, middleM: number): void {
    if (Math.abs(shut - this.clouds.shut) > 0.004) this.last.h = -1e9;
    else shut = this.clouds.shut;
    Object.assign(this.clouds, { shut, base, top, middle, middleM });
  }

  /** How much light of towns the air around holds, 0 to about 1. */
  private town = 0;
  setTown(share: number): void {
    if (Math.abs(share - this.town) < 0.015 && (share > 0 || !this.town)) return;
    this.town = share;
    this.last.h = -1e9;
  }

  /** Redraws the table when sun, moon or height changed enough to be seen. */
  update(renderer: THREE.WebGLRenderer, height: number): boolean {
    const { shared, last } = this;
    shared.uHaze.value.z = Math.exp(-height / MIST_TALL);
    shared.uHaze.value.w = Math.exp(-height / RAYLEIGH_TALL);
    const [sun, moon] = [shared.uTrueSun.value, shared.uMoonDir.value];
    // Around sunset the light changes with every tenth of a degree.
    const step = Math.abs(sun.y) < 0.35 ? 1.5e-4 : 5e-4;
    if (
      sun.distanceTo(last.sun) < step &&
      (sun.y > HANDOVER || moon.distanceTo(last.moon) < 1e-3) &&
      Math.abs(height - last.h) < 60 + 0.05 * height
    ) {
      return false;
    }
    last.sun.copy(sun);
    last.moon.copy(moon);
    last.h = height;
    this.light(height);
    this.table.draw(renderer, this.target);
    return true;
  }

  /** Light of sun, moon and sky at the ground, at the aircraft and at the clouds. */
  private light(height: number): void {
    const { shared, u, air } = this;
    const [sun, moon] = [shared.uTrueSun.value, shared.uMoonDir.value];
    const byMoon = shared.uSunDir.value.y !== sun.y;
    const sky = air.skyLight(0, sun.y).map((v) => v * SUN) as Rgb;
    // While the sun is up the light of the moon does not count.
    const moonPower = sun.y < 0 && moon.y > -0.2 ? SUN * MOON * this.share : 0;
    if (moonPower) air.skyLight(0, moon.y).forEach((v, c) => (sky[c]! += v * moonPower));
    const dark = NIGHT.map((v, c) => v + TOWN[c]! * this.town * (1 + 2 * this.clouds.shut)) as Rgb;
    dark.forEach((v, c) => (sky[c]! += v * Math.PI));
    const key = byMoon ? moon : sun;
    const power = byMoon ? moonPower : SUN;
    const direct = (h: number) => air.sunlight(h, key.y).map((v) => v * power) as Rgb;
    const ground = direct(0);
    const { shut, base, top, middle, middleM } = this.clouds;
    // The middle layer keeps the sun from everything below it.
    const veil = 1 - 0.94 * middle ** 1.6;
    const open = (Y(ground) * Math.max(0, key.y) + Y(sky)) / (this.noon * SUN);
    // Under a closed sky about a fifth of the light arrives.
    const level = open * (1 - 0.78 * shut * shut);

    // The eye opens in two steps: the light is brought near the usual range before anything is drawn,
    // since the picture holds no very small numbers; the rest follows at the very end.
    const day = Math.max(0, Math.min(1, (sun.y + 0.1) / 0.6));
    const late = 0.3 + 2.2 * (1 - day) ** 3;
    shared.uExposure.value = late;
    const eye = (looksAt(level) / Math.min(1, level)) * (0.3 / late);
    shared.uEye.value = eye;
    shared.uKey.value = KEY * looksAt(level) ** 0.75;
    shared.uNight.value = Math.max(0, Math.min(1, (0.02 - sun.y) / 0.16));

    // Light on a surface, and what a white one sends back: the share of one direction is 1 / pi.
    const out = eye / Math.PI;
    const clouds = direct(CLOUD_HEIGHT);
    shared.uSunHigh.value.fromArray(direct(9000)).multiplyScalar(out);
    const beside = Math.max(0, Math.min(1, (height - middleM + 60) / 120));
    shared.uSunColor.value.fromArray(ground).multiplyScalar(out * veil);
    shared.uSunHere.value
      .fromArray(direct(height))
      .multiplyScalar(out * (veil + (1 - veil) * beside));
    shared.uSunCloud.value.fromArray(clouds).multiplyScalar(out * veil);
    const up = shared.uAmbientUp.value;
    const steep = Math.max(0, key.y) + 0.06;
    const fill = FILL * (0.5 + 1.4 * shut);
    up.fromArray(
      sky.map((v, c) => v * (1 - 0.7 * shut) + clouds[c]! * steep * fill),
    ).multiplyScalar(out);
    // Below a closed sky the far distance is gray like the clouds, not blue.
    const below = Math.max(0, Math.min(1, (top - height) / Math.max(1, top - base)));
    // Light that has come through a thick deck has lost its colors.
    const pale = Y(up.toArray() as Rgb);
    up.lerp(new THREE.Vector3(0.96, 1, 1.09).multiplyScalar(pale), 0.85 * shut * shut);
    this.plain.up.copy(up);
    this.plain.gray.copy(up).multiplyScalar(0.9);
    // From about 1 degree below the horizon on the low air is in the shadow, until night has the same dark everywhere.
    const deg = (Math.asin(sun.y) * 180) / Math.PI;
    const share = step(-1, -7, deg) * (1 - step(-14, -19, deg));
    shared.uLowAir.value.set(up.x * 1.6, up.y * 1.6, up.z * 1.6, share * 0.8);
    const g = this.plain.gray;
    shared.uGray.value.set(g.x, g.y, g.z, shut ** 2 * below);
    shared.uAmbientDown.value
      .copy(shared.uSunColor.value)
      .multiplyScalar(Math.max(0, key.y))
      .add(up)
      .multiply(new THREE.Vector3(0.054, 0.062, 0.066));

    u.uSunAt.value.copy(sun);
    u.uMoonAt.value.copy(moon);
    u.uPower.value.set(sun.y > -0.35 ? SUN * eye : 0, moonPower * eye);
    u.uGlowing.value.fromArray(dark).multiplyScalar(eye);
    u.uHeight.value = height;
    u.uDisk.value.fromArray(air.sunlight(height, sun.y)).multiplyScalar(Math.min(SUN * out, 60));
    // Pale by day; at night as bright as the eye bears while it still sees the dark plains.
    const face = Math.min(SUN * out * 0.17, 1.1);
    u.uMoonDisk.value.fromArray(air.sunlight(height, moon.y)).multiplyScalar(face);
    u.uHalo.value = 1.6 * Math.sqrt(this.share);
    u.uDark.value = 2.8e-7 * eye;
  }

  dispose(): void {
    const { u } = this;
    for (const t of [u.uPass, u.uTurns, u.uMoonFace]) t.value?.dispose();
    this.target.dispose();
    this.table.dispose();
  }
}
