import * as THREE from 'three';
import { counted } from '../../platform/data.ts';
import { DEG, LocalFrame, type Vec3 } from '../../sim/math/geo.ts';
import type { CityAnswer, CityJob } from '../../world/city-worker.ts';
import type { CityIndex, CityMesh } from '../../world/city.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { castMaterial } from '../scene-shadow.ts';
import { away, layOut, passing, type Square, square } from '../squares.ts';
import { facadeSizes, facadeTexture } from './facades.ts';
import { BuildingParts } from './parts.ts';
import { roomTable } from './rooms.ts';
import { CITY_FRAGMENT, CITY_VERTEX } from './shaders.ts';

/**
 * How far buildings are seen, m: one of no height, more for each meter of height, at most, and from
 * where on. Single houses give way to blocks, and tall buildings are seen from everywhere.
 */
const REACH = {
  house: [800, 150, 2300, 0],
  block: [4500, 500, 11_000, 2300],
  tall: [500, 380, 45_000, 0],
} as const;
type Kind = keyof typeof REACH;

/** Paint as most houses have it: white, cream, gray, some brown and blue-gray. */
const PLAIN = [
  [0.56, 0.54, 0.49],
  [0.5, 0.45, 0.36],
  [0.42, 0.41, 0.39],
  [0.52, 0.47, 0.4],
  [0.33, 0.35, 0.36],
  [0.4, 0.33, 0.25],
  [0.58, 0.57, 0.54],
  [0.36, 0.38, 0.33],
];
/** The painted houses that San Francisco is known for. */
const BRIGHT = [
  [0.5, 0.3, 0.23],
  [0.25, 0.37, 0.44],
  [0.56, 0.47, 0.25],
  [0.31, 0.4, 0.29],
  [0.2, 0.28, 0.36],
  [0.54, 0.37, 0.36],
  [0.46, 0.24, 0.18],
  [0.42, 0.47, 0.44],
];

/** Share of homes with such a color, in San Francisco's rows; elsewhere fewer. */
const PAINTED = 0.42;

interface Part extends Square {
  bytes: number;
  id: string;
  url: string;
  kind: Kind;
  state: 'idle' | 'asked' | 'here';
  mesh: THREE.Mesh | null;
  heights: Float32Array;
  ends: Uint32Array;
}

/** The buildings around the aircraft, one mesh for each square of the map. */
export class City {
  readonly group = new THREE.Group();
  readonly stats = { squares: 0, triangles: 0, waiting: 0 };
  /** Bytes of everything that the first picture needs from here. */
  planned = 0;
  /** Called before each mesh is drawn. */
  onDraw: () => void = () => {};
  private readonly parts: Part[] = [];
  /** Those with a mesh: a few of many thousands. */
  private readonly shown = new Set<Part>();
  private readonly material: THREE.ShaderMaterial;
  private readonly cast: THREE.ShaderMaterial;
  private readonly details: BuildingParts;
  private news = 0;
  private readonly workers: { worker: Worker; busy: number }[] = [];
  private readonly ready: { part: Part; mesh: CityMesh }[] = [];
  private frame: LocalFrame | null = null;
  private count = 0;
  private reach = 1;
  private starting = true;

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    index: CityIndex | null,
    address: string,
    /** Middles of buildings that something else takes the place of: latitude and longitude, degrees. */
    away: readonly number[] = [],
  ) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: CITY_VERTEX,
      fragmentShader: CITY_FRAGMENT,
      uniforms: {
        ...pick(shared, 'uSky', 'uGray', 'uNoise', ...SHADOW_KEYS, ...LIGHT_KEYS),
        ...ground,
        uFacades: { value: index ? facadeTexture() : null },
        uRooms: { value: index ? roomTable() : null },
        uFacadeSize: { value: facadeSizes() },
        uPaint: { value: PLAIN.map((p) => new THREE.Vector3().fromArray(p)) },
        uBright: { value: BRIGHT.map((p) => new THREE.Vector3().fromArray(p)) },
        uPainted: { value: PAINTED },
        uReach: { value: new THREE.Vector4() },
      },
    });
    this.cast = castMaterial(CITY_VERTEX, this.material.uniforms);
    if (index) this.list(index, address);
    this.leaveOut(away);
    const near = this.parts.filter((p) => p.kind !== 'block') as (Part & {
      kind: 'house' | 'tall';
    })[];
    this.details = new BuildingParts(this.group, this.material.uniforms, near, (job) => {
      const slot = this.idle(this.starting ? 14 : 4);
      if (slot) this.give(slot, job);
      return slot !== null;
    });
    this.details.onDraw = () => this.onDraw();
    if (index) this.hire();
  }

  /** Counts up whenever something comes or goes. */
  get version(): number {
    return this.news + this.details.version;
  }

  /** All squares that have a file. */
  private list(index: CityIndex, address: string): void {
    const add = (z: number, kind: Kind, list: CityIndex['tiles'], name: string) => {
      for (const [x, y, tag, bytes] of list) {
        const id = `${name}${x}_${y}`;
        this.parts.push({
          ...square(z, x, y),
          id,
          url: new URL(`${address}${id}.${tag}.city`, location.href).href,
          kind,
          bytes,
          state: 'idle',
          mesh: null,
          heights: new Float32Array(),
          ends: new Uint32Array(),
        });
      }
    };
    add(index.zoom, 'house', index.tiles, '');
    add(index.blockZoom, 'block', index.blocks, 'block_');
    add(index.tallZoom, 'tall', index.tall, 'tall_');
  }

  /** What each square leaves out. */
  private readonly out = new Map<string, number[]>();
  private leaveOut(away: readonly number[]): void {
    for (const p of this.parts) {
      if (p.kind === 'block' || !away.length) continue;
      const { lat, lon } = p.middle;
      // Buildings may reach over the edge of their square.
      const reach = (p.side / 2 + 60) / 6.371e6;
      let frame: LocalFrame | null = null;
      for (let k = 0; k < away.length; k += 2) {
        const [a, o] = [away[k]! * DEG, away[k + 1]! * DEG];
        if (Math.abs(a - lat) > reach || Math.abs(o - lon) * Math.cos(lat) > reach) continue;
        frame ??= new LocalFrame(p.middle);
        const v = frame.toLocal({ lat: a, lon: o, height: 0 });
        const list = this.out.get(p.url) ?? [];
        list.push(p.side / 2 + v.x, p.side / 2 - v.z);
        this.out.set(p.url, list);
      }
    }
  }

  private hire(): void {
    const known = new Map(this.parts.map((p) => [p.id, p]));
    for (let k = 0; k < 2; k++) {
      const worker = counted(
        new Worker(new URL('../../world/city-worker.ts', import.meta.url), { type: 'module' }),
      );
      const slot = { worker, busy: 0 };
      worker.onmessage = (e: MessageEvent<CityAnswer>) => {
        slot.busy--;
        const { id } = e.data;
        const part = known.get(id);
        if ('mesh' in e.data) this.ready.push({ part: part!, mesh: e.data.mesh });
        else if ('parts' in e.data) this.details.take(id, e.data.parts);
        else if (part) setTimeout(() => (part.state = 'idle'), 10_000);
        else setTimeout(() => this.details.take(id, null, true), 10_000);
      };
      this.workers.push(slot);
    }
  }

  /** The worker with the least to do, if it has room for more. */
  private idle(most: number): { worker: Worker; busy: number } | null {
    const slot = this.workers.reduce((a, b) => (b.busy < a.busy ? b : a));
    return slot.busy < most ? slot : null;
  }

  private give(slot: { worker: Worker; busy: number }, job: CityJob): void {
    slot.busy++;
    const away = this.out.get(job.url);
    slot.worker.postMessage(away ? { ...job, away } : job);
  }

  /** Materials of things that are not there from the beginning. */
  get later(): THREE.Material[] {
    return [this.material, this.cast, this.details.material, this.details.cast];
  }

  /** Everything the first picture needs has arrived. */
  get settled(): boolean {
    if (!this.parts.length) return true;
    return (
      this.count > 0 && this.stats.waiting === 0 && this.ready.length === 0 && this.details.settled
    );
  }

  /** `at` is the camera in the local frame; `reach` scales how far buildings are seen. */
  update(frame: LocalFrame, at: Vec3, reach: number, uploads = 1): void {
    if (!this.parts.length) return;
    if (frame !== this.frame) {
      this.frame = frame;
      for (const p of this.parts) layOut(p, frame);
    }
    this.reach = reach;
    // Before the first picture nobody is flying yet: then the workers get all they can take.
    this.starting = uploads > 1;
    if (this.count++ % (this.starting ? 3 : 10) === 0) this.choose(at, reach);
    for (let k = 0; k < uploads && this.ready.length; k++) this.show(this.ready.shift()!);
    this.details.update(at, reach, uploads);
    this.stats.squares = 0;
    this.stats.triangles = this.details.stats.triangles;
    for (const p of this.shown) {
      const m = p.mesh!;
      m.position.set(p.place.x - at.x, p.place.y - at.y, p.place.z - at.z);
      m.quaternion.copy(p.turn);
      m.updateMatrixWorld();
      // Buildings run from tall to low: only the first ones can be seen from here.
      const [start, tall, far, from] = REACH[p.kind];
      const d = away(p, at) / reach;
      const least = d > far ? Infinity : (d - start) / tall;
      let [a, b] = [0, p.heights.length];
      while (a < b) {
        const middle = (a + b) >> 1;
        if (p.heights[middle]! >= least) a = middle + 1;
        else b = middle;
      }
      const end = a ? p.ends[a - 1]! : 0;
      // Where all of a square is near, finer shapes stand in its place.
      const beyond = Math.hypot(p.place.x - at.x, p.place.z - at.z) + p.side * 0.71;
      m.visible = end > 0 && beyond > from * reach * 0.7;
      m.geometry.setDrawRange(0, end);
      if (m.visible) {
        this.stats.squares++;
        this.stats.triangles += end / 3;
      }
    }
  }

  private choose(at: Vec3, reach: number): void {
    const wanted: { p: Part; d: number }[] = [];
    this.stats.waiting = 0;
    for (const p of this.parts) {
      const d = away(p, at);
      const far = REACH[p.kind][2] * reach + 300;
      if (p.state === 'here' && d > far * 1.2) this.drop(p);
      if (d > far) continue;
      if (p.state === 'idle') wanted.push({ p, d });
      if (this.count === 1) this.planned += p.bytes;
      if (p.state !== 'here') this.stats.waiting++;
    }
    wanted.sort((a, b) => a.d - b.d);
    for (const { p } of wanted) {
      const slot = this.idle(3);
      if (!slot) break;
      p.state = 'asked';
      this.give(slot, { id: p.id, url: p.url, side: p.side, lat: p.middle.lat });
    }
    this.details.choose(at, reach);
  }

  private show({ part, mesh }: { part: Part; mesh: CityMesh }): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute('aPlace', passing(mesh.place, 4));
    g.setAttribute('aWall', passing(mesh.wall, 2));
    g.setAttribute('aLook', passing(mesh.look, 4));
    g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
    const middle = (mesh.low + mesh.high) / 2;
    const radius = Math.hypot(part.side * 0.75, (mesh.high - mesh.low) / 2);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, middle, 0), radius);
    const m = new THREE.Mesh(g, this.material);
    m.userData['cast'] = this.cast;
    this.news++;
    m.renderOrder = 12;
    const range = REACH[part.kind];
    m.onBeforeRender = () => {
      const u = this.material.uniforms['uReach']!.value as THREE.Vector4;
      u.fromArray(range).multiplyScalar(this.reach);
      this.material.uniformsNeedUpdate = this.cast.uniformsNeedUpdate = true;
      this.onDraw();
    };
    Object.assign(part, { mesh: m, state: 'here', heights: mesh.heights, ends: mesh.ends });
    this.group.add(m);
    this.shown.add(part);
  }

  private drop(p: Part): void {
    if (p.mesh) {
      this.group.remove(p.mesh);
      p.mesh.geometry.dispose();
      this.shown.delete(p);
    }
    Object.assign(p, { mesh: null, state: 'idle' });
  }

  dispose(): void {
    for (const { worker } of this.workers) worker.terminate();
    for (const p of this.parts) this.drop(p);
    this.details.dispose();
    for (const n of ['uFacades', 'uRooms']) {
      (this.material.uniforms[n]!.value as THREE.Texture | null)?.dispose();
    }
    this.material.dispose();
    this.cast.dispose();
  }
}
