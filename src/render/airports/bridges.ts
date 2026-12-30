import * as THREE from 'three';
import { DEG } from '../../sim/math/geo.ts';
import type { ParkedKind } from '../../world/airfields.ts';
import {
  between,
  type Bridge,
  BUILT,
  dockedAt,
  doorOf,
  FLOOR,
  planBridges,
  type Pose,
  RAISED,
  shareAt,
} from '../../world/bridges.ts';
import type { Gate, TerminalField } from '../../world/terminals.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { castMaterial } from '../scene-shadow.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_ON_APRON } from './shaders.ts';

/** Who stands at a gate: a number in the file of the airport or a kind of aircraft, and when it came and goes. */
export interface Visit {
  craft: number;
  kind: number;
  came: number;
  goes: number;
}

/** Up to this way a bridge is drawn with all its details, and at all, m. */
const DETAIL = 95;
const SEEN = 2600;
const EARTH = 6.371e6;

const VERTEX = /* glsl */ `
in vec4 aColor;
/** Foot of the rotunda, and compass direction of the tunnel, rad. */
in vec4 aFoot;
/** Length to the pivot of the cabin, how much higher that is than the rotunda, turn of the cabin; 1 while it moves. */
in vec4 aPose;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vNormal;
out vec3 vAt;
out vec4 vColor;
out vec2 vLand;
flat out float vMoves;
const float BUILT = ${BUILT.toFixed(2)};
/** Length at which the outer tunnel covers the inner one: shorter bridges are smaller. */
const float SHUT = 16.9;
void main() {
  int part = int(aColor.a + 0.5) / 16;
  float small = min(aPose.x / SHUT, 1.0);
  float out_ = max(aPose.x, SHUT) - BUILT;
  vec3 p = position;
  vec3 n = normalize(normal);
  float lift = ${RAISED.toFixed(2)};
  if (part == 0) p.y += lift * smoothstep(0.3, 2.9, p.y);
  else if (part == 1) p.z *= small;
  else if (part == 2) p.z = (p.z + out_) * small;
  else if (part == 4) p.z += (21.6 + out_) * small - 21.6;
  else {
    vec2 c = vec2(cos(aPose.z), sin(aPose.z));
    vec2 q = vec2(p.x, p.z - BUILT);
    p.xz = vec2(q.y * c.y + q.x * c.x, q.y * c.x - q.x * c.y + aPose.x);
    n.xz = vec2(n.z * c.y + n.x * c.x, n.z * c.x - n.x * c.y);
  }
  if (part > 0) {
    // The tunnel slopes evenly; legs and stairs reach down to the ground.
    lift += aPose.y * clamp(p.z / aPose.x, 0.0, 1.0);
    p.y += part == 4 ? lift * smoothstep(0.9, 2.3, p.y) : part == 2 ? lift * smoothstep(0.2, 2.6, p.y) : lift;
  }
  vec3 ahead = vec3(sin(aFoot.w), 0.0, -cos(aFoot.w));
  vec3 left = vec3(-cos(aFoot.w), 0.0, -sin(aFoot.w));
  mat3 own = mat3(left, vec3(0.0, 1.0, 0.0), ahead);
  vPos = (modelMatrix * vec4(aFoot.xyz + own * p, 1.0)).xyz;
  vNormal = mat3(modelMatrix) * (own * n);
  vAt = vec3(p.x, position.y, p.z);
  vColor = vec4(pow(aColor.rgb / 255.0, vec3(2.2)), mod(aColor.a + 0.5, 16.0));
  vMoves = aPose.w;
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

const FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec3 vAt;
in vec4 vColor;
in vec2 vLand;
flat in float vMoves;
out vec4 color;
uniform sampler2D uNoise;
uniform float uTime;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_ON_APRON}
void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  int kind = int(vColor.a);
  vec3 base = vColor.rgb;
  float gloss = 0.04;
  vec3 glow = vec3(0.0);
  float lit = uWindows.z;
  if (kind == 1) {
    gloss = 0.08;
    // The corridor behind the panes is lit at night.
    float high = smoothstep(3.9, 5.7, vAt.y);
    float lamp = 0.65 + 0.35 * cos(vAt.z * 1.96);
    glow = mix(vec3(0.55, 0.36, 0.20), vec3(1.0, 0.78, 0.50), high) * lit * (0.05 + 0.34 * high * lamp);
  } else if (kind == 2) {
    // Ribbed sheet metal, with streaks that the rain has left.
    float w = fwidth(vAt.z) * 3.2;
    float rib = abs(fract(vAt.z * 3.2) - 0.5);
    base *= mix(0.80 + 0.30 * smoothstep(0.05, 0.28, rib), 0.95, smoothstep(0.2, 0.7, w));
    float streak = texture(uNoise, vec2(vAt.z * 0.33 + vAt.x, vAt.y * 0.035)).x;
    base *= 1.0 - 0.26 * smoothstep(0.42, 0.75, streak);
  } else if (kind == 3) glow = base * (0.05 + 2.4 * lit);
  else if (kind == 4) glow = base * vMoves * 3.0 * smoothstep(0.75, 0.95, sin(uTime * 6.5));
  else if (kind == 5) glow = base * vec3(1.0, 0.88, 0.70) * (0.05 * uAmbientUp + 0.55 * lit);
  base = inWeather(base, n.y);
  color = vec4(onApron(base, n, dir, gloss, vAt.y, vLand) + glow, 1.0);
}`;

interface Level {
  attributes: Record<string, THREE.BufferAttribute>;
  faces: THREE.BufferAttribute;
}

/** Reads the model, see scripts/pipeline/bridge.mjs. */
function readLevels(data: ArrayBuffer): Level[] {
  const size = new DataView(data).getUint32(0, true);
  const { levels } = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size))) as {
    levels: { corners: number; faces: number }[];
  };
  let from = 4 + size;
  const take = (bytes: number) => (from += bytes) - bytes;
  return levels.map(({ corners: n, faces }) => ({
    attributes: {
      position: new THREE.BufferAttribute(new Float32Array(data, take(12 * n), 3 * n), 3),
      normal: new THREE.BufferAttribute(new Int8Array(data, take(4 * n), 4 * n), 4, true),
      aColor: new THREE.BufferAttribute(new Uint8Array(data, take(4 * n), 4 * n), 4),
    },
    faces: new THREE.BufferAttribute(new Uint32Array(data, take(4 * faces), faces), 1),
  }));
}

/** All bridges of one airport. */
export interface Fleet {
  meshes: THREE.Mesh<THREE.InstancedBufferGeometry>[];
  plans: readonly Bridge[];
  gates: ReadonlyMap<number, Gate>;
  heading: number;
  /** Something has moved since the shadows were drawn. */
  stirred: boolean;
}

/** The jet bridges of the airports: they come to the door of an aircraft and pull back before it leaves. */
export class Bridges {
  readonly material: THREE.ShaderMaterial;
  readonly cast: THREE.ShaderMaterial;
  private levels: Level[] | null = null;
  private readonly fields = new Map<string, { field: TerminalField; gates: readonly Gate[] }>();

  constructor(uniforms: Record<string, THREE.IUniform>) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms,
      side: THREE.DoubleSide,
    });
    this.cast = castMaterial(VERTEX, uniforms);
  }

  use(field: TerminalField, gates: readonly Gate[], model: ArrayBuffer): void {
    this.levels ??= readLevels(model);
    this.fields.set(field.ident, { field, gates });
  }

  of(ident: string): Fleet | null {
    const found = this.fields.get(ident);
    const { levels } = this;
    if (!found || !levels) return null;
    const plans = planBridges(found.field.bridges, found.gates);
    const meshes = levels.map(({ attributes, faces }) => {
      const g = new THREE.InstancedBufferGeometry();
      for (const [name, a] of Object.entries(attributes)) g.setAttribute(name, a);
      g.setIndex(faces);
      for (const name of ['aFoot', 'aPose']) {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(4 * plans.length), 4);
        g.setAttribute(name, a.setUsage(THREE.DynamicDrawUsage));
      }
      g.instanceCount = 0;
      const mesh = new THREE.Mesh(g, this.material);
      mesh.frustumCulled = false;
      mesh.userData['cast'] = this.cast;
      return mesh;
    });
    const gates = new Map(found.gates.map((g) => [g.stand, g]));
    return { meshes, plans, gates, heading: found.field.at[2] * DEG, stirred: true };
  }

  /**
   * Puts every bridge where it is at this time. `eye` is the camera in the space of what stands on the
   * airport, `kindOf` tells the type of an aircraft of the airport's file.
   */
  place(
    f: Fleet,
    eye: THREE.Vector3,
    time: number,
    visits: ReadonlyMap<number, Visit> | null,
    kinds: readonly ParkedKind[],
    kindOf: (craft: number) => number | undefined,
  ): void {
    const counts = f.meshes.map(() => 0);
    const [sin, cos] = [Math.sin(f.heading), Math.cos(f.heading)];
    f.plans.forEach((b) => {
      const east = b.x * sin - b.y * cos;
      const south = -(b.x * cos + b.y * sin);
      const way = Math.hypot(east - eye.x, b.ground - eye.y, south - eye.z);
      if (way > SEEN) return;
      const { pose, moves } = this.now(f, b, time, visits, kinds, kindOf);
      if (moves) f.stirred = true;
      const level = way < DETAIL ? 0 : 1;
      const g = f.meshes[level]!.geometry;
      const k = counts[level]!++;
      const down = (b.x * b.x + b.y * b.y) / (2 * EARTH);
      (g.getAttribute('aFoot') as THREE.InstancedBufferAttribute).setXYZW(
        ...([k, east, b.ground - down, south, f.heading - pose.turn] as const),
      );
      (g.getAttribute('aPose') as THREE.InstancedBufferAttribute).setXYZW(
        ...([k, pose.long, pose.rise, pose.cabin, moves ? 1 : 0] as const),
      );
    });
    f.meshes.forEach(({ geometry: g }, level) => {
      g.instanceCount = counts[level]!;
      for (const name of ['aFoot', 'aPose']) g.getAttribute(name).needsUpdate = true;
    });
  }

  private now(
    f: Fleet,
    b: Bridge,
    time: number,
    visits: ReadonlyMap<number, Visit> | null,
    kinds: readonly ParkedKind[],
    kindOf: (craft: number) => number | undefined,
  ): { pose: Pose; moves: boolean } {
    const still = { pose: b.idle, moves: false };
    const gate = f.gates.get(b.stand);
    if (!gate) return still;
    // Without traffic everybody stays where the file has put them.
    const visit = visits
      ? visits.get(b.stand)
      : gate.craft >= 0
        ? { craft: gate.craft, kind: -1, came: -Infinity, goes: Infinity }
        : undefined;
    if (!visit) return still;
    const kind = kinds[visit.craft >= 0 ? (kindOf(visit.craft) ?? -1) : visit.kind];
    const door = kind && doorOf(kind, gate.place, b.door);
    const docked = door && dockedAt(b, gate, door);
    if (!docked) return still;
    const share = shareAt(time, visit.came, visit.goes);
    return { pose: between(b.idle, docked, share), moves: share > 0 && share < 1 };
  }

  dispose(): void {
    this.material.dispose();
    this.cast.dispose();
  }
}

/** Height of the floor in the fixed corridors above the ground, m. */
export const CORRIDOR = FLOOR + RAISED;
