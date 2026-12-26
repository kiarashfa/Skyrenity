import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEG, geoDeg, type LocalFrame, type Vec3 } from '../../sim/math/geo.ts';
import { latToV } from '../../sim/math/mercator.ts';
import type { GroundHeights } from '../../world/tiles.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT } from '../glsl.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';

const VERTEX = /* glsl */ `
in vec4 aPlace;
in vec4 aSize;
in vec3 aTint;
out vec3 vPos;
out vec3 vNormal;
out vec3 vTint;
out vec3 vBox;
void main() {
  float s = sin(aPlace.w);
  float c = cos(aPlace.w);
  vec3 p = position * aSize.xyz;
  p = vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x) + aPlace.xyz;
  vec3 n = normal / aSize.xyz;
  vNormal = normalize(vec3(c * n.x + s * n.z, n.y, c * n.z - s * n.x));
  vTint = aTint;
  vBox = vec3((abs(normal.x) > 0.5 ? position.z * aSize.z : position.x * aSize.x), position.y * aSize.y, normal.y);
  vPos = (modelMatrix * vec4(p, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

const FRAGMENT = (kind: 'building' | 'tree' | 'object') => /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec3 vTint;
in vec3 vBox;
out vec4 color;
uniform sampler2D uNoise;
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
void main() {
  vec3 n = normalize(vNormal);
  vec3 base = vTint;
  ${
    kind === 'building'
      ? `if (vBox.z < 0.5) {
    // Windows from the position on the wall; they blur into an even tone when they get small.
    vec2 q = vBox.xy / vec2(3.2, 3.4);
    vec2 w = max(fwidth(q), 1e-4);
    vec2 f = abs(fract(q) - 0.5);
    vec2 inside = clamp((0.30 - f) / w + 0.5, 0.0, 1.0);
    float pane = mix(inside.x * inside.y, 0.36, clamp(max(w.x, w.y) * 1.6 - 0.4, 0.0, 1.0));
    base = mix(base, vec3(0.045, 0.06, 0.075), pane * 0.8);
    base *= 0.62 + 0.38 * smoothstep(0.0, 9.0, vBox.y);
  } else base *= 0.75 + 0.5 * texture(uNoise, vBox.xy * 0.03).x;`
      : kind === 'tree'
        ? 'base *= 0.55 + 0.9 * texture(uNoise, vPos.xz * 0.11 + vPos.y * 0.07).y; n = normalize(n + vec3(0.0, 0.35, 0.0));'
        : 'base *= 0.85 + 0.3 * texture(uNoise, vBox.xy * 0.2).x;'
  }
  float sun = cloudShadow(vPos);
  color = vec4(base * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n)), 1.0);
}`;

interface Place {
  lat: number;
  lon: number;
  size: [number, number, number];
  turn: number;
  tint: [number, number, number];
  lift: number;
}

interface Cell {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  places: Place[];
  center: { lat: number; lon: number };
  origin: Vec3;
  /** Ground height under the middle of the group. */
  height: number;
}

/** Groups instances by place, so that whole groups outside the view cost nothing. */
class Field {
  readonly cells: Cell[] = [];

  constructor(
    shape: THREE.BufferGeometry,
    material: THREE.Material,
    places: Place[],
    cellDeg: number,
    readonly order: number,
  ) {
    const groups = new Map<string, Place[]>();
    for (const p of places) {
      const key = `${Math.floor(p.lat / DEG / cellDeg)},${Math.floor(p.lon / DEG / cellDeg)}`;
      const g = groups.get(key);
      if (g) g.push(p);
      else groups.set(key, [p]);
    }
    for (const g of groups.values()) {
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.index = shape.index;
      geometry.setAttribute('position', shape.getAttribute('position'));
      geometry.setAttribute('normal', shape.getAttribute('normal'));
      const add = (name: string, size: number, f: (p: Place) => number[]) =>
        geometry.setAttribute(
          name,
          new THREE.InstancedBufferAttribute(new Float32Array(g.flatMap(f)), size),
        );
      add('aPlace', 4, (p) => [0, 0, 0, p.turn]);
      add('aSize', 4, (p) => [...p.size, 0]);
      add('aTint', 3, (p) => p.tint);
      geometry.instanceCount = g.length;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = order;
      const n = g.length;
      const center = {
        lat: g.reduce((s, p) => s + p.lat, 0) / n,
        lon: g.reduce((s, p) => s + p.lon, 0) / n,
      };
      this.cells.push({ mesh, places: g, center, origin: { x: 0, y: 0, z: 0 }, height: 0 });
    }
  }

  /** Carries all groups into a new local frame. Cheap: the places inside a group stay as they are. */
  move(frame: LocalFrame): void {
    for (const c of this.cells) c.origin = frame.toLocal({ ...c.center, height: c.height });
  }

  /** Puts one group on the ground that is loaded right now. */
  settle(cell: Cell, frame: LocalFrame, ground: GroundHeights): void {
    const at = (p: { lat: number; lon: number }, lift = 0) => {
      const h = ground.at(p.lon, latToV(p.lat));
      return { h, v: frame.toLocal({ lat: p.lat, lon: p.lon, height: h + lift }) };
    };
    const middle = at(cell.center);
    cell.origin = middle.v;
    cell.height = middle.h;
    const a = cell.mesh.geometry.getAttribute('aPlace') as THREE.InstancedBufferAttribute;
    const box = new THREE.Box3();
    cell.places.forEach((p, i) => {
      const { h, v } = at(p, p.lift);
      // Nothing stands in the water.
      const y = h < 1.2 ? -1e4 : v.y - cell.origin.y;
      a.setXYZ(i, v.x - cell.origin.x, y, v.z - cell.origin.z);
      if (h >= 1.2)
        box.expandByPoint(new THREE.Vector3(v.x - cell.origin.x, y, v.z - cell.origin.z));
    });
    a.needsUpdate = true;
    cell.mesh.geometry.boundingSphere = box.isEmpty()
      ? new THREE.Sphere(new THREE.Vector3(), 1)
      : box.expandByScalar(60).getBoundingSphere(new THREE.Sphere());
  }
}

function randomizer(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function scatter(
  n: number,
  random: () => number,
  area: [number, number, number, number],
  make: (random: () => number) => Omit<Place, 'lat' | 'lon'>,
): Place[] {
  const [south, west, north, east] = area;
  return Array.from({ length: n }, () => ({
    lat: (south + random() * (north - south)) * DEG,
    lon: (west + random() * (east - west)) * DEG,
    ...make(random),
  }));
}

function treeShape(): THREE.BufferGeometry {
  const crown = new THREE.IcosahedronGeometry(0.5, 1).scale(1, 0.8, 1).translate(0, 0.62, 0);
  const trunk = new THREE.CylinderGeometry(0.04, 0.06, 0.35, 5, 1, true).translate(0, 0.17, 0);
  for (const g of [crown, trunk]) g.deleteAttribute('uv');
  return mergeGeometries([crown, trunk.toNonIndexed()]);
}

/** An aircraft of smooth simple shapes, about 60,000 triangles. */
export function buildAircraft(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = [
    [0.05, -4.1],
    [0.42, -3.9],
    [0.55, -3.2],
    [0.62, -2.2],
    [0.66, -1.0],
    [0.62, 0.4],
    [0.4, 2.0],
    [0.22, 3.4],
    [0.08, 4.1],
  ].map(([r, z]) => new THREE.Vector2(r!, z!));
  const smooth = new THREE.SplineCurve(body).getPoints(110);
  parts.push(new THREE.LatheGeometry(smooth, 128).rotateX(Math.PI / 2));
  const wing = (w: number, chord: number, thick: number) =>
    new THREE.SphereGeometry(0.5, 128, 64).scale(w, thick, chord);
  parts.push(wing(11, 1.5, 0.19).translate(0, 0.72, -1.2));
  parts.push(wing(3.4, 0.9, 0.09).translate(0, 0.1, 3.6));
  parts.push(
    wing(1.7, 1.1, 0.09)
      .rotateZ(Math.PI / 2)
      .translate(0, 0.75, 3.6),
  );
  for (const x of [-1.2, 1.2]) {
    parts.push(
      new THREE.TorusGeometry(0.17, 0.08, 24, 48).rotateY(Math.PI / 2).translate(x, -1.05, -0.6),
    );
    parts.push(
      new THREE.CylinderGeometry(0.03, 0.04, 1.2, 16, 4)
        .rotateZ(x > 0 ? 0.75 : -0.75)
        .translate(x * 0.72, -0.72, -0.6),
    );
    parts.push(
      new THREE.CylinderGeometry(0.025, 0.03, 2.2, 16, 4)
        .rotateZ(x > 0 ? -1.0 : 1.0)
        .translate(x * 1.15, 0.12, -1.3),
    );
  }
  parts.push(
    new THREE.TorusGeometry(0.15, 0.07, 24, 48).rotateY(Math.PI / 2).translate(0, -1.05, -3.1),
  );
  const all = parts.map((g) => {
    g.deleteAttribute('uv');
    return g;
  });
  return mergeGeometries(all);
}

type Kind = 'building' | 'tree' | 'object';

const sceneryMaterial = (shared: Shared, kind: Kind): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT(kind),
    uniforms: pick(shared, 'uNoise', ...SHADOW_KEYS, ...LIGHT_KEYS),
  });

/** The aircraft as seen from outside. Its origin is the center of mass. */
export function aircraftMesh(shared: Shared): THREE.Mesh {
  // The shape is built around the cabin; this puts its wheels and wing where the masses are.
  const g = buildAircraft().translate(0, 0.12, 0.9);
  const n = g.getAttribute('position').count;
  const constant = (values: number[]) =>
    new THREE.InstancedBufferAttribute(new Float32Array(values), values.length);
  const instanced = new THREE.InstancedBufferGeometry().copy(g as THREE.InstancedBufferGeometry);
  instanced.setAttribute('aPlace', constant([0, 0, 0, 0]));
  instanced.setAttribute('aSize', constant([1, 1, 1, 0]));
  instanced.setAttribute('aTint', constant([0.72, 0.73, 0.75]));
  instanced.instanceCount = 1;
  const mesh = new THREE.Mesh(instanced, sceneryMaterial(shared, 'object'));
  mesh.frustumCulled = false;
  mesh.userData['triangles'] = (g.index?.count ?? n) / 3;
  return mesh;
}

/** Buildings, trees and airport objects, enough of each to weigh as much as a full scene. */
export class SceneryLoad {
  readonly group = new THREE.Group();
  private readonly buildings: Field;
  private readonly trees: Field;
  private readonly objects: Field;
  private frame: LocalFrame | null = null;
  private next = 0;
  private lastTiles = -1;
  private rounds = 0;

  constructor(shared: Shared) {
    const material = (kind: Kind) => sceneryMaterial(shared, kind);
    const random = randomizer(11);
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    box.deleteAttribute('uv');
    const house = (r: () => number, tall: number) => {
      const shade = 0.32 + r() * 0.34;
      const warm = r() * 0.08;
      const up = r() ** 9 * tall;
      return {
        size: [9 + r() * 14 + up * 0.12, 6 + r() * 6 + up, 9 + r() * 18 + up * 0.1] as [
          number,
          number,
          number,
        ],
        turn: 0.16 + Math.floor(r() * 2) * 1.5708,
        tint: [shade + warm, shade, shade - warm] as [number, number, number],
        lift: -1.5,
      };
    };
    const buildings = [
      ...scatter(3000, random, [37.782, -122.415, 37.8, -122.391], (r) => house(r, 230)),
      ...scatter(8000, random, [37.735, -122.45, 37.785, -122.392], (r) => house(r, 25)),
      ...scatter(6000, random, [37.6, -122.435, 37.665, -122.402], (r) => house(r, 12)),
      ...scatter(3000, random, [37.565, -122.37, 37.592, -122.33], (r) => house(r, 12)),
    ];
    const tree = (r: () => number) => {
      const s = 6 + r() * 9;
      const g = 0.06 + r() * 0.05;
      return {
        size: [s * 0.8, s, s * 0.8] as [number, number, number],
        turn: r() * 6.28,
        tint: [g * 0.75, g, g * 0.42] as [number, number, number],
        lift: -0.2,
      };
    };
    const trees = [
      ...scatter(8000, random, [37.764, -122.51, 37.774, -122.455], tree),
      ...scatter(12000, random, [37.565, -122.445, 37.67, -122.4], tree),
      ...scatter(10000, random, [37.555, -122.4, 37.6, -122.33], tree),
    ];
    const objects = scatter(5200, random, [37.6095, -122.394, 37.6205, -122.378], (r) => {
      const beam = r() > 0.5;
      const c = 0.2 + r() * 0.5;
      return {
        size: beam ? [0.3, 1 + r() * 9, 0.3] : [1.5 + r() * 4, 1 + r() * 2.4, 2 + r() * 7],
        turn: r() * 6.28,
        tint: r() > 0.85 ? [0.7, 0.45, 0.08] : [c, c, c],
        lift: 0,
      };
    });
    this.buildings = new Field(box, material('building'), buildings, 0.012, 2);
    this.trees = new Field(treeShape(), material('tree'), trees, 0.012, 3);
    this.objects = new Field(box, material('object'), objects, 0.006, 4);
    for (const f of this.fields) for (const c of f.cells) this.group.add(c.mesh);
  }

  private get fields(): Field[] {
    return [this.buildings, this.trees, this.objects];
  }

  /** What each part is called in the measurements. */
  parts(): [string, THREE.Mesh[]][] {
    return [
      ['buildings and trees', [...this.buildings.cells, ...this.trees.cells].map((c) => c.mesh)],
      ['airport', this.objects.cells.map((c) => c.mesh)],
    ];
  }

  update(
    frame: LocalFrame,
    camera: Vec3,
    ground: GroundHeights,
    tiles: number,
    buildingsM: number,
    treesM: number,
    everything = false,
  ): void {
    const cells = this.fields.flatMap((f) => f.cells.map((c) => ({ f, c })));
    if (frame !== this.frame || tiles !== this.lastTiles) {
      if (!this.frame) everything = true;
      else if (frame !== this.frame) for (const f of this.fields) f.move(frame);
      this.frame = frame;
      this.lastTiles = tiles;
      this.rounds = cells.length;
    }
    // Finer ground may have arrived: a few groups per frame are placed again.
    for (let n = 0; this.rounds > 0 && (everything || n < 2); n++, this.rounds--) {
      const { f, c } = cells[this.next++ % cells.length]!;
      f.settle(c, frame, ground);
    }
    for (const { f, c } of cells) {
      const p = c.mesh.position.set(
        c.origin.x - camera.x,
        c.origin.y - camera.y,
        c.origin.z - camera.z,
      );
      const reach = f === this.trees ? treesM : f === this.buildings ? buildingsM : 6000;
      c.mesh.visible = p.length() - 900 < reach;
    }
  }

  dispose(): void {
    for (const f of this.fields) for (const c of f.cells) c.mesh.geometry.dispose();
  }
}

export const AIRPORT = geoDeg(37.6155, -122.386, 4);
