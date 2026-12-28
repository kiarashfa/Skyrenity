import * as THREE from 'three';
import { getData } from '../../platform/data.ts';
import { DEG, type LocalFrame, type Vec3 } from '../../sim/math/geo.ts';
import type { LandmarkIndex } from '../../world/tiles.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { castMaterial } from '../scene-shadow.ts';
import { layOut, passing, type Square } from '../squares.ts';
import { GLSL_TOWN, GLSL_TOWN_WALLS } from '../lamps/light.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';

/** Way at which thin parts such as the hangers of bridges are left out, m. */
const THIN = 3500;
/** A landmark is drawn up to this many times its size away. */
const SEEN = 260;

const VERTEX = /* glsl */ `
in vec4 aColor;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vAt;
out vec2 vLand;
flat out vec4 vColor;
${GLSL_TOWN}
void main() {
  vPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vAt = position;
  vColor = aColor;
  vLand = uLandEye + vPos.xz * uLandMeter;
  vTown = townAround(vPos.xz);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

const FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vAt;
in vec2 vLand;
flat in vec4 vColor;
in float vTown;
out vec4 color;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_TOWN_WALLS}
void main() {
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(n, vPos) > 0.0) n = -n;
  float dist = length(vPos);
  vec3 dir = vPos / dist;
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos) * sceneShadow(vPos, n);
  vec3 c = pow(vColor.rgb / 255.0, vec3(2.2)) * 0.82;
  bool sign_ = vColor.a > 254.5;
  vec3 lit = uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * land.y;
  lit += uSunColor * max(uSunDir.y, 0.0) * sun * 0.10 * (1.0 - n.y);
  lit += townOnWalls(vTown, vAt.y, n.y) * land.y;
  // How high above the ground is not known; lamps reach the lower walls.
  lit += lampLight(vPos + vec3(n.x, 0.0, n.z) * 4.0, 2.0) * (n.y > 0.35 ? 0.15 : 0.55) + beamLight(vPos, n);
  c = inWeather(c, n.y);
  vec3 shown = c * lit;
  if (sign_) shown += c * uWindows.z * 1.3;
  // Walls of this color are glass from the ground to the roof.
  bool hall = distance(vColor.rgb, vec3(46.0, 56.0, 62.0)) < 0.5;
  if ((hall || vColor.a > 0.5) && !sign_ && abs(n.y) < 0.6) {
    // Bands of windows, one for each floor. Far away they are a mean gray.
    float high = hall ? 3.6 : vColor.a * 0.05;
    float w = max(fwidth(vAt.y) / high, 0.002);
    float f = fract(vAt.y / high);
    float band = clamp((0.29 - abs(f - 0.55)) / w + 0.5, 0.0, 1.0);
    band = mix(band, 0.58, smoothstep(0.35, 0.9, w));
    if (hall) {
      // Posts and rails between the panes.
      vec2 at = vec2(dot(vAt.xz, normalize(vec2(-n.z, n.x))) / 2.4, f);
      vec2 wide = max(fwidth(vec2(at.x, vAt.y / high)), 0.001);
      vec2 rail = clamp((0.022 - abs(fract(at + 0.5) - 0.5)) / wide + 0.5, 0.0, 1.0);
      rail *= 1.0 - smoothstep(0.1, 0.4, wide);
      band = 1.0 - max(rail.x, rail.y);
      shown = lit * 0.32;
    }
    vec3 ray = reflect(dir, n);
    float down = smoothstep(0.02, -0.14, ray.y);
    ray.y = max(ray.y, 0.0) + 0.02;
    float mirror = 0.22 + 0.7 * pow(1.0 - max(dot(-dir, n), 0.0), 5.0);
    vec3 street = vec3(hall ? 0.34 : 0.09) * (uSunColor * max(uSunDir.y, 0.0) * sun * 0.7 + uAmbientUp * 0.5);
    vec3 glass = vec3(0.03, 0.036, 0.042) * (hall ? 2.4 : 1.0) * lit + mix(skyColor(normalize(ray)), street, down) * mirror;
    if (uWindows.z > 0.0) {
      // Halls are lit as a whole, floors of towers in parts.
      float along = dot(vAt.xz, normalize(vec2(-n.z, n.x)));
      vec2 room = floor(vec2(along / 9.0, vAt.y / high));
      float luck = fract(sin(dot(room, vec2(12.9898, 78.233))) * 43758.5453);
      float many = smoothstep(0.3, 0.9, w);
      float share = hall ? 0.8 + 0.2 * f : mix(step(luck, uWindows.y * 0.9), uWindows.y * 0.7, many) * (0.6 + 0.6 * f);
      glass += mix(vec3(1.0, 0.84, 0.60), vec3(0.95, 0.97, 1.0), fract(luck * 9.0) * 0.6) * share * uWindows.z * (hall ? 0.42 : 0.7);
    }
    shown = mix(shown, glass, band);
  }
  color = vec4(shown, 1.0);
}`;

interface Landmark extends Square {
  mesh: THREE.Mesh;
  all: number;
  thick: number;
  /** Way up to which it is drawn, m. */
  seen: number;
}

/** Painted shapes without pictures: a color for each corner. */
export function markMaterial(
  shared: Shared,
  ground: Record<string, THREE.IUniform>,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { ...pick(shared, 'uSky', 'uGray', ...SHADOW_KEYS, ...LIGHT_KEYS), ...ground },
    side: THREE.DoubleSide,
  });
}

/** The same shapes for their shadows. */
export const markCast = (): THREE.ShaderMaterial =>
  castMaterial(
    'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    {},
  );

/** Bridges and buildings that everybody knows, made by scripts/pipeline/landmarks.py. */
export class Landmarks {
  readonly group = new THREE.Group();
  onDraw: () => void = () => {};
  private readonly marks: Landmark[] = [];
  private readonly material: THREE.ShaderMaterial;
  private readonly cast: THREE.ShaderMaterial;
  private frame: LocalFrame | null = null;

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    file: { index: LandmarkIndex; data: ArrayBuffer } | null,
  ) {
    this.material = markMaterial(shared, ground);
    this.cast = markCast();
    if (!file) return;
    for (const m of file.index.list) {
      const g = new THREE.BufferGeometry();
      const n = m.corners;
      const [colors, faces] = [m.at + 12 * n, m.at + 16 * n];
      const cut = (from: number, bytes: number) => file.data.slice(from, from + bytes);
      g.setAttribute('position', passing(new Float32Array(cut(m.at, 12 * n)), 3));
      g.setAttribute('aColor', passing(new Uint8Array(cut(colors, 4 * n)), 4));
      const index = new Uint32Array(cut(faces, 12 * m.triangles));
      g.setIndex(new THREE.BufferAttribute(index, 1));
      const middle = (m.low + m.high) / 2;
      const radius = Math.hypot(m.radius, (m.high - m.low) / 2);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, middle, 0), radius);
      const mesh = new THREE.Mesh(g, this.material);
      mesh.renderOrder = 11;
      mesh.userData['cast'] = this.cast;
      mesh.onBeforeRender = () => this.onDraw();
      this.group.add(mesh);
      this.marks.push({
        middle: { lat: m.lat * DEG, lon: m.lon * DEG, height: 0 },
        side: m.radius * 2,
        place: new THREE.Vector3(),
        turn: new THREE.Quaternion(),
        mesh,
        all: m.triangles * 3,
        thick: m.thick * 3,
        seen: Math.max(m.radius * 2, m.high - m.low) * SEEN,
      });
    }
  }

  /** `at` is the camera in the local frame. */
  update(frame: LocalFrame, at: Vec3): void {
    if (frame !== this.frame) {
      this.frame = frame;
      for (const m of this.marks) layOut(m, frame);
    }
    for (const m of this.marks) {
      m.mesh.position.set(m.place.x - at.x, m.place.y - at.y, m.place.z - at.z);
      m.mesh.quaternion.copy(m.turn);
      m.mesh.updateMatrixWorld();
      const way = m.mesh.position.length() - m.side / 2;
      m.mesh.visible = way < m.seen;
      m.mesh.geometry.setDrawRange(0, way < THIN ? m.all : m.thick);
    }
  }

  get later(): THREE.Material[] {
    return [this.cast];
  }

  dispose(): void {
    for (const m of this.marks) m.mesh.geometry.dispose();
    this.material.dispose();
    this.cast.dispose();
  }
}

export async function loadLandmarks(address: string, index: LandmarkIndex | undefined) {
  if (!index) return null;
  const reply = await getData(address + index.file);
  return { index, data: await reply.arrayBuffer() };
}
