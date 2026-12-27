import * as THREE from 'three';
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

const FRAGMENT = /* glsl */ `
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
  vec3 base = vTint * (0.85 + 0.3 * texture(uNoise, vBox.xy * 0.2).x);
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

/** Objects on an airport, enough of them to weigh as much as real ones. */
export class SceneryLoad {
  readonly group = new THREE.Group();
  private readonly objects: Field;
  private frame: LocalFrame | null = null;
  private next = 0;
  private lastTiles = -1;
  private rounds = 0;

  constructor(shared: Shared) {
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: pick(shared, 'uNoise', ...SHADOW_KEYS, ...LIGHT_KEYS),
    });
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    box.deleteAttribute('uv');
    const objects = scatter(5200, randomizer(11), [37.6095, -122.394, 37.6205, -122.378], (r) => {
      const beam = r() > 0.5;
      const c = 0.2 + r() * 0.5;
      return {
        size: beam ? [0.3, 1 + r() * 9, 0.3] : [1.5 + r() * 4, 1 + r() * 2.4, 2 + r() * 7],
        turn: r() * 6.28,
        tint: r() > 0.85 ? [0.7, 0.45, 0.08] : [c, c, c],
        lift: 0,
      };
    });
    this.objects = new Field(box, material, objects, 0.006, 4);
    for (const c of this.objects.cells) this.group.add(c.mesh);
  }

  /** What each part is called in the measurements. */
  parts(): [string, THREE.Mesh[]][] {
    return [['airport', this.objects.cells.map((c) => c.mesh)]];
  }

  update(frame: LocalFrame, camera: Vec3, ground: GroundHeights, tiles: number): void {
    const { cells } = this.objects;
    let everything = false;
    if (frame !== this.frame || tiles !== this.lastTiles) {
      if (!this.frame) everything = true;
      else if (frame !== this.frame) this.objects.move(frame);
      this.frame = frame;
      this.lastTiles = tiles;
      this.rounds = cells.length;
    }
    // Finer ground may have arrived: a few groups per frame are placed again.
    for (let n = 0; this.rounds > 0 && (everything || n < 2); n++, this.rounds--) {
      this.objects.settle(cells[this.next++ % cells.length]!, frame, ground);
    }
    for (const c of cells) {
      const p = c.mesh.position.set(
        c.origin.x - camera.x,
        c.origin.y - camera.y,
        c.origin.z - camera.z,
      );
      c.mesh.visible = p.length() - 900 < 6000;
    }
  }

  dispose(): void {
    for (const c of this.objects.cells) c.mesh.geometry.dispose();
  }
}

export const AIRPORT = geoDeg(37.6155, -122.386, 4);
