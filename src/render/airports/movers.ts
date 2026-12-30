import * as THREE from 'three';
import type { ParkedKind } from '../../world/airfields.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT } from '../glsl.ts';
import { GLSL_SPARK, SPARK_FRAGMENT } from '../lamps/spark.ts';
import { shadeMaterial, shadeShape } from '../life/shade.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';

/** A moving aircraft for the picture: its place from the camera, m, and its pose, rad. */
export interface MovingCraft {
  kind: number;
  /** Number in the list of liveries. */
  paint: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  bank: number;
  gear: number;
  /** Height of the wheels over the ground, m. */
  up: number;
  /** A number by chance from 0 to 1. */
  luck: number;
  /** Lamps for the way ahead: 0 none, 1 taxi, 2 landing. */
  beam: number;
  running: boolean;
}

/** Most of one kind and in all. */
const MOST = 40;
const ALL = 160;
/** Lamps of one aircraft at most. */
const LAMPS = 6;
/** Up to this height a shadow is seen, m. */
const SHADED = 90;

const SHADE_VERTEX = /* glsl */ `
in vec4 aSpot;
in vec4 aState;
uniform vec3 uSunDir;
uniform vec4 uHull;
uniform vec3 uFin4;
uniform float uHalf;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
/** Ahead and to the right of the aircraft, m. */
out vec2 vGround;
out vec2 vLand;
out vec3 vPos;
flat out vec2 vLean;
flat out float vUp;
void main() {
  float up = aState.y;
  vec2 ahead = vec2(sin(aSpot.w), -cos(aSpot.w));
  vec2 right = vec2(-ahead.y, ahead.x);
  // How far the light goes sideways for each meter down.
  vec2 lean = uSunDir.xz / max(uSunDir.y, 0.08);
  vLean = vec2(dot(lean, ahead), dot(lean, right));
  vUp = up;
  // The square covers the aircraft and its shadow.
  float top = uFin4.z;
  vec2 low = vec2(uHull.y, -uHalf) - max(vLean, 0.0) * (top + up) - 2.0;
  vec2 high = vec2(uHull.x, uHalf) - min(vLean, 0.0) * (top + up) + 2.0;
  vGround = mix(low, high, position.xy);
  vec2 at = aSpot.xz + ahead * vGround.x + right * vGround.y;
  vPos = vec3(at.x, aSpot.y - up + 0.05, at.y);
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  if (up > ${SHADED.toFixed(1)}) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

const SHADE_FRAGMENT = /* glsl */ `
in vec2 vGround;
in vec2 vLand;
in vec3 vPos;
flat in vec2 vLean;
flat in float vUp;
out vec4 color;
/** Nose, tail, half width and height of the hull. */
uniform vec4 uHull;
/** Front and depth at the root, front and depth at the tip; half span and height. */
uniform vec4 uWing;
uniform vec2 uWing2;
uniform vec4 uTail;
uniform vec2 uTail2;
/** Fin: back, front, top. */
uniform vec3 uFin4;
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
/** Share of the light that a surface holds back; soft with its height. */
float wing(vec2 ground, vec4 w, vec2 more) {
  float high = more.y + vUp;
  vec2 p = ground + vLean * high;
  float s = min(abs(p.y) / more.x, 1.0);
  float front = mix(w.x, w.z, s);
  float off = max(max(p.x - front, front - mix(w.y, w.w, s) - p.x), abs(p.y) - more.x);
  float soft = 0.10 + 0.012 * high;
  return smoothstep(soft, -soft, off);
}
void main() {
  float hidden = max(wing(vGround, uWing, uWing2), wing(vGround, uTail, uTail2));
  // The hull is round: what counts is how close the ray of the sun passes its axis.
  float high = uHull.w + vUp;
  vec2 p = vGround + vLean * high;
  float side = abs(p.y) / sqrt(1.0 + vLean.y * vLean.y);
  float taper = smoothstep(uHull.x, uHull.x - 2.6 * uHull.z, p.x) * smoothstep(uHull.y, uHull.y + 6.0 * uHull.z, p.x);
  float soft = 0.10 + 0.012 * high;
  hidden = max(hidden, smoothstep(soft, -soft, side - uHull.z * sqrt(taper)));
  // The fin stands upright: where the ray goes through the middle of the aircraft.
  if (abs(vLean.y) > 0.03) {
    float h = -vGround.y / vLean.y - vUp;
    float x = vGround.x + vLean.x * (h + vUp);
    float s = (h - uHull.w) / (uFin4.z - uHull.w);
    if (s > 0.0 && s < 1.0) hidden = max(hidden, step(uFin4.x, x) * step(x, mix(uFin4.y, mix(uFin4.x, uFin4.y, 0.3), s)));
  }
  vec3 sun = uSunColor * max(uSunDir.y, 0.0) * landLight(vLand).x * cloudShadow(vPos);
  vec3 sky = uAmbientUp + lampLight(vPos, 0.0) + vec3(1.0e-4);
  vec3 left = (sky + sun * (1.0 - hidden)) / (sky + sun);
  // Below it hardly any sky is seen either.
  float under = max(smoothstep(uHull.z * 1.9, 0.0, abs(vGround.y)) * smoothstep(uHull.y, uHull.y * 0.7, vGround.x) * smoothstep(uHull.x, uHull.x * 0.8, vGround.x), 0.0);
  left *= 1.0 - 0.45 * under * exp(-vUp / 3.0);
  color = vec4(left, 1.0);
}`;

const LAMP_VERTEX = /* glsl */ `
in vec4 aGlow;
out vec3 vColor;
${GLSL_SPARK}
void main() {
  float way = length(position);
  // Lamps that show the way ahead are large.
  vec2 s = spark(way, 0.14 + 0.03 * min(aGlow.a, 25.0), aGlow.a);
  vColor = aGlow.rgb * s.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_PointSize = s.x;
}`;

const DISK_VERTEX = /* glsl */ `
/** Place from the camera and radius, m. */
in vec4 aDisk;
/** Heading, nose up and right wing down, rad. */
in vec3 aLean;
out vec2 vDisk;
void main() {
  vec3 ahead = vec3(sin(aLean.x), 0.0, -cos(aLean.x));
  vec3 side = vec3(cos(aLean.x), 0.0, sin(aLean.x));
  vec3 up = vec3(0.0, cos(aLean.y), 0.0) - ahead * sin(aLean.y);
  vDisk = position.xy * 2.0 - 1.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(aDisk.xyz + (side * vDisk.x + up * vDisk.y) * aDisk.w, 1.0);
}`;

const DISK_FRAGMENT = /* glsl */ `
in vec2 vDisk;
out vec4 color;
${GLSL_LIGHT}
void main() {
  float r = length(vDisk);
  if (r > 1.0) discard;
  // The blades are widest in the middle and painted at their tips.
  float thick = 0.30 * (1.0 - 0.55 * r) * smoothstep(1.0, 0.96, r);
  vec3 blade = mix(vec3(0.03), vec3(0.55, 0.52, 0.42), smoothstep(0.86, 0.90, r));
  color = vec4(blade * (uAmbientUp + uSunColor * 0.4), thick);
}`;

const RED = [1, 0.06, 0.03] as const;
const GREEN = [0.05, 1, 0.35] as const;
const WHITE = [1, 0.95, 0.86] as const;

interface Group {
  kind: ParkedKind;
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  spot: THREE.InstancedBufferAttribute;
  state: THREE.InstancedBufferAttribute;
  paint: THREE.InstancedBufferAttribute;
  shade: THREE.Mesh<THREE.InstancedBufferGeometry>;
  shadeState: THREE.InstancedBufferAttribute;
  n: number;
}

/** Aircraft that taxi and fly: bodies, shadows on the ground and lamps. */
export class Movers {
  readonly group = new THREE.Group();
  onDraw: () => void = () => {};
  readonly materials: THREE.ShaderMaterial[] = [];
  drawn = 0;
  private readonly groups: Group[];
  private readonly points: THREE.Points;
  private readonly lampAt: THREE.BufferAttribute;
  private readonly glow: THREE.BufferAttribute;
  private readonly disks: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly diskAt: THREE.InstancedBufferAttribute;
  private readonly diskLean: THREE.InstancedBufferAttribute;
  private time = 0;

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    kinds: ParkedKind[],
    /** Shapes and materials of the standing ones, by kind. */
    corners: Record<string, THREE.BufferAttribute>,
    faces: THREE.BufferAttribute,
    standing: THREE.ShaderMaterial[],
  ) {
    const dynamic = (size: number, count: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(size * count), size);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.groups = kinds.map((kind, k) => {
      const old = standing[k]!;
      const material = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: old.vertexShader,
        fragmentShader: old.fragmentShader,
        // The same values as for the standing ones, but seen from farther away.
        uniforms: { ...old.uniforms, uFar: { value: kind.skin ? 17_000 : 6000 } },
        defines: { MOVING: 1 },
        side: THREE.DoubleSide,
      });
      const g = new THREE.InstancedBufferGeometry();
      for (const [name, a] of Object.entries(corners)) g.setAttribute(name, a);
      g.setIndex(faces);
      g.setDrawRange(3 * kind.from, 3 * kind.triangles);
      const [spot, state, paint] = [dynamic(4, MOST), dynamic(4, MOST), dynamic(1, MOST)];
      g.setAttribute('aSpot', spot);
      g.setAttribute('aState', state);
      g.setAttribute('aPaint', paint);
      g.instanceCount = 0;
      const o = kind.outline ?? {
        hull: [5, -5, 0.6, 1.5],
        wing: [1, 1.6, 0.5, 1, 5, 2],
        tail: [-4, 1, -4, 0.6, 1.6, 1.5],
      };
      const four = (v: number[]) => new THREE.Vector4(v[0], v[1], v[2], v[3]);
      const dark = shadeMaterial(SHADE_VERTEX, SHADE_FRAGMENT, {
        ...pick(shared, ...SHADOW_KEYS, ...LIGHT_KEYS),
        ...ground,
        uHull: { value: four(o.hull) },
        uWing: { value: four(o.wing) },
        uWing2: { value: new THREE.Vector2(o.wing[4], o.wing[5]) },
        uTail: { value: four(o.tail) },
        uTail2: { value: new THREE.Vector2(o.tail[4], o.tail[5]) },
        uFin4: { value: new THREE.Vector3(kind.fin[0], kind.fin[1], kind.fin[3]) },
        uHalf: { value: o.wing[4] },
      });
      const shadeState = dynamic(4, MOST);
      const flat = shadeShape([
        ['aSpot', spot],
        ['aState', shadeState],
      ]);
      const mesh = new THREE.Mesh(g, material);
      const shade = new THREE.Mesh(flat, dark);
      mesh.renderOrder = 11;
      shade.renderOrder = 21;
      for (const m of [mesh, shade]) {
        m.frustumCulled = false;
        m.visible = false;
        m.onBeforeRender = () => this.onDraw();
        this.group.add(m);
      }
      this.materials.push(material, dark);
      return { kind, mesh, spot, state, paint, shade, shadeState, n: 0 };
    });
    const g = new THREE.BufferGeometry();
    this.lampAt = new THREE.BufferAttribute(new Float32Array(3 * LAMPS * ALL), 3);
    this.glow = new THREE.BufferAttribute(new Float32Array(4 * LAMPS * ALL), 4);
    for (const a of [this.lampAt, this.glow]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.lampAt);
    g.setAttribute('aGlow', this.glow);
    const light = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: LAMP_VERTEX,
      fragmentShader: SPARK_FRAGMENT,
      uniforms: pick(shared, 'uSpark'),
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    this.materials.push(light);
    this.points = new THREE.Points(g, light);
    this.points.renderOrder = 33;
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.onBeforeRender = () => this.onDraw();
    this.group.add(this.points);
    this.diskAt = dynamic(4, ALL);
    this.diskLean = dynamic(3, ALL);
    const disk = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: DISK_VERTEX,
      fragmentShader: DISK_FRAGMENT,
      uniforms: pick(shared, ...LIGHT_KEYS),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.materials.push(disk);
    this.disks = new THREE.Mesh(
      shadeShape([
        ['aDisk', this.diskAt],
        ['aLean', this.diskLean],
      ]),
      disk,
    );
    this.disks.renderOrder = 32;
    this.disks.frustumCulled = false;
    this.disks.visible = false;
    this.disks.onBeforeRender = () => this.onDraw();
    this.group.add(this.disks);
  }

  /** One material of each program, to build it before it is needed. */
  get later(): THREE.Material[] {
    const airliner = this.groups.findIndex((g) => g.kind.skin);
    const kinds = [0, ...(airliner > 0 ? [airliner] : [])];
    const out = kinds.map((k) => this.groups[k]!.mesh.material as THREE.ShaderMaterial);
    for (const m of out) m.userData['normals'] = true;
    return [
      ...out,
      this.groups[0]!.shade.material as THREE.Material,
      this.points.material as THREE.Material,
      this.disks.material as THREE.Material,
    ];
  }

  /** Places everybody for the next picture. `lit` is how strong lamps look, 0 to 1 by day and night. */
  update(all: readonly MovingCraft[], time: number, lit: number): void {
    this.time = time;
    for (const g of this.groups) g.n = 0;
    this.drawn = 0;
    let lamps = 0;
    let disks = 0;
    for (const c of all) {
      const g = this.groups[c.kind];
      if (!g || g.n >= MOST) continue;
      const k = 4 * g.n;
      g.spot.array.set([c.x, c.y, c.z, c.heading], k);
      const props = c.running ? (g.kind.props ?? []) : [];
      g.state.array.set([c.pitch, c.bank, props.length ? 2 : c.gear, c.luck], k);
      const [s, q] = [Math.sin(c.heading), Math.cos(c.heading)];
      for (const [a, r, u, wide, lean] of props as [number, number, number, number, number][]) {
        if (disks === ALL) break;
        const high = u + a * Math.sin(c.pitch) - r * Math.sin(c.bank);
        this.diskAt.array.set(
          [c.x + s * a + q * r, c.y + high, c.z - q * a + s * r, wide],
          4 * disks,
        );
        this.diskLean.array.set([c.heading, c.pitch + lean, c.bank], 3 * disks++);
      }
      g.shadeState.array.set([0, c.up, 0, 0], k);
      g.paint.array[g.n] = c.paint;
      g.n++;
      this.drawn++;
      if (c.running && lamps + LAMPS <= LAMPS * ALL) lamps = this.light(g.kind, c, lamps, lit);
    }
    for (const g of this.groups) {
      g.mesh.visible = g.shade.visible = g.n > 0;
      if (!g.n) continue;
      g.mesh.geometry.instanceCount = g.shade.geometry.instanceCount = g.n;
      for (const a of [g.spot, g.state, g.paint, g.shadeState]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, g.n * a.itemSize);
        a.needsUpdate = true;
      }
    }
    this.disks.visible = disks > 0;
    this.disks.geometry.instanceCount = disks;
    for (const a of [this.diskAt, this.diskLean]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, disks * a.itemSize);
      a.needsUpdate = true;
    }
    this.points.visible = lamps > 0;
    this.points.geometry.setDrawRange(0, lamps);
    for (const a of [this.lampAt, this.glow]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, lamps * a.itemSize);
      a.needsUpdate = true;
    }
  }

  private light(kind: ParkedKind, c: MovingCraft, from: number, lit: number): number {
    let n = from;
    const [s, k] = [Math.sin(c.heading), Math.cos(c.heading)];
    const { hull, wing } = kind.outline ?? {
      hull: [5, -5, 0.6, 1.5],
      wing: [1, 1.6, 0.5, 1, 5, 2],
    };
    const large = kind.skin ? 1 : 0.45;
    // Direction from the aircraft to the eye, clockwise from its nose, rad.
    const bearing = Math.atan2(-c.x, c.z) - c.heading;
    const facing = Math.cos(bearing);
    const put = (a: number, up: number, r: number, color: readonly number[], light: number) => {
      if (light < 0.004) return;
      const high = up + a * Math.sin(c.pitch) - r * Math.sin(c.bank);
      this.lampAt.array.set([c.x + s * a + k * r, c.y + high, c.z - k * a + s * r], 3 * n);
      this.glow.array.set([...color, light], 4 * n++);
    };
    const night = 0.12 + 0.88 * lit;
    const [tip, half, high] = [wing[2]! - 0.4, wing[4]!, wing[5]! + (kind.skin ? 1 : 0)];
    // Red to the left, green to the right, each only from ahead and its own side.
    const right = Math.sin(bearing);
    if (facing > -0.35) {
      if (right < 0.1) put(tip, high, -half, RED, 0.5 * large * night);
      if (right > -0.1) put(tip, high, half, GREEN, 0.5 * large * night);
    }
    if (facing < 0.35) put(hull[1]!, hull[3]!, 0, WHITE, 0.4 * large * night);
    // The red beacon turns, white flashes at the wing tips in the air and on the runway.
    const beat = (this.time * 0.9 + c.luck * 5) % 1;
    if (beat < 0.14) put(0, hull[3]! + hull[2]! * 1.05, 0, RED, 2.2 * large * (0.3 + 0.7 * lit));
    const flash = (this.time * 0.85 + c.luck * 3) % 1;
    if (c.beam > 1 && (flash < 0.045 || (flash > 0.12 && flash < 0.165)))
      put(tip, high, half * (flash < 0.1 ? 1 : -1), WHITE, 7 * large * (0.35 + 0.65 * lit));
    // Lamps for the way ahead are only bright from ahead.
    if (c.beam > 0 && facing > 0.6) {
      const strong = ((facing - 0.6) / 0.4) ** (c.beam > 1 ? 5 : 2);
      put(
        wing[0]! * 0.7,
        wing[5]!,
        0,
        WHITE,
        (c.beam > 1 ? 26 : 5) * large * strong * (0.25 + 0.75 * lit),
      );
    }
    return n;
  }

  dispose(): void {
    for (const g of this.groups) {
      g.mesh.geometry.dispose();
      g.shade.geometry.dispose();
    }
    this.points.geometry.dispose();
    this.disks.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}
