import * as THREE from 'three';
import { counted, type Files, getData } from '../../platform/data.ts';
import type { LocalFrame, Vec3 } from '../../sim/math/geo.ts';
import { latToV, tileSpan, tileU, tileV } from '../../sim/math/mercator.ts';
import type { TreeAnswer, TreeJob, TreePictureJob } from '../../world/tree-worker.ts';
import { type Below, FIELDS, type Planted, type TreeIndex } from '../../world/trees.ts';
import { tileKey, type TileInfo, type TileTree } from '../../world/tiles.ts';
import { forgetPixels } from '../forget.ts';
import { AIR_KEYS, LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { castMaterial } from '../scene-shadow.ts';
import { away, layOut, type MapSquare, square } from '../squares.ts';
import {
  BUNCH,
  LAYER,
  MODEL_FRAGMENT,
  MODEL_VERTEX,
  SLOTS,
  TREE_CAST_FRAGMENT,
  TREE_CAST_VERTEX,
  TREE_FRAGMENT,
  TREE_VERTEX,
} from './shaders.ts';

/** Share of the color that comes from the aerial pictures. */
const PHOTO = 0.52;
/** Width of the crowns against the measured ones. */
const WIDTH = 1.14;
/** Light through leaves, and depth of the hollows. */
const LEAVES = [0.45, 0.79] as const;
/** Own color of each kind, linear: green that turns to olive in the dry summer. */
const COLORS = [
  [0.057, 0.061, 0.0245],
  [0.066, 0.0745, 0.023],
  [0.074, 0.079, 0.0245],
  [0.071, 0.0775, 0.041],
  [0.039, 0.051, 0.021],
  [0.0505, 0.0605, 0.026],
  [0.037, 0.049, 0.0215],
  [0.076, 0.081, 0.03],
] as const;

interface ShapeIndex {
  size: number;
  tuft: number;
  corners: number;
  kinds: { name: string; height: number; radius: number; from: number; triangles: number }[];
}

/** Pictures and models of the trees, see scripts/pipeline/tree_shapes.py. */
export interface TreeShapes {
  pictures: THREE.Texture;
  tufts: THREE.Texture;
  index: ShapeIndex;
  mesh: ArrayBuffer;
}

function treeWorker(): Worker {
  return counted(
    new Worker(new URL('../../world/tree-worker.ts', import.meta.url), { type: 'module' }),
  );
}

/** Pictures of one size, one below the other in a file, for the graphics chip. */
export async function stack(
  url: string,
  size: number,
  count: number,
  levels: number,
  packed: boolean,
): Promise<THREE.Texture> {
  // The worker ends with its answer, so the page loads for it: nothing is cut off on the way.
  const pictures = await (await getData(url)).blob();
  const worker = treeWorker();
  const job: TreePictureJob = { pictures, size, count, levels, packed };
  const data = await new Promise<Uint8Array<ArrayBuffer>[]>((ok, no) => {
    worker.onmessage = (e: MessageEvent<TreeAnswer>) =>
      'levels' in e.data ? ok(e.data.levels) : no(new Error('The trees could not be loaded.'));
    worker.onerror = (e) => no(new Error(e.message));
    worker.postMessage(job);
  }).finally(() => worker.terminate());
  let t: THREE.Texture;
  if (packed) {
    const mips = data.map((d, k) => ({ data: d, width: size >> k, height: size >> k }));
    const format = THREE.RGBA_S3TC_DXT5_Format;
    t = new THREE.CompressedArrayTexture(mips, size, size, count, format, THREE.UnsignedByteType);
  } else {
    t = new THREE.DataArrayTexture(data[0]!, size, size, count);
    t.format = THREE.RGBAFormat;
    t.generateMipmaps = true;
  }
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 2;
  t.needsUpdate = true;
  return forgetPixels(t);
}

export async function loadTreeShapes(files: Files, packed: boolean): Promise<TreeShapes> {
  const get = (name: string) => getData(files(name));
  const index = (await (await get('index.json')).json()) as ShapeIndex;
  const count = index.kinds.length;
  const [pictures, tufts, mesh] = await Promise.all([
    stack(files('trees.webp'), index.size, count, 6, packed),
    stack(files('tufts.webp'), index.tuft, count, 6, packed),
    get('trees.mesh').then((r) => r.arrayBuffer()),
  ]);
  return { pictures, tufts, index, mesh };
}

interface Part extends MapSquare {
  bytes: number;
  id: number;
  x: number;
  y: number;
  url: string;
  state: 'idle' | 'asked' | 'here';
  slot: number;
  /** First tree and number of trees of each field, lowest foot and highest top. */
  first: Uint32Array;
  count: Uint16Array;
  low: Float32Array;
  high: Float32Array;
  /** The trees as the texture holds them, for finding the nearest ones. */
  data: Uint32Array;
}

const NONE = new Float32Array();
/** Outlines reach this far into other squares, rad. */
const EDGE = 5e-5;
const MOST = 6000;
/** The same for shadows, which are drawn around the camera and not only before it. */
const MOST_CAST = 9000;
/** Way up to which all trees of a field are drawn, m. */
const FULL = 1100;
const BUCKETS = 48;
/** Models of one kind that are drawn at most. */
const MOST_MODELS = 500;

/** The trees around the aircraft. All squares lie in one texture and are drawn in one call. */
export class Trees {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** The nearest trees, one mesh for each kind. */
  readonly models: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>[] = [];
  readonly stats = { trees: 0, models: 0, squares: 0, waiting: 0 };
  /** Bytes of everything that the first picture needs from here. */
  planned = 0;
  /** The trees as the sun sees them. */
  readonly caster: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** Counts up whenever squares come. */
  version = 0;
  private readonly parts: Part[] = [];
  private readonly shown = new Set<Part>();
  private readonly free = Array.from({ length: SLOTS }, (_, k) => k);
  private readonly squares = Array.from({ length: SLOTS * 3 }, () => new THREE.Vector3());
  private readonly workers: { worker: Worker; busy: number }[] = [];
  private readonly ready: { part: Part; planted: Planted }[] = [];
  private readonly bunches = new Float32Array(MOST * 4);
  private readonly texture: THREE.ExternalTexture | null = null;
  private readonly gl: WebGL2RenderingContext;
  private readonly zoom: number;
  private readonly near = Array.from({ length: BUCKETS }, () => [] as number[]);
  private readonly sphere = new THREE.Sphere();
  private readonly spot = new THREE.Vector3();
  /** Up to here trees are models, m. */
  private readonly nearest = { value: 200 };
  private frame: LocalFrame | null = null;
  private count = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    index: TreeIndex | null,
    address: string,
    private readonly tree: TileTree,
    private readonly tiles: string,
    shapes: TreeShapes,
    /** Outlines on which nothing grows: longitude and latitude, rad. */
    bare: readonly (readonly number[])[] = [],
  ) {
    this.bare = bare.map((r) => r.map((v, k) => (k % 2 ? latToV(v) : v)));
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.zoom = index?.zoom ?? 0;
    const g = new THREE.InstancedBufferGeometry();
    // Corners come from their number alone; the attribute only tells how many there are.
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BUNCH * 4 * 3), 3));
    const corners = Array.from({ length: BUNCH }, (_, k) =>
      [0, 1, 2, 0, 2, 3].map((c) => 4 * k + c),
    );
    g.setIndex(corners.flat());
    const bunches = new THREE.InstancedBufferAttribute(this.bunches, 4);
    bunches.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aBunch', bunches);
    g.instanceCount = 0;
    if (index) this.texture = this.makeTexture();
    const common = {
      ...pick(shared, ...AIR_KEYS, ...SHADOW_KEYS, ...LIGHT_KEYS),
      ...ground,
      uTrees: { value: this.texture },
      uSquares: { value: this.squares },
      uKindColor: { value: COLORS.map((c) => new THREE.Vector3(...c)) },
      uTreeLook: { value: new THREE.Vector2(PHOTO, WIDTH) },
      uLeaves: { value: new THREE.Vector2(...LEAVES) },
      uNear: this.nearest,
    };
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: TREE_VERTEX,
      fragmentShader: TREE_FRAGMENT,
      uniforms: { ...common, uTreePictures: { value: shapes.pictures }, uFar: { value: 4000 } },
      side: THREE.DoubleSide,
      alphaToCoverage: true,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    const castBunches = new THREE.InstancedBufferAttribute(new Float32Array(MOST_CAST * 4), 4);
    castBunches.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.InstancedBufferGeometry();
    c.setAttribute('position', g.getAttribute('position'));
    c.setIndex(g.getIndex());
    c.setAttribute('aBunch', castBunches);
    c.instanceCount = 0;
    this.caster = new THREE.Mesh(
      c,
      castMaterial(TREE_CAST_VERTEX, material.uniforms, TREE_CAST_FRAGMENT),
    );
    this.caster.userData['cast'] = this.caster.material;
    this.caster.frustumCulled = false;
    this.makeModels(shapes, { ...common, uTufts: { value: shapes.tufts } });
    if (!index) return;
    index.tiles.forEach(([x, y, tag, bytes], id) => {
      this.parts.push({
        ...square(index.zoom, x, y),
        id,
        x,
        y,
        bytes,
        url: new URL(`${address}${x}_${y}.${tag}.trees`, location.href).href,
        state: 'idle',
        slot: -1,
        first: new Uint32Array(),
        count: new Uint16Array(),
        low: NONE,
        high: NONE,
        data: new Uint32Array(),
      });
    });
    for (let k = 0; k < 2; k++) {
      const slot = { worker: treeWorker(), busy: 0 };
      slot.worker.onmessage = (e: MessageEvent<TreeAnswer>) => {
        if (!('id' in e.data)) return;
        slot.busy--;
        const part = this.parts[e.data.id]!;
        if ('error' in e.data) setTimeout(() => (part.state = 'idle'), 10_000);
        else this.ready.push({ part, planted: e.data.planted });
      };
      this.workers.push(slot);
    }
  }

  private makeModels(shapes: TreeShapes, uniforms: Record<string, THREE.IUniform>): void {
    const { index, mesh } = shapes;
    const n = index.corners;
    const all = {
      position: new THREE.BufferAttribute(new Float32Array(mesh, 0, 3 * n), 3),
      aCorner: new THREE.BufferAttribute(new Float32Array(mesh, 12 * n, 2 * n), 2),
      aSpot: new THREE.BufferAttribute(new Uint8Array(mesh, 20 * n, 4 * n), 4, true),
      aNormal: new THREE.BufferAttribute(new Int8Array(mesh, 24 * n, 4 * n), 4, true),
    };
    const faces = new THREE.BufferAttribute(new Uint32Array(mesh, 28 * n), 1);
    for (const kind of index.kinds) {
      const g = new THREE.InstancedBufferGeometry();
      for (const [name, a] of Object.entries(all)) g.setAttribute(name, a);
      g.setIndex(faces);
      g.setDrawRange(3 * kind.from, 3 * kind.triangles);
      const trees = new THREE.InstancedBufferAttribute(new Float32Array(2 * MOST_MODELS), 2);
      trees.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aTree', trees);
      g.instanceCount = 0;
      const material = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: MODEL_VERTEX,
        fragmentShader: MODEL_FRAGMENT,
        uniforms: { ...uniforms, uWide: { value: kind.radius / kind.height } },
        side: THREE.DoubleSide,
        alphaToCoverage: true,
      });
      const m = new THREE.Mesh(g, material);
      m.frustumCulled = false;
      m.visible = false;
      this.models.push(m);
    }
  }

  private makeTexture(): THREE.ExternalTexture {
    const { gl } = this;
    const t = gl.createTexture();
    const a = gl.TEXTURE_2D_ARRAY;
    this.renderer.state.bindTexture(a, t);
    gl.texStorage3D(a, 1, gl.RGBA32UI, LAYER[0], LAYER[1], SLOTS);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(a, k, gl.NEAREST);
    return new THREE.ExternalTexture(t);
  }

  get later(): THREE.Material[] {
    return [this.caster.material];
  }

  /** Everything the first picture needs has arrived. */
  get settled(): boolean {
    if (!this.parts.length) return true;
    return this.count > 0 && this.stats.waiting === 0 && !(this.ready.length && this.free.length);
  }

  /**
   * `at` is the camera in the local frame, `far` how far trees are seen, m. That tells for the models
   * as well how much the graphics chip can take.
   */
  update(frame: LocalFrame, at: Vec3, frustum: THREE.Frustum, far: number, uploads = 1): void {
    if (!this.parts.length) return;
    if (frame !== this.frame) {
      this.frame = frame;
      for (const p of this.parts) layOut(p, frame);
    }
    this.mesh.material.uniforms['uFar']!.value = far;
    this.nearest.value = Math.min(260, Math.max(80, far * 0.044));
    if (this.count++ % 10 === 0) this.choose(at, far);
    for (let k = 0; k < uploads && this.ready.length && this.free.length; k++) {
      this.plant(this.ready.shift()!);
    }
    for (const b of this.near) b.length = 0;
    for (const m of this.models) m.geometry.instanceCount = 0;
    this.stats.models = 0;
    this.stats.squares = this.shown.size;
    const fields: { p: Part; f: number; d: number }[] = [];
    for (const p of this.shown) {
      if (away(p, at) > far) continue;
      const [o, e, s] = [0, 1, 2].map((k) => this.squares[p.slot * 3 + k]!) as THREE.Vector3[];
      o!.set(p.place.x - at.x, p.place.y - at.y, p.place.z - at.z);
      e!.set(p.side * p.stretch[0], 0, 0).applyQuaternion(p.turn);
      s!.set(0, 0, p.side * p.stretch[1]).applyQuaternion(p.turn);
      const reach = (p.side / FIELDS) * 0.7072 + 6;
      for (let f = 0; f < p.count.length; f++) {
        if (!p.count[f]) continue;
        const x = ((f % FIELDS) + 0.5) / FIELDS - 0.5;
        const y = (Math.floor(f / FIELDS) + 0.5) / FIELDS - 0.5;
        const c = this.spot.copy(o!).addScaledVector(e!, x).addScaledVector(s!, y);
        const half = (p.high[f]! - p.low[f]!) / 2;
        c.y += p.low[f]! + half;
        const d = Math.max(0, c.length() - reach);
        if (d > far) continue;
        this.sphere.center.copy(c);
        this.sphere.radius = Math.hypot(reach, half);
        if (!frustum.intersectsSphere(this.sphere)) continue;
        const b = Math.min(BUCKETS - 1, Math.floor(Math.sqrt(d / far) * BUCKETS));
        if (d < this.nearest.value) this.takeModels(p, f, frustum);
        this.near[b]!.push(fields.length);
        fields.push({ p, f, d });
      }
    }
    // Near fields first: what they hide is not shaded again.
    let n = 0;
    this.stats.trees = 0;
    for (const bucket of this.near) {
      for (const k of bucket) {
        const { p, f, d } = fields[k]!;
        const before = n;
        n = this.fill(this.bunches, n, MOST, p, f, d);
        this.stats.trees += (n - before) * BUNCH;
      }
    }
    const g = this.mesh.geometry;
    g.instanceCount = n;
    this.mesh.visible = n > 0;
    const a = g.getAttribute('aBunch') as THREE.InstancedBufferAttribute;
    a.clearUpdateRanges();
    a.addUpdateRange(0, n * 4);
    a.needsUpdate = true;
    for (const m of this.models) {
      const count = m.geometry.instanceCount;
      m.visible = count > 0;
      const trees = m.geometry.getAttribute('aTree') as THREE.InstancedBufferAttribute;
      trees.clearUpdateRanges();
      trees.addUpdateRange(0, count * 2);
      trees.needsUpdate = true;
      this.stats.models += count;
    }
  }

  /** Lists the trees around a place of the local frame for a map of their shadows. */
  aimCaster(at: Vec3, middle: Vec3, reach: number): void {
    const g = this.caster.geometry;
    const a = g.getAttribute('aBunch') as THREE.InstancedBufferAttribute;
    const far = this.mesh.material.uniforms['uFar']!.value as number;
    let n = 0;
    for (const p of this.shown) {
      if (away(p, middle) > reach) continue;
      for (let f = 0; f < p.count.length && n < MOST_CAST; f++) {
        const all = p.count[f]!;
        if (!all) continue;
        const x = p.place.x + (((f % FIELDS) + 0.5) / FIELDS - 0.5) * p.side;
        const z = p.place.z + ((Math.floor(f / FIELDS) + 0.5) / FIELDS - 0.5) * p.side;
        const wide = (p.side / FIELDS) * 0.7072;
        if (Math.hypot(x - middle.x, z - middle.z) > reach + wide) continue;
        const d = Math.max(0, Math.hypot(x - at.x, z - at.z, middle.y - at.y) - wide);
        if (d > far) continue;
        n = this.fill(a.array as Float32Array, n, MOST_CAST, p, f, d);
      }
    }
    g.instanceCount = n;
    a.clearUpdateRanges();
    a.addUpdateRange(0, 4 * n);
    a.needsUpdate = true;
  }

  /** Adds the bunches of one field to a list and returns its new length. */
  private fill(out: Float32Array, n: number, most: number, p: Part, f: number, d: number): number {
    const all = p.count[f]!;
    // The extra makes sure that all of a near field are full-grown.
    const limit = d < FULL ? all * 1.3 + 2 : all * 1.3 * (FULL / d) ** 1.15 + 2;
    const last = Math.min(all, Math.ceil(limit));
    for (let from = 0; from < last && n < most; from += BUNCH, n++) {
      out[4 * n] = p.first[f]! + from;
      out[4 * n + 1] = from;
      out[4 * n + 2] = Math.min(limit, 60_000);
      // Trees after the last one of a field belong to the next.
      out[4 * n + 3] = p.slot + (last - from < BUNCH ? (last - from) / 32 : 0.75);
    }
    return n;
  }

  /** Lists the trees of a field that stand near enough for a model. */
  private takeModels(p: Part, f: number, frustum: THREE.Frustum): void {
    const [o, e, s] = [0, 1, 2].map((k) => this.squares[p.slot * 3 + k]!) as THREE.Vector3[];
    const { center } = this.sphere;
    for (let k = p.first[f]!, end = k + p.count[f]!; k < end; k++) {
      const [place, foot] = [p.data[4 * k]!, p.data[4 * k + 1]!];
      center.copy(o!).addScaledVector(e!, (place & 0xffff) / 32768 - 0.5);
      center.addScaledVector(s!, (place >>> 16) / 32768 - 0.5);
      center.y += (foot & 0xffff) * 0.1 - 100;
      if (center.lengthSq() > this.nearest.value ** 2) continue;
      const half = ((foot >>> 16) & 255) * 0.2;
      center.y += half;
      this.sphere.radius = half * 1.5 + 2;
      if (!frustum.intersectsSphere(this.sphere)) continue;
      const g = this.models[foot >>> 24]!.geometry;
      if (g.instanceCount >= MOST_MODELS) continue;
      const trees = g.getAttribute('aTree') as THREE.InstancedBufferAttribute;
      trees.setXY(g.instanceCount++, k, p.slot);
    }
  }

  private choose(at: Vec3, far: number): void {
    const wanted: { p: Part; d: number }[] = [];
    this.stats.waiting = 0;
    for (const p of this.parts) {
      const d = away(p, at);
      if (p.state === 'here' && d > far * 1.15 + 500) this.drop(p);
      if (d <= far + 300) wanted.push({ p, d });
    }
    wanted.sort((a, b) => a.d - b.d);
    // There is room for so many squares only: farther ones make way for nearer ones.
    wanted.splice(SLOTS);
    const missing = wanted.filter((w) => w.p.state !== 'here');
    if (missing.length > this.free.length) {
      const near = new Set(wanted.map((w) => w.p));
      for (const p of this.shown) if (!near.has(p)) this.drop(p);
    }
    for (const { p } of missing) {
      if (this.count <= 1) this.planned += p.bytes;
      this.stats.waiting++;
    }
    for (const { p } of missing.filter((w) => w.p.state === 'idle')) {
      const slot = this.workers.reduce((a, b) => (b.busy < a.busy ? b : a));
      if (slot.busy >= 2) break;
      slot.busy++;
      p.state = 'asked';
      const { id, url, x, y } = p;
      const below = this.below(x, y);
      const span = tileSpan(this.zoom);
      const [west, north] = [tileU(this.zoom, x), tileV(this.zoom, y)];
      const bare = this.bare.filter(
        ([u, v]) =>
          u! > west - EDGE &&
          u! < west + span + EDGE &&
          v! < north + EDGE &&
          v! > north - span - EDGE,
      );
      const job: TreeJob = { id, url, z: this.zoom, x, y, below, bare };
      slot.worker.postMessage(job);
    }
  }

  private readonly bare: number[][];

  /** Ground tiles under a square: its four children where the pack has them, or a coarser one. */
  private below(x: number, y: number): Below[] {
    const as = ({ z, x, y, hash }: TileInfo): Below => ({
      z,
      x,
      y,
      url: new URL(`${this.tiles}ground/${z}/${x}/${y}.${hash}.tile`, location.href).href,
    });
    for (let z = this.zoom; z > 0; z--) {
      const k = 2 ** (this.zoom - z);
      const t = this.tree.all.get(tileKey(z, Math.floor(x / k), Math.floor(y / k)));
      if (t) return (t.z === this.zoom && t.children ? t.children : [t]).map(as);
    }
    return [];
  }

  private plant({ part, planted }: { part: Part; planted: Planted }): void {
    const { gl } = this;
    const { count, low, high } = planted;
    const [w, h] = LAYER;
    const total = planted.data.length / 4;
    let data = planted.data;
    const first = new Uint32Array(count.length);
    const share = Math.min(1, (w * h) / Math.max(1, total));
    if (share < 1) data = new Uint32Array(w * h * 4);
    let [from, to] = [0, 0];
    for (let f = 0; f < count.length; f++) {
      const all = count[f]!;
      first[f] = to;
      if (share < 1) {
        // Too many for a layer: the smallest of each field stay away.
        count[f] = Math.floor(all * share);
        data.set(planted.data.subarray(from * 4, (from + count[f]!) * 4), to * 4);
      }
      from += all;
      to += count[f]!;
    }
    const slot = this.free.pop()!;
    const { state } = this.renderer;
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    const a = gl.TEXTURE_2D_ARRAY;
    state.bindTexture(a, this.texture!.sourceTexture as WebGLTexture);
    const rows = Math.max(1, Math.ceil(to / w));
    const full = data.length === rows * w * 4 ? data : new Uint32Array(rows * w * 4);
    if (full !== data) full.set(data.subarray(0, Math.min(data.length, full.length)));
    gl.texSubImage3D(a, 0, 0, 0, slot, w, rows, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, full);
    Object.assign(part, { state: 'here', slot, first, count, low, high, data });
    this.shown.add(part);
    this.version++;
  }

  private drop(p: Part): void {
    if (p.slot >= 0) this.free.push(p.slot);
    this.shown.delete(p);
    Object.assign(p, { state: 'idle', slot: -1, low: NONE, high: NONE, data: new Uint32Array() });
  }

  dispose(): void {
    for (const { worker } of this.workers) worker.terminate();
    if (this.texture) this.gl.deleteTexture(this.texture.sourceTexture as WebGLTexture);
    (this.mesh.material.uniforms['uTreePictures']!.value as THREE.Texture).dispose();
    (this.models[0]!.material.uniforms['uTufts']!.value as THREE.Texture).dispose();
    for (const m of [this.mesh, this.caster, ...this.models]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
