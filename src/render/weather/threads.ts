import * as THREE from 'three';
import type { Geo, LocalFrame, Vec3 } from '../../sim/math/geo.ts';
import { GLSL_DEPTH } from '../glsl.ts';
import { DEPTH_KEYS, pick, type Shared } from '../shared.ts';

/** Moving air at any place, some seconds from now. */
export interface AirField {
  probe(p: Geo, ahead: number, out: Vec3): void;
}

/** Threads at a time, places along the way of each, and seconds from one place to the next. */
const MANY = 420;
const PLACES = 16;
const STEP = 2.1;
const WAY = (PLACES - 1) * STEP;
/** So many seconds of its way are seen at once. */
const LONG = 15;
/** They are found this far around the aircraft, m, and this much farther ahead than behind. */
const AROUND = 760;
const HIGH = 260;
const AHEAD = 260;
/** Closer to the ground none begins, m. */
const LOWEST = 6;
/** Ways worked out for one picture at most. */
const BUSY = 3;
/** Places looked at before one is picked: threads gather where the air rises or sinks. */
const PICKS = 5;
const SEGMENTS = 30;

const VERTEX = /* glsl */ `
in float aThread;
uniform highp sampler2D uWays;
uniform vec3 uEye;
uniform float uClock;
uniform float uPixel;
/** Threads come and go together with the dark world behind them. */
uniform float uShown;
out float vAcross;
out float vRise;
out float vShown;
out float vAway;
vec4 stop_(int k) { return texelFetch(uWays, ivec2(clamp(k, 0, ${PLACES - 1}), int(aThread)), 0); }
/** Smooth way through the places that the air has passed. */
vec4 along(float t) {
  int k = int(floor(t));
  float f = t - float(k);
  vec4 a = stop_(k - 1), b = stop_(k), c = stop_(k + 1), d = stop_(k + 2);
  return b + 0.5 * f * (c - a + f * (2.0 * a - 5.0 * b + 4.0 * c - d + f * (3.0 * (b - c) + d - a)));
}
void main() {
  gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  // The first place of the row behind the last one holds the time at which this thread began.
  float age = uClock - texelFetch(uWays, ivec2(${PLACES}, int(aThread)), 0).x;
  if (age < ${LONG.toFixed(1)} || age > ${WAY.toFixed(1)}) return;
  float t = (age - ${LONG.toFixed(1)} * (1.0 - position.x)) / ${STEP.toFixed(2)};
  vec4 here = along(t);
  vec3 p = here.xyz - uEye;
  vec3 way = along(min(t + 0.08, ${(PLACES - 1).toFixed(1)})).xyz - along(max(t - 0.08, 0.0)).xyz;
  vAway = length(p);
  vec3 side = cross(way, p);
  float size = length(side);
  if (size < 1e-5) return;
  // Always a few pixels wide: far threads stay as readable as near ones.
  float wide = max(0.05, vAway * uPixel * mix(1.5, 3.6, position.x) * (0.85 + 0.75 * smoothstep(0.4, 1.9, abs(here.w))));
  p += side / size * position.y * wide;
  vAcross = position.y;
  vRise = here.w;
  float born = smoothstep(${LONG.toFixed(1)}, ${(LONG + 2).toFixed(1)}, age) * (1.0 - smoothstep(${(WAY - 2.5).toFixed(1)}, ${WAY.toFixed(1)}, age));
  // Faint at its end, clear at its head: that tells which way it runs.
  float tail = position.x * position.x * (1.0 - smoothstep(0.985, 1.0, position.x));
  vShown = uShown * born * tail * smoothstep(14.0, 45.0, vAway) * (1.0 - smoothstep(520.0, 900.0, vAway));
  vec4 seen = viewMatrix * vec4(p, 1.0);
  vAway = -seen.z;
  gl_Position = projectionMatrix * seen;
}`;

const FRAGMENT = /* glsl */ `
in float vAcross;
in float vRise;
in float vShown;
in float vAway;
out vec4 color;
uniform sampler2D uDepth;
uniform float uExposure;
uniform float uNight;
${GLSL_DEPTH}
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  if (isCockpit(d) || (!isSky(d) && worldDepth(d) < vAway)) discard;
  float up = smoothstep(0.4, 1.9, vRise);
  float down = smoothstep(0.4, 1.9, -vRise);
  vec3 c = mix(vec3(0.50, 0.56, 0.60), vec3(1.7, 0.50, 0.03), up);
  c = mix(c, vec3(0.06, 0.52, 1.7), down);
  // A dark edge keeps them readable over white houses and over clouds.
  float r = abs(vAcross);
  float edge = fwidth(vAcross);
  float core = 1.0 - smoothstep(0.52 - edge, 0.52 + edge, r);
  float body = 1.0 - smoothstep(0.62, 1.0, r);
  float much = mix(0.55, 1.0, max(up, down));
  float a = vShown * much * max(core, 0.55 * body);
  color = vec4(c * core * (1.0 + 1.2 * uNight) / uExposure, 1.0) * a;
}`;

/**
 * The air made visible: threads that run with the wind around the aircraft, orange where it rises and blue
 * where it sinks. Each follows the way that a speck of dust would really take through the same air that
 * the wings feel. The chip only moves a window along those ways.
 */
export class Threads {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly data = new Float32Array(MANY * (PLACES + 1) * 4);
  private readonly ways: THREE.DataTexture;
  private readonly began = new Float64Array(MANY).fill(-Infinity);
  private readonly u;
  private clock = 0;
  private next = 0;
  private readonly wind: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(shared: Shared, depth: { value: THREE.Texture | null }) {
    this.ways = new THREE.DataTexture(
      this.data,
      PLACES + 1,
      MANY,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    this.ways.needsUpdate = true;
    for (let k = 0; k < MANY; k++) this.data[this.row(k) + PLACES * 4] = -1e6;
    this.u = {
      uWays: { value: this.ways },
      uEye: { value: new THREE.Vector3() },
      uClock: { value: 0 },
      uPixel: { value: 0.001 },
      uShown: { value: 0 },
      uDepth: depth,
    };
    const g = new THREE.InstancedBufferGeometry();
    const points = Array.from({ length: SEGMENTS + 1 }, (_, k) => [
      ...[k / SEGMENTS, -1, 0],
      ...[k / SEGMENTS, 1, 0],
    ]).flat();
    const index = Array.from({ length: SEGMENTS }, (_, k) =>
      [0, 1, 2, 2, 1, 3].map((c) => 2 * k + c),
    ).flat();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    g.setIndex(index);
    const numbers = Float32Array.from({ length: MANY }, (_, k) => k);
    g.setAttribute('aThread', new THREE.InstancedBufferAttribute(numbers, 1));
    g.instanceCount = MANY;
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: { ...pick(shared, 'uExposure', 'uNight', ...DEPTH_KEYS), ...this.u },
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

  private row(k: number): number {
    return k * (PLACES + 1) * 4;
  }

  /** The origin of the local axes has moved. */
  shift(by: Vec3): void {
    for (let k = 0; k < MANY; k++) {
      for (let n = 0, i = this.row(k); n < PLACES; n++, i += 4) {
        this.data[i]! -= by.x;
        this.data[i + 1]! -= by.y;
        this.data[i + 2]! -= by.z;
      }
    }
    this.ways.needsUpdate = true;
  }

  /**
   * `eye` and `craft` in the local frame; `going` is the way that the aircraft takes, any length. Without a
   * field no new threads begin; they are gone once `shown` is 0.
   */
  update(
    field: AirField | null,
    frame: LocalFrame,
    eye: THREE.Vector3,
    craft: Vec3,
    going: { x: number; z: number },
    ground: (p: Geo) => number,
    dt: number,
    pixel: number,
    shown: number,
  ): void {
    if (!field && shown <= 0) {
      if (this.mesh.visible) this.clear();
      return;
    }
    const { u, began, data } = this;
    const first = !this.mesh.visible;
    this.mesh.visible = true;
    this.clock += dt;
    u.uClock.value = this.clock;
    u.uEye.value.copy(eye);
    u.uPixel.value = pixel;
    u.uShown.value = shown;
    if (!field) return;
    const speed = Math.hypot(going.x, going.z);
    const lead = speed > 15 ? AHEAD / speed : 0;
    const [mx, mz] = [craft.x + going.x * lead, craft.z + going.z * lead];
    let done = 0;
    // Most are fine: each picture looks at a part of them and gives new ways to those that are over.
    const busy = this.clock < 2 ? 3 * BUSY : BUSY;
    for (let n = 0; n < MANY / 4 && done < busy; n++) {
      const k = this.next;
      this.next = (k + 1) % MANY;
      const age = this.clock - began[k]!;
      const at = this.row(k) + 4 * Math.min(PLACES - 1, Math.max(0, Math.floor(age / STEP)));
      const far = Math.hypot(data[at]! - mx, data[at + 2]! - mz) > AROUND * 1.25;
      if (age < WAY && !far) continue;
      let [p, most] = [{ x: 0, y: 0, z: 0 }, -1];
      for (let m = 0; m < (k % 2 ? PICKS : 1); m++) {
        const a = 2 * Math.PI * Math.random();
        // Denser close by.
        const r = AROUND * Math.random() ** 0.62;
        const up = (Math.random() + Math.random() - 1) * HIGH;
        const q = { x: mx + r * Math.cos(a), y: craft.y + up, z: mz + r * Math.sin(a) };
        field.probe(frame.toGeo(q), 0, this.wind);
        const rise = Math.abs(this.wind.y);
        if (rise > most) [p, most] = [q, rise];
      }
      this.follow(field, frame, p, ground, k);
      // In the beginning they are of all ages, later each begins to grow at once.
      began[k] =
        this.clock - LONG - (first || this.clock < 2 ? Math.random() * (WAY - LONG - 4) : 0);
      data[this.row(k) + PLACES * 4] = began[k]!;
      done++;
    }
    if (done) this.ways.needsUpdate = true;
  }

  /** Goes with the air from a place in both directions of time, so that the thread passes it when it is seen. */
  private follow(
    field: AirField,
    frame: LocalFrame,
    from: Vec3,
    ground: (p: Geo) => number,
    k: number,
  ): void {
    const { data, wind } = this;
    const p = { ...from };
    const start = frame.toGeo(p);
    const least = ground(start) + LOWEST;
    // Below the ground there is no air: such a thread begins a little above it.
    if (start.height < least) p.y += least - start.height + Math.random() * 60;
    for (let n = 0, i = this.row(k); n < PLACES; n++, i += 4) {
      const g = frame.toGeo(p);
      field.probe(g, n * STEP - LONG, wind);
      data[i] = p.x;
      data[i + 1] = p.y;
      data[i + 2] = p.z;
      data[i + 3] = wind.y;
      p.x += wind.x * STEP;
      p.y += Math.max(wind.y * STEP, ground(g) + 2 - g.height);
      p.z += wind.z * STEP;
    }
  }

  private clear(): void {
    this.mesh.visible = false;
    this.began.fill(-Infinity);
    for (let k = 0; k < MANY; k++) this.data[this.row(k) + PLACES * 4] = -1e6;
    this.ways.needsUpdate = true;
    this.clock = 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.ways.dispose();
  }
}
