import * as THREE from 'three';
import { pick, type Shared } from '../shared.ts';
import { GLSL_SPARK, SPARK_FRAGMENT } from '../lamps/spark.ts';
import { GLSL_STREAK, STREAK_FRAGMENT } from '../lamps/streak.ts';

/** Most lamps at a time. */
const MOST = 700;

const WHITE = [1, 0.84, 0.62] as const;
const RED = [1, 0.04, 0.02] as const;
const GREEN = [0.05, 1, 0.3] as const;

/** A lamp of a ship: ahead, up and right of its middle at the water, m. */
export interface ShipLamp {
  at: [number, number, number];
  color: readonly [number, number, number];
  light: number;
  /** Shines from the first to the second direction, degrees clockwise from the bow. */
  from: number;
  to: number;
  /** Only on the way, only at anchor, or always. */
  when: 'way' | 'still' | 'always';
}

type Block = readonly [number, number, number, number, number, number];

/**
 * The lamps that the rules of the sea ask for: red to the left, green to the right, white behind and at the mast, a
 * second mast on long ships; at anchor white ones all around and light on deck. `blocks` stand for the ship.
 */
export function shipLamps(length: number, blocks: readonly Block[], sails: boolean): ShipLamp[] {
  const all = { from: 0, to: 360 };
  if (sails) {
    const top: [number, number, number] = [0.2, 14.2, 0];
    return [
      { at: top, color: GREEN, light: 0.22, from: 0, to: 112, when: 'always' },
      { at: top, color: WHITE, light: 0.2, from: 112, to: 248, when: 'always' },
      { at: top, color: RED, light: 0.22, from: 248, to: 360, when: 'always' },
    ];
  }
  const high = Math.max(...blocks.map((b) => b[4]));
  const deck = Math.min(...blocks.map((b) => b[4]));
  const top = blocks.find((b) => b[4] === high)!;
  // The bridge is the widest of the high blocks.
  const bridge = blocks.filter((b) => b[4] > 0.6 * high).reduce((a, b) => (b[5] > a[5] ? b : a));
  const mast = (top[0] + top[3]) / 2;
  const [side, up] = [(bridge[0] + bridge[3]) / 2, Math.max(bridge[4] - 1.5, deck + 1)];
  const large = length > 100;
  const lamps: ShipLamp[] = [
    { at: [mast, high + 2.5, 0], color: WHITE, light: 0.6, from: 248, to: 112, when: 'way' },
    { at: [side, up, -bridge[5]], color: RED, light: 0.35, from: 248, to: 360, when: 'way' },
    { at: [side, up, bridge[5]], color: GREEN, light: 0.35, from: 0, to: 112, when: 'way' },
    {
      at: [-0.49 * length, deck + 1, 0],
      color: WHITE,
      light: 0.35,
      from: 112,
      to: 248,
      when: 'way',
    },
    { at: [mast, high + 2.5, 0], color: WHITE, light: 0.4, ...all, when: 'still' },
  ];
  if (large) {
    const bow: ShipLamp['at'] = [0.42 * length, deck + 0.05 * length, 0];
    lamps.push({ at: bow, color: WHITE, light: 0.6, from: 248, to: 112, when: 'way' });
    lamps.push({ at: bow, color: WHITE, light: 0.4, ...all, when: 'still' });
  }
  // Light on deck: all along at anchor, only around the house on the way.
  const n = large ? 7 : 3;
  for (let k = 0; k < n; k++) {
    const x = (k / (n - 1) - 0.5) * 0.8 * length;
    for (const z of [-0.6, 0.6]) {
      const at: ShipLamp['at'] = [x, deck + (large ? 6 : 1.8), z * bridge[5]];
      const house = !large || Math.abs(x - side) < 0.12 * length;
      lamps.push({
        at,
        color: WHITE,
        light: large ? 0.4 : 0.14,
        ...all,
        when: house ? 'always' : 'still',
      });
    }
  }
  return lamps;
}

/** Whether a lamp can be seen from a direction, degrees clockwise from the bow. */
export function shinesTo({ from, to }: Pick<ShipLamp, 'from' | 'to'>, bearing: number): boolean {
  const turn = (v: number) => ((v % 360) + 360) % 360;
  return turn(bearing - from) <= (turn(to - from) || 360);
}

const VERTEX = /* glsl */ `
in vec3 aLamp;
in vec4 aGlow;
uniform float uLit;
out vec3 vColor;
${GLSL_SPARK}
void main() {
  vec2 s = spark(length(aLamp), 0.3, aGlow.a);
  vColor = aGlow.rgb * s.y * uLit;
  gl_Position = projectionMatrix * viewMatrix * vec4(aLamp, 1.0);
  gl_PointSize = s.x;
}`;

const MIRRORED = /* glsl */ `
in vec3 aLamp;
in vec4 aGlow;
uniform float uLit;
uniform float uAbove;
flat out vec3 vLight;
${GLSL_STREAK}
void main() {
  layStreak(aLamp, position.xy, max(uAbove, 1.0), 0.24);
  vPlace.y += 0.4;
  vLight = aGlow.rgb * aGlow.a * uSpark.y * uLit * 1.6;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPlace, 1.0);
}`;

/** Lamps of ships and their images in the water. There are few: the processor places them for each picture. */
export class BoatLamps {
  readonly points: THREE.Points;
  readonly mirrored: THREE.Mesh<THREE.InstancedBufferGeometry>;
  readonly materials: THREE.ShaderMaterial[];
  private readonly places = new Float32Array(MOST * 3);
  private readonly glows = new Float32Array(MOST * 4);
  private readonly buffers: THREE.BufferAttribute[];
  private n = 0;

  constructor(
    shared: Shared,
    private readonly u: {
      uLit: { value: number };
      uAbove: THREE.IUniform;
      uSea: THREE.IUniform;
    },
  ) {
    const material = (vertexShader: string, fragmentShader: string) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader,
        fragmentShader,
        uniforms: { ...pick(shared, 'uSpark', 'uTime', 'uNoise'), ...u },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
      });
    this.materials = [material(VERTEX, SPARK_FRAGMENT), material(MIRRORED, STREAK_FRAGMENT)];
    const plain = new THREE.BufferGeometry();
    const each = new THREE.InstancedBufferGeometry();
    this.buffers = [
      new THREE.BufferAttribute(this.places, 3),
      new THREE.BufferAttribute(this.glows, 4),
      new THREE.InstancedBufferAttribute(this.places, 3),
      new THREE.InstancedBufferAttribute(this.glows, 4),
    ];
    for (const b of this.buffers) b.setUsage(THREE.DynamicDrawUsage);
    plain.setAttribute('position', this.buffers[0]!);
    plain.setAttribute('aLamp', this.buffers[0]!);
    plain.setAttribute('aGlow', this.buffers[1]!);
    each.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3),
    );
    each.setIndex([0, 1, 2, 0, 2, 3]);
    each.setAttribute('aLamp', this.buffers[2]!);
    each.setAttribute('aGlow', this.buffers[3]!);
    this.points = new THREE.Points(plain, this.materials[0]);
    this.mirrored = new THREE.Mesh(each, this.materials[1]);
    this.points.renderOrder = 33;
    this.mirrored.renderOrder = 22;
    for (const o of [this.points, this.mirrored]) o.frustumCulled = false;
  }

  begin(): void {
    this.n = 0;
  }

  /** Lamps of one ship: its place from the camera, heading (rad), size against its shape, and speed. */
  add(
    lamps: readonly ShipLamp[],
    x: number,
    y: number,
    z: number,
    heading: number,
    size: number,
    speed: number,
  ): void {
    if (this.u.uLit.value <= 0) return;
    const [s, c] = [Math.sin(heading), Math.cos(heading)];
    // Direction from the ship to the eye, clockwise from its bow.
    const bearing = ((Math.atan2(-x, z) - heading) * 180) / Math.PI;
    for (const l of lamps) {
      if (this.n === MOST) return;
      if (l.when !== 'always' && (l.when === 'way') !== speed > 0.5) continue;
      if (!shinesTo(l, bearing)) continue;
      const [a, u, r] = l.at.map((v) => v * size) as [number, number, number];
      this.places.set([x + s * a + c * r, y + u, z - c * a + s * r], 3 * this.n);
      this.glows.set([...l.color, l.light], 4 * this.n++);
    }
  }

  finish(): void {
    const { n } = this;
    this.points.visible = this.mirrored.visible = n > 0;
    if (!n) return;
    this.points.geometry.setDrawRange(0, n);
    this.mirrored.geometry.instanceCount = n;
    for (const b of this.buffers) {
      b.clearUpdateRanges();
      b.addUpdateRange(0, n * b.itemSize);
      b.needsUpdate = true;
    }
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.mirrored.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}
