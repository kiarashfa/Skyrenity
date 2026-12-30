import * as THREE from 'three';
import type { Vec3 } from '../../sim/math/geo.ts';
import type { Airport } from '../../world/airports.ts';
import type { GroundMap } from '../../sim/math/ground-map.ts';
import { EARTH_A } from '../../sim/math/geo.ts';
import { GroundMap as Map3 } from '../../sim/math/ground-map.ts';
import { tileSpan, tileU, tileV } from '../../sim/math/mercator.ts';
import { TileLoader } from '../../world/tile-loader.ts';
import { GroundHeights, type TileInfo, type TileTree, waterMask } from '../../world/tiles.ts';
import type { TileResult } from '../../world/tile-worker.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import type { SunShadow } from '../sun-shadow.ts';
import { AircraftShadow } from './aircraft-shadow.ts';
import { AirportPaint } from './airport-paint.ts';
import { APRON_FRAGMENT, type Strokes } from './apron-map.ts';
import { GRID, TERRAIN_FRAGMENT, TERRAIN_VERTEX, WATER_FRAGMENT } from './shaders.ts';
import type { Land } from '../../world/land.ts';
import type { Fog } from '../clouds/fog.ts';
import { LandShadow } from './land-shadow.ts';
import { Water } from './water.ts';
import { GROUND_REPEAT, type GroundScans, groundUniforms } from './ground.ts';
import { TilePool } from './tile-pool.ts';

interface Loaded {
  layer: number;
  /** Some of it is water. */
  wet: boolean;
  used: number;
}

export interface TerrainView {
  /** Camera on the map, its height, and its position in the local frame. */
  u: number;
  v: number;
  height: number;
  position: Vec3;
  frustum: THREE.Frustum;
  /** Picture height in pixels divided by twice the tangent of half the view angle. */
  focal: number;
}

const MAX_TILES = 400;

/** The ground: a tree of map tiles, all drawn with one grid in one call. */
/** Tiles beyond this way have no fine lines, m. */
const LINES_REACH = 480;

export class Terrain {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly ground = new GroundHeights();
  readonly loader = new TileLoader();
  /** Screen pixels one picture pixel may cover before a finer tile is used. */
  texelPx = 1.3;
  uploadsPerFrame = 2;
  readonly stats = { drawn: 0, loaded: 0, missing: 0 };
  private readonly pool: TilePool;
  private readonly airports: AirportPaint;
  private readonly loaded = new Map<number, Loaded>();
  private readonly wanted = new Map<number, number>();
  private readonly requested = new Set<number>();
  private readonly ready: { tile: TileInfo; result: TileResult }[] = [];
  private readonly tiles = new Float32Array(MAX_TILES * 4);
  private readonly morphs = new Float32Array(MAX_TILES * 2);
  /** The same grid once more, for tiles with water only. */
  readonly waterMesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly wetTiles = new Float32Array(MAX_TILES * 4);
  private readonly wetMorphs = new Float32Array(MAX_TILES * 2);
  private wetCount = 0;
  /** And for those near an airport with fine lines on its pavement. */
  readonly apronMesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly apronTiles = new Float32Array(MAX_TILES * 4);
  private readonly apronMorphs = new Float32Array(MAX_TILES * 2);
  private apronCount = 0;
  private readonly sphere = new THREE.Sphere();
  private map!: GroundMap;
  private frame = 0;
  private count = 0;
  /** Above 1 when the view needs more tiles than fit: every level then ends closer to the camera. */
  private strain = 1;

  readonly craft: AircraftShadow;
  readonly land: LandShadow;
  readonly water: Water;

  constructor(
    renderer: THREE.WebGLRenderer,
    shared: Shared,
    private readonly tree: TileTree,
    private readonly address: string,
    layers: number,
    packed: boolean,
    airports: Airport[],
    shadow: SunShadow,
    scans: GroundScans,
    land: Land | null,
    fog: Fog,
  ) {
    this.land = new LandShadow(land, fog.uniforms);
    this.water = new Water(land, this.land.heights);
    this.craft = new AircraftShadow(shadow);
    this.airports = new AirportPaint(airports, renderer, 8);
    this.airports.follow(true);
    this.pool = new TilePool(renderer, layers, packed);
    const g = new THREE.InstancedBufferGeometry();
    const { points, index } = grid();
    g.setAttribute('position', new THREE.BufferAttribute(points, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    const wet = new THREE.InstancedBufferGeometry();
    wet.setAttribute('position', g.getAttribute('position'));
    wet.setIndex(g.getIndex());
    const apron = new THREE.InstancedBufferGeometry();
    apron.setAttribute('position', g.getAttribute('position'));
    apron.setIndex(g.getIndex());
    for (const [to, tiles, morphs] of [
      [g, this.tiles, this.morphs],
      [wet, this.wetTiles, this.wetMorphs],
      [apron, this.apronTiles, this.apronMorphs],
    ] as const) {
      to.setAttribute('aTile', new THREE.InstancedBufferAttribute(tiles, 4));
      to.setAttribute('aMorph', new THREE.InstancedBufferAttribute(morphs, 2));
      for (const k of ['aTile', 'aMorph']) {
        (to.getAttribute(k) as THREE.InstancedBufferAttribute).setUsage(THREE.DynamicDrawUsage);
      }
    }
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: TERRAIN_VERTEX,
      fragmentShader: TERRAIN_FRAGMENT,
      uniforms: {
        ...pick(shared, 'uSky', 'uGray', 'uNoise', 'uTime', ...SHADOW_KEYS, ...LIGHT_KEYS),
        uHeights: { value: this.pool.heights },
        uSurface: { value: this.pool.surface },
        uPicture: { value: this.pool.picture },
        uMapQ: { value: new Float32Array(6) },
        uMapP: { value: new Float32Array(6) },
        uMapFrame: { value: new THREE.Vector4() },
        uMapBend: { value: new THREE.Vector2() },
        uCamera: { value: new THREE.Vector3() },
        uNoiseOrigin: { value: new THREE.Vector2() },
        uGroundOrigin: { value: new THREE.Vector2() },
        ...groundUniforms(scans, this.pool.kinds),
        ...this.airports.uniforms,
        ...this.land.uniforms,
        ...this.craft.uniforms,
      },
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.waterMesh = new THREE.Mesh(
      wet,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: TERRAIN_VERTEX,
        fragmentShader: WATER_FRAGMENT,
        // The same uniforms, not copies: both passes always see the same map.
        uniforms: { ...material.uniforms, ...this.water.uniforms },
        transparent: true,
        depthWrite: false,
        // A little closer than the ground of the same tile.
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    this.waterMesh.frustumCulled = false;
    this.apronMesh = new THREE.Mesh(
      apron,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: TERRAIN_VERTEX,
        fragmentShader: APRON_FRAGMENT,
        uniforms: { ...material.uniforms, ...this.airports.fine.uniforms },
        transparent: true,
        depthWrite: false,
        // The picture below times this one.
        blending: THREE.CustomBlending,
        blendSrc: THREE.DstColorFactor,
        blendDst: THREE.ZeroFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    this.apronMesh.frustumCulled = false;
  }

  get poolBytes(): number {
    return this.pool.bytes;
  }

  get triangles(): number {
    return this.count * (GRID * GRID * 2 + GRID * 8);
  }

  /** Called with a new map whenever the anchor of the local frame moves. */
  setMap(map: GroundMap, shift: Vec3 | null): void {
    this.map = map;
    const f = map.frame;
    this.airports.setFrame(f);
    this.land.setMap(map);
    // Map radians to meters along the ground, at the latitude of the anchor.
    const { x, y } = this.land.uniforms.uLandAt.value;
    const meter = 1 / (EARTH_A * f.cos);
    this.water.uniforms.uLandMeter.value.set(x * meter, y * meter);
    const u = this.mesh.material.uniforms;
    (u['uMapQ']!.value as Float32Array).set(map.q);
    (u['uMapP']!.value as Float32Array).set(map.p);
    (u['uMapFrame']!.value as THREE.Vector4).set(f.q0, f.sin, f.cos, 1 / Map3.range);
    (u['uMapBend']!.value as THREE.Vector2).set(map.bendEast, map.bendNorth);
    // The close-up noise must not jump when the anchor does. It repeats well within this length.
    const o = u['uNoiseOrigin']!.value as THREE.Vector2;
    if (shift) o.set((o.x + shift.x) % 1e6, (o.y + shift.z) % 1e6);
    const g = u['uGroundOrigin']!.value as THREE.Vector2;
    if (shift) g.set((g.x + shift.x) % GROUND_REPEAT, (g.y + shift.z) % GROUND_REPEAT);
  }

  /** Bytes of all tiles that a picture from here needs, whether they have arrived or not. */
  plan(view: TerrainView): number {
    let bytes = 0;
    const look = (t: TileInfo): void => {
      bytes += t.bytes;
      const range = this.range(t.z, view);
      if (t.children && this.distance(t, view) < (this.visible(t, view) ? range : range * 0.5)) {
        t.children.forEach(look);
      }
    };
    this.tree.roots.forEach(look);
    return bytes;
  }

  update(view: TerrainView): void {
    this.frame++;
    this.count = this.wetCount = this.apronCount = 0;
    this.stats.missing = 0;
    this.wanted.clear();
    const p = view.position;
    this.airports.update({ x: p.x, y: view.height, z: p.z });
    (this.mesh.material.uniforms['uCamera']!.value as THREE.Vector3).set(p.x, p.y, p.z);
    for (const r of this.tree.roots) {
      if (this.loaded.has(r.key)) this.visit(r, view);
      else this.want(r, 0);
    }
    this.upload();
    if (this.frame % 30 === 0 && this.strain > 1) {
      let used = 0;
      for (const l of this.loaded.values()) if (l.used === this.frame) used++;
      if (used < this.pool.layers * 0.75) this.strain = Math.max(1, this.strain * 0.97);
    }
    for (const id of this.loader.reorder((id) => this.wanted.get(id) ?? null)) {
      this.requested.delete(id);
    }
    for (const [key, priority] of this.wanted) {
      if (!this.requested.has(key) && !this.loaded.has(key)) this.request(key, priority);
    }
    for (const [mesh, count] of [
      [this.mesh, this.count],
      [this.waterMesh, this.wetCount],
      [this.apronMesh, this.apronCount],
    ] as const) {
      mesh.geometry.instanceCount = count;
      mesh.visible = count > 0;
      for (const k of ['aTile', 'aMorph']) {
        const a = mesh.geometry.getAttribute(k) as THREE.InstancedBufferAttribute;
        a.clearUpdateRanges();
        a.addUpdateRange(0, count * a.itemSize);
        a.needsUpdate = true;
      }
    }
    this.stats.drawn = this.count;
    this.stats.loaded = this.loaded.size;
  }

  /** Distance at which tiles of this level take over from their parents. */
  private range(z: number, view: TerrainView): number {
    const meters = tileSpan(z) * this.map.frame.q0;
    return ((meters / 512) * view.focal) / (this.texelPx * this.strain);
  }

  private distance(t: TileInfo, view: TerrainView): number {
    const span = tileSpan(t.z);
    const west = tileU(t.z, t.x);
    const north = tileV(t.z, t.y);
    const du = Math.max(west - view.u, 0, view.u - west - span);
    const dv = Math.max(north - span - view.v, 0, view.v - north);
    const up = Math.max(view.height - t.high, 0, t.low - view.height);
    return Math.hypot(Math.hypot(du, dv) * this.map.frame.q0, up);
  }

  private visible(t: TileInfo, view: TerrainView): boolean {
    const half = tileSpan(t.z) / 2;
    const middle = (t.low + t.high) / 2;
    const c = this.map.toLocal(tileU(t.z, t.x) + half, tileV(t.z, t.y) - half, middle);
    const p = view.position;
    this.sphere.center.set(c.x - p.x, c.y - p.y, c.z - p.z);
    const edge = half * this.map.frame.q0;
    // The middle of a large tile stands higher than its corners.
    const bulge = (edge * edge) / 6.3e6;
    this.sphere.radius = Math.hypot(edge * 1.5, (t.high - t.low) / 2 + bulge);
    return view.frustum.intersectsSphere(this.sphere);
  }

  /**
   * The finest loaded tiles within `reach` meters of a place, coarse ones first, as the vertex shader
   * takes them. Returns how many.
   */
  under(u: number, v: number, reach: number, out: Float32Array): number {
    const r = reach / this.map.frame.q0;
    const found: TileInfo[] = [];
    const look = (t: TileInfo): void => {
      const [span, west, north] = [tileSpan(t.z), tileU(t.z, t.x), tileV(t.z, t.y)];
      if (u + r < west || u - r > west + span || v - r > north || v + r < north - span) return;
      if (t.children?.every((c) => this.loaded.has(c.key))) t.children.forEach(look);
      else found.push(t);
    };
    for (const t of this.tree.roots) if (this.loaded.has(t.key)) look(t);
    found.sort((a, b) => a.z - b.z);
    const some = found.slice(-out.length / 4);
    some.forEach((t, k) =>
      out.set(
        [
          tileU(t.z, t.x) - this.map.u0,
          tileV(t.z, t.y) - this.map.v0,
          tileSpan(t.z),
          this.loaded.get(t.key)!.layer,
        ],
        k * 4,
      ),
    );
    return some.length;
  }

  private want(t: TileInfo, priority: number): void {
    this.wanted.set(t.key, priority);
  }

  private visit(t: TileInfo, view: TerrainView): void {
    const own = this.loaded.get(t.key)!;
    const seen = this.visible(t, view);
    own.used = this.frame;
    const d = this.distance(t, view);
    const range = this.range(t.z, view);
    // Tiles behind the camera are kept ready too, but only close ones.
    if (t.children && d < (seen ? range : range * 0.5)) {
      const priority = d / range + (seen ? 0 : 2) + t.z * 0.02;
      let complete = true;
      for (const c of t.children) {
        const l = this.loaded.get(c.key);
        if (l) l.used = this.frame;
        else {
          complete = false;
          this.want(c, priority);
        }
      }
      if (complete) {
        for (const c of t.children) this.visit(c, view);
        return;
      }
      if (seen) this.stats.missing++;
    }
    if (!seen || this.count >= MAX_TILES) return;
    const end = t.parent ? this.range(t.z - 1, view) : 1e9;
    const start = end * 0.72;
    const span = tileSpan(t.z);
    this.tiles.set(
      [tileU(t.z, t.x) - this.map.u0, tileV(t.z, t.y) - this.map.v0, span, own.layer],
      this.count * 4,
    );
    this.morphs.set([start, 1 / (end - start)], this.count * 2);
    if (own.wet) {
      this.wetTiles.set(this.tiles.subarray(this.count * 4, this.count * 4 + 4), this.wetCount * 4);
      this.wetMorphs.set([start, 1 / (end - start)], this.wetCount * 2);
      this.wetCount++;
    }
    if (d < LINES_REACH && this.airports.uniforms.uLines.value.z > 0) {
      this.apronTiles.set(
        this.tiles.subarray(this.count * 4, this.count * 4 + 4),
        this.apronCount * 4,
      );
      this.apronMorphs.set([start, 1 / (end - start)], this.apronCount * 2);
      this.apronCount++;
    }
    this.count++;
  }

  /** Lines and markings of the airports. */
  paintAprons(plans: readonly Strokes[]): void {
    this.airports.fine.use(plans);
  }

  private request(key: number, priority: number): void {
    const t = this.tree.all.get(key)!;
    this.requested.add(key);
    const cell = (tileSpan(t.z) / 128) * 6.371e6;
    const lat = Math.atan(Math.sinh(tileV(t.z, t.y) - tileSpan(t.z) / 2));
    const size = cell * Math.cos(lat);
    this.loader.stats.bytes += t.bytes;
    this.loader.request(
      {
        id: key,
        url: `${this.address}ground/${t.z}/${t.x}/${t.y}.${t.hash}.tile`,
        packed: this.pool.packed,
        cellEast: size,
        cellNorth: size,
      },
      priority,
      (result) => {
        if (result) {
          this.ready.push({ tile: t, result });
        }
        // A failed tile may be asked for again after a while.
        else setTimeout(() => this.requested.delete(key), 5000);
      },
    );
  }

  private upload(): void {
    for (let n = 0; n < this.uploadsPerFrame && this.ready.length; n++) {
      if (!this.pool.available && !this.evict()) {
        this.strain = Math.min(6, this.strain * 1.08);
        return;
      }
      const { tile, result } = this.ready.shift()!;
      const water = waterMask(result.surface);
      let wet = false;
      for (let k = 2; k < result.surface.length && !wet; k += 4) wet = result.surface[k]! > 80;
      this.loaded.set(tile.key, { layer: this.pool.upload(result), used: this.frame, wet });
      this.ground.add(tile, result.heights, water);
      this.requested.delete(tile.key);
    }
  }

  /** Frees the layer that was not needed for the longest time. */
  private evict(): boolean {
    let oldest: TileInfo | null = null;
    let used = this.frame - 2;
    for (const [key, l] of this.loaded) {
      if (l.used >= used) continue;
      const t = this.tree.all.get(key)!;
      // A tile with loaded children stays, so that there is always something to fall back to.
      if (t.children?.some((c) => this.loaded.has(c.key))) continue;
      used = l.used;
      oldest = t;
    }
    if (!oldest) return false;
    this.pool.release(this.loaded.get(oldest.key)!.layer);
    this.loaded.delete(oldest.key);
    this.ground.remove(oldest);
    return true;
  }

  /** Nothing that the current view asks for is still on its way. */
  get settled(): boolean {
    return this.count > 0 && this.wanted.size === 0 && this.ready.length === 0;
  }

  dispose(): void {
    this.loader.dispose();
    this.pool.dispose();
    this.airports.dispose();
    this.land.dispose();
    this.water.dispose();
    for (const m of [this.mesh, this.waterMesh]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

/** Grid points with a strip hanging down around the edge, which hides gaps between levels. */
function grid(): { points: Float32Array; index: Uint16Array } {
  const n = GRID + 1;
  const points: number[] = [];
  const index: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) points.push(i, j, 0);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const a = j * n + i;
      index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  const edge = (at: (k: number) => [number, number]) => {
    const first = points.length / 3;
    for (let k = 0; k < n; k++) points.push(...at(k), 1);
    for (let k = 0; k < GRID; k++) {
      const [i, j] = at(k);
      const [i2, j2] = at(k + 1);
      const [a, b] = [j * n + i, j2 * n + i2];
      // Facing away from the tile: a skirt is seen from its neighbors.
      index.push(a, first + k, b, b, first + k, first + k + 1);
    }
  };
  edge((k) => [GRID - k, 0]);
  edge((k) => [k, GRID]);
  edge((k) => [0, k]);
  edge((k) => [GRID, GRID - k]);
  return { points: new Float32Array(points), index: new Uint16Array(index) };
}
