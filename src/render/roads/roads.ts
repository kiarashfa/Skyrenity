import * as THREE from 'three';
import { counted } from '../../platform/data.ts';
import type { LocalFrame, Vec3 } from '../../sim/math/geo.ts';
import { latToV, tileSpan } from '../../sim/math/mercator.ts';
import type { CarWays } from '../../world/cars.ts';
import type { RoadAnswer, RoadJob } from '../../world/road-worker.ts';
import type { BridgeMesh, RoadIndex, RoadMesh } from '../../world/roads.ts';
import { LAMP_LAYERS } from '../lamps/light.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { castMaterial } from '../scene-shadow.ts';
import { away, layOut, passing, type Square, square } from '../squares.ts';
import { BRIDGE_FRAGMENT, BRIDGE_VERTEX, ROAD_MAP_FRAGMENT, ROAD_MAP_VERTEX } from './shaders.ts';

const PIXELS = 2048;
/** Edge lengths of the fine and of the wide map, m, and how far the camera moves before they are redrawn. */
const SIZES = [1024, 4096] as const;
const MOVES = [160, 500] as const;
/** Roads are fetched this close to the camera, bridges somewhat farther, m. */
const NEAR = 2600;
const BRIDGES = 14_000;
const MARGIN = 2.2;

interface Part extends Square {
  bytes: number;
  id: string;
  url: string;
  bridges: boolean;
  state: 'idle' | 'asked' | 'here';
  mesh: THREE.Mesh | null;
}

/**
 * Roads around the camera. The graphics chip draws them from above into two maps, a fine one and a wide
 * one: for each place the way to the middle of the nearest road. The ground shader makes pavement and
 * lines from it, sharp at any distance. Bridges are real shapes.
 */
export class Roads {
  readonly uniforms = {
    uRoads: { value: null as THREE.Texture | null },
    uRoadsAt: { value: new THREE.Vector4() },
    uRoadsSize: { value: new THREE.Vector2() },
  };
  readonly group = new THREE.Group();
  onDraw: () => void = () => {};
  /** Told about the ways of each square that arrives, and about squares that go. */
  onWays: (square: Square, ways: CarWays | null) => void = () => {};
  waiting = 0;
  /** Bytes of everything that the first picture needs from here. */
  planned = 0;
  /** Counts up with every new bridge. */
  version = 0;
  private readonly parts: Part[] = [];
  private readonly bridges = new Set<Part>();
  /** The last layers belong to the lamps: the ground shader has no room for one more texture. */
  readonly target = new THREE.WebGLArrayRenderTarget(PIXELS, PIXELS, SIZES.length + LAMP_LAYERS, {
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mapMaterial: THREE.ShaderMaterial;
  private readonly bridgeMaterial: THREE.ShaderMaterial;
  private readonly cast: THREE.ShaderMaterial;
  private readonly quad = new THREE.BufferAttribute(
    Float32Array.from([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
    3,
  );
  private worker: Worker | null = null;
  private busy = 0;
  private readonly ready: { part: Part; answer: RoadAnswer }[] = [];
  private frame: LocalFrame | null = null;
  private readonly middle = [new THREE.Vector2(), new THREE.Vector2()];
  /** Which of the maps no longer fit the roads or the place. */
  private readonly stale = [true, true];
  private count = 0;

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    index: RoadIndex | null,
    address: string,
  ) {
    this.mapMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: ROAD_MAP_VERTEX,
      fragmentShader: ROAD_MAP_FRAGMENT,
      uniforms: { uMapView: { value: new THREE.Vector3() }, uMargin: { value: 0 } },
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    this.bridgeMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: BRIDGE_VERTEX,
      fragmentShader: BRIDGE_FRAGMENT,
      uniforms: { ...pick(shared, 'uNoise', ...SHADOW_KEYS, ...LIGHT_KEYS), ...ground },
      side: THREE.DoubleSide,
    });
    this.cast = castMaterial(BRIDGE_VERTEX, this.bridgeMaterial.uniforms);
    this.uniforms.uRoads.value = this.target.texture;
    if (!index) return;
    this.uniforms.uRoadsSize.value.set(...SIZES);
    const add = (z: number, list: RoadIndex['tiles'], bridges: boolean) => {
      for (const [x, y, tag, bytes] of list) {
        const id = `${bridges ? 'bridge_' : ''}${x}_${y}`;
        const url = new URL(`${address}${id}.${tag}.roads`, location.href).href;
        this.parts.push({ ...square(z, x, y), id, url, bytes, bridges, state: 'idle', mesh: null });
      }
    };
    add(index.zoom, index.tiles, false);
    add(index.bridgeZoom, index.bridges, true);
    const byId = new Map(this.parts.map((p) => [p.id, p]));
    this.worker = counted(
      new Worker(new URL('../../world/road-worker.ts', import.meta.url), { type: 'module' }),
    );
    this.worker.onmessage = (e: MessageEvent<RoadAnswer>) => {
      this.busy--;
      const part = byId.get(e.data.id)!;
      if ('error' in e.data) setTimeout(() => (part.state = 'idle'), 10_000);
      else this.ready.push({ part, answer: e.data });
    };
  }

  get later(): THREE.Material[] {
    return [this.bridgeMaterial, this.cast, this.mapMaterial];
  }

  get settled(): boolean {
    if (!this.worker) return true;
    return this.count > 0 && this.waiting === 0 && !this.ready.length && !this.stale.includes(true);
  }

  /** `at` is the camera in the local frame. */
  update(renderer: THREE.WebGLRenderer, frame: LocalFrame, at: Vec3, uploads = 2): void {
    if (!this.worker) return;
    if (frame !== this.frame) {
      this.frame = frame;
      for (const p of this.parts) {
        layOut(p, frame);
        if (p.mesh && !p.bridges) this.fix(p);
      }
      this.stale.fill(true);
    }
    if (this.count++ % 12 === 0) this.choose(at);
    for (let k = 0; k < uploads && this.ready.length; k++) this.show(this.ready.shift()!);
    for (const p of this.bridges) {
      if (!p.mesh) continue;
      p.mesh.position.set(p.place.x - at.x, p.place.y - at.y, p.place.z - at.z);
      p.mesh.quaternion.copy(p.turn);
      p.mesh.updateMatrixWorld();
    }
    for (let k = 0; k < SIZES.length; k++) {
      const m = this.middle[k]!;
      if (Math.hypot(at.x - m.x, at.z - m.y) > MOVES[k]!) this.stale[k] = true;
      // One map for each picture is enough; the fine one comes first.
      if (!this.stale[k] || (k === 1 && this.waiting > 6 && this.count % 30)) continue;
      this.draw(renderer, k, at);
      break;
    }
    const [a, b] = this.middle as [THREE.Vector2, THREE.Vector2];
    this.uniforms.uRoadsAt.value.set(a.x - at.x, a.y - at.z, b.x - at.x, b.y - at.z);
  }

  private draw(renderer: THREE.WebGLRenderer, k: number, at: Vec3): void {
    const texel = SIZES[k]! / PIXELS;
    const m = this.middle[k]!;
    // Whole pixels only, so that nothing trembles when the map moves on.
    m.set(Math.round(at.x / texel) * texel, Math.round(at.z / texel) * texel);
    const u = this.mapMaterial.uniforms;
    (u['uMapView']!.value as THREE.Vector3).set(m.x, m.y, SIZES[k]! / 2);
    renderer.setRenderTarget(this.target, k);
    const before = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0xffffff, 1);
    renderer.clear(true, false, false);
    renderer.setClearColor(before, alpha);
    // First everything with a margin, then the roads themselves over the margins of others.
    for (const margin of [MARGIN, 0]) {
      u['uMargin']!.value = margin;
      renderer.render(this.scene, this.camera);
    }
    this.stale[k] = false;
  }

  private choose(at: Vec3): void {
    const wanted: { p: Part; d: number }[] = [];
    this.waiting = 0;
    for (const p of this.parts) {
      const d = away(p, at);
      const far = p.bridges ? BRIDGES : NEAR;
      if (p.state === 'here' && d > far * 1.25) this.drop(p);
      if (d > far) continue;
      if (p.state === 'idle') wanted.push({ p, d: p.bridges ? d * 0.2 : d });
      if (p.state !== 'here') this.waiting++;
      if (this.count === 1) this.planned += p.bytes;
    }
    wanted.sort((a, b) => a.d - b.d);
    for (const { p } of wanted) {
      if (this.busy >= 6) break;
      this.busy++;
      p.state = 'asked';
      const { id, url, side, bridges, middle } = p;
      const tile = tileSpan(15);
      const wide = bridges ? 8 : 1;
      const west = (middle.lon + Math.PI) / tile - wide / 2;
      const north = (Math.PI - latToV(middle.lat)) / tile - wide / 2;
      const job: RoadJob = { id, url, side, lat: middle.lat, bridges, west, north, wide };
      this.worker!.postMessage(job);
    }
  }

  private show({ part, answer }: { part: Part; answer: RoadAnswer }): void {
    part.state = 'here';
    if ('ways' in answer) this.onWays(part, answer.ways);
    if ('bridges' in answer) this.showBridges(part, answer.bridges);
    else if ('roads' in answer) this.showRoads(part, answer.roads);
  }

  private showRoads(part: Part, mesh: RoadMesh): void {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', this.quad);
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = mesh.ends.length / 4;
    g.setAttribute('aEnds', passing(mesh.ends, 4, 1));
    g.setAttribute('aRoad', passing(mesh.look, 4, 1));
    const m = new THREE.Mesh(g, this.mapMaterial);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    part.mesh = m;
    this.fix(part);
    this.scene.add(m);
    this.stale.fill(true);
  }

  private fix(p: Part): void {
    p.mesh!.position.copy(p.place);
    p.mesh!.quaternion.copy(p.turn);
    p.mesh!.updateMatrix();
    p.mesh!.updateMatrixWorld(true);
  }

  private showBridges(part: Part, mesh: BridgeMesh): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', passing(mesh.place, 3));
    g.setAttribute('aLook', passing(mesh.look, 3));
    g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 40, 0), part.side * 0.85);
    const m = new THREE.Mesh(g, this.bridgeMaterial);
    m.renderOrder = 13;
    m.userData['cast'] = this.cast;
    this.version++;
    m.onBeforeRender = () => this.onDraw();
    part.mesh = m;
    this.group.add(m);
    this.bridges.add(part);
  }

  private drop(p: Part): void {
    this.bridges.delete(p);
    if (p.state === 'here') this.onWays(p, null);
    p.mesh?.removeFromParent();
    p.mesh?.geometry.dispose();
    p.mesh = null;
    p.state = 'idle';
  }

  dispose(): void {
    this.worker?.terminate();
    for (const p of this.parts) this.drop(p);
    this.target.dispose();
    this.mapMaterial.dispose();
    this.bridgeMaterial.dispose();
    this.cast.dispose();
  }
}
