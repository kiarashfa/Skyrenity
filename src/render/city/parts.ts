import * as THREE from 'three';
import type { Vec3 } from '../../sim/math/geo.ts';
import type { PartsMesh } from '../../world/building-parts.ts';
import type { CityJob } from '../../world/city-worker.ts';
import { castMaterial } from '../scene-shadow.ts';
import { away, passing, type Square } from '../squares.ts';
import { CITY_FRAGMENT, CITY_VERTEX } from './shaders.ts';

/** Ways at which large, middle and small parts are gone, m: for low buildings and for tall ones. */
const REACH = { house: [650, 380, 200], tall: [2200, 800, 380] } as const;
/** Edge length of the squares that parts are made for, m. Tall buildings are few. */
const CELL = { house: 245, tall: 520 } as const;

export interface PartsSource extends Square {
  id: string;
  url: string;
  kind: 'house' | 'tall';
}

interface Cell {
  id: string;
  from: PartsSource;
  state: 'asked' | 'here' | 'empty';
  mesh: THREE.Mesh | null;
  middle: THREE.Vector3;
  radius: number;
  ends: readonly [number, number, number];
  /** Middle of the square itself, from the middle of its map square. */
  at: [number, number];
}

/** What stands out of walls and roofs, for the buildings around the aircraft. */
export class BuildingParts {
  readonly material: THREE.ShaderMaterial;
  readonly cast: THREE.ShaderMaterial;
  readonly stats = { triangles: 0, waiting: 0 };
  /** Counts up whenever parts come or go. */
  version = 0;
  onDraw: () => void = () => {};
  private readonly cells = new Map<string, Cell>();
  private readonly ready: { cell: Cell; parts: PartsMesh }[] = [];
  private reach = 1;

  constructor(
    private readonly group: THREE.Group,
    uniforms: Record<string, THREE.IUniform>,
    private readonly sources: PartsSource[],
    /** Gives a job to a worker; false when all of them are busy. */
    private readonly ask: (job: CityJob) => boolean,
  ) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: CITY_VERTEX,
      fragmentShader: CITY_FRAGMENT,
      uniforms: { ...uniforms, uPartReach: { value: new THREE.Vector3() } },
      defines: { PARTS: 1 },
    });
    this.cast = castMaterial(CITY_VERTEX, this.material.uniforms);
    this.cast.defines['PARTS'] = 1;
  }

  get settled(): boolean {
    return this.stats.waiting === 0 && this.ready.length === 0;
  }

  /** An answer of a worker, or null when it failed. */
  take(id: string, parts: PartsMesh | null, failed = false): void {
    const cell = this.cells.get(id);
    if (!cell) return;
    if (failed) this.cells.delete(id);
    else if (parts) this.ready.push({ cell, parts });
    else cell.state = 'empty';
  }

  /** `at` is the camera in the local frame. */
  choose(at: Vec3, reach: number): void {
    const wanted: { from: PartsSource; column: number; row: number; cuts: number; d: number }[] =
      [];
    const near = new Set<string>();
    this.stats.waiting = 0;
    for (const s of this.sources) {
      const far = REACH[s.kind][0] * reach;
      // High above the ground none of them can be seen.
      const over = Math.max(0, at.y - s.place.y - 500);
      if (over > far || away(s, at) > far) continue;
      const cuts = Math.max(1, Math.round(s.side / CELL[s.kind]));
      const cell = s.side / cuts;
      const [x, z] = [at.x - s.place.x + s.side / 2, at.z - s.place.z + s.side / 2];
      const span = (v: number) =>
        [
          Math.max(0, Math.floor((v - far) / cell)),
          Math.min(cuts - 1, Math.floor((v + far) / cell)),
        ] as const;
      const [[c0, c1], [r0, r1]] = [span(x), span(z)];
      for (let column = c0; column <= c1; column++) {
        for (let row = r0; row <= r1; row++) {
          const gap = (v: number, k: number) =>
            Math.max(0, Math.abs(v - (k + 0.5) * cell) - cell / 2);
          const d = Math.hypot(gap(x, column), gap(z, row));
          if (d > far) continue;
          const id = `${s.id}/${column}_${row}`;
          near.add(id);
          const known = this.cells.get(id);
          if (!known) wanted.push({ from: s, column, row, cuts, d });
          else if (known.state === 'asked') this.stats.waiting++;
        }
      }
    }
    wanted.sort((a, b) => a.d - b.d);
    this.stats.waiting += wanted.length;
    for (const { from, column, row, cuts } of wanted) {
      const id = `${from.id}/${column}_${row}`;
      const { url, side, middle } = from;
      if (!this.ask({ id, url, side, lat: middle.lat, cell: { cuts, column, row } })) break;
      const cell = side / cuts;
      this.cells.set(id, {
        id,
        from,
        state: 'asked',
        mesh: null,
        middle: new THREE.Vector3(),
        radius: 0,
        ends: [0, 0, 0],
        at: [(column + 0.5) * cell - side / 2, (row + 0.5) * cell - side / 2],
      });
    }
    for (const [id, c] of this.cells) {
      if (near.has(id) || c.state === 'asked') continue;
      const [dx, dz] = [c.from.place.x + c.at[0] - at.x, c.from.place.z + c.at[1] - at.z];
      const far = REACH[c.from.kind][0] * reach;
      if (Math.hypot(dx, dz) > far * 1.15 + CELL[c.from.kind] || at.y - c.from.place.y > far + 900)
        this.drop(c);
    }
  }

  update(at: Vec3, reach: number, uploads: number): void {
    this.reach = reach;
    for (let k = 0; k < uploads && this.ready.length; k++) this.show(this.ready.shift()!);
    this.stats.triangles = 0;
    for (const c of this.cells.values()) {
      const m = c.mesh;
      if (!m) continue;
      const { place, turn } = c.from;
      m.position.set(place.x - at.x, place.y - at.y, place.z - at.z);
      m.quaternion.copy(turn);
      m.updateMatrixWorld();
      const d = c.middle.clone().applyMatrix4(m.matrixWorld).length() - c.radius;
      const sizes = REACH[c.from.kind];
      const end =
        d < sizes[2] * reach
          ? c.ends[2]
          : d < sizes[1] * reach
            ? c.ends[1]
            : d < sizes[0] * reach
              ? c.ends[0]
              : 0;
      m.visible = end > 0;
      m.geometry.setDrawRange(0, end);
      this.stats.triangles += end / 3;
    }
  }

  private show({ cell, parts }: { cell: Cell; parts: PartsMesh }): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute('aPlace', passing(parts.place, 3));
    g.setAttribute('aWall', passing(parts.wall, 2));
    g.setAttribute('aLook', passing(parts.look, 4));
    g.setAttribute('aStuff', passing(parts.stuff, 4));
    g.setAttribute('aHide', passing(parts.hide, 4));
    g.setIndex(new THREE.BufferAttribute(parts.index, 1));
    cell.middle.fromArray(parts.middle);
    cell.radius = parts.radius;
    g.boundingSphere = new THREE.Sphere(cell.middle.clone(), parts.radius);
    const m = new THREE.Mesh(g, this.material);
    Object.assign(m.userData, { cast: this.cast, small: true });
    m.renderOrder = 12;
    const range = REACH[cell.from.kind];
    m.onBeforeRender = () => {
      const u = this.material.uniforms['uPartReach']!.value as THREE.Vector3;
      u.fromArray(range).multiplyScalar(this.reach);
      this.material.uniformsNeedUpdate = this.cast.uniformsNeedUpdate = true;
      this.onDraw();
    };
    Object.assign(cell, { mesh: m, state: 'here', ends: parts.ends });
    this.group.add(m);
    this.version++;
  }

  private drop(c: Cell): void {
    if (c.mesh) {
      this.group.remove(c.mesh);
      c.mesh.geometry.dispose();
      this.version++;
    }
    this.cells.delete(c.id);
  }

  dispose(): void {
    for (const c of this.cells.values()) this.drop(c);
    this.material.dispose();
    this.cast.dispose();
  }
}
