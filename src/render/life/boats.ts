import * as THREE from 'three';
import type { LocalFrame, Vec3 } from '../../sim/math/geo.ts';
import { type Airfield, readAirfield } from '../../world/airfields.ts';
import { BOATS, boatAt, type HarborIndex, type Mover, movers } from '../../world/harbors.ts';
import { luck } from '../../world/cars.ts';
import { markCast, markMaterial } from '../city/landmarks.ts';
import { castMaterial } from '../scene-shadow.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { away, layOut, passing, type Square, square } from '../squares.ts';
import { BOAT_FRAGMENT, BOAT_VERTEX, WAKE_FRAGMENT, WAKE_VERTEX } from './shaders.ts';

/** Harbors are loaded this close to the camera and let go beyond the second distance, m. */
const LOAD = 6500;
const LEAVE = 9000;
const THIN = 1300;
/** How far boats at piers are seen, m, and the kinds that are on their way. */
const MOORED = 2600;
const SEEN: Record<string, number> = { sailing: 6500, ferry: 14_000, cargo: 40_000 };
const AGAIN = 10_000;

export interface BoatShapes {
  index: {
    corners: number;
    kinds: { name: string; length: number; beam: number; from: number; triangles: number }[];
  };
  mesh: ArrayBuffer;
}

export async function loadBoats(folder: string): Promise<BoatShapes> {
  const [index, mesh] = await Promise.all(
    ['index.json', 'boats.mesh'].map(async (name) => {
      const reply = await fetch(folder + name);
      if (!reply.ok) throw new Error('The boats could not be loaded.');
      return reply;
    }),
  );
  return { index: (await index!.json()) as BoatShapes['index'], mesh: await mesh!.arrayBuffer() };
}

interface Harbor extends Square {
  url: string;
  state: 'idle' | 'asked' | 'here';
  group: THREE.Group;
  piers: THREE.Mesh | null;
  header: Airfield['header'] | null;
}

/** Piers with their boats, and the ships that sail around. */
export class Boats {
  readonly group = new THREE.Group();
  onDraw: () => void = () => {};
  onWake: () => void = () => {};
  waiting = 0;
  /** Counts up with every harbor that arrives. */
  version = 0;
  private readonly harbors: Harbor[] = [];
  private readonly ships: Mover[];
  private readonly solid: THREE.ShaderMaterial;
  private readonly solidCast = markCast();
  private readonly wood: THREE.ShaderMaterial;
  private readonly woodCast: THREE.ShaderMaterial;
  private readonly corners: { position: THREE.BufferAttribute; aColor: THREE.BufferAttribute };
  private readonly faces: THREE.BufferAttribute;
  private readonly kinds: BoatShapes['index']['kinds'];
  private readonly sailing: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>[] = [];
  private readonly wakes: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private frame: LocalFrame | null = null;
  private count = 0;

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    noiseOrigin: THREE.IUniform,
    index: HarborIndex | null,
    address: string,
    shapes: BoatShapes,
  ) {
    this.solid = markMaterial(shared, ground);
    const uniforms = {
      ...pick(shared, 'uSky', 'uNoise', 'uTime', ...SHADOW_KEYS, ...LIGHT_KEYS),
      ...ground,
      uNoiseOrigin: noiseOrigin,
    };
    const material = (far: number) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: BOAT_VERTEX,
        fragmentShader: BOAT_FRAGMENT,
        uniforms: { ...uniforms, uOrigin: { value: new THREE.Vector3() }, uFar: { value: far } },
        side: THREE.DoubleSide,
      });
    this.wood = material(MOORED);
    this.woodCast = castMaterial(BOAT_VERTEX, this.wood.uniforms);
    const n = shapes.index.corners;
    this.kinds = shapes.index.kinds;
    this.corners = {
      position: new THREE.BufferAttribute(new Float32Array(shapes.mesh, 0, 3 * n), 3),
      aColor: new THREE.BufferAttribute(new Uint8Array(shapes.mesh, 12 * n, 4 * n), 4),
    };
    this.faces = new THREE.BufferAttribute(new Uint32Array(shapes.mesh, 16 * n), 1);
    this.ships = index ? movers(index) : [];
    for (const name of Object.keys(SEEN)) {
      const mesh = new THREE.Mesh(this.shape(name, this.ships.length), material(SEEN[name]!));
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.renderOrder = 11;
      mesh.onBeforeRender = () => this.onDraw();
      this.sailing.push(mesh);
      this.group.add(mesh);
    }
    const w = new THREE.InstancedBufferGeometry();
    const steps = 24;
    const points = Array.from({ length: steps + 1 }, (_, k) => {
      const x = (k / steps) ** 1.6;
      return [x, -1, 0, x, 0, 0, x, 1, 0];
    }).flat();
    const index_ = Array.from({ length: steps }, (_, k) =>
      [0, 1].flatMap((s) => {
        const a = 3 * k + s;
        return [a, a + 1, a + 4, a, a + 4, a + 3];
      }),
    ).flat();
    w.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    w.setIndex(index_);
    for (const name of ['aSpot', 'aWake']) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.ships.length * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      w.setAttribute(name, a);
    }
    w.instanceCount = 0;
    this.wakes = new THREE.Mesh(
      w,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: WAKE_VERTEX,
        fragmentShader: WAKE_FRAGMENT,
        uniforms: { ...uniforms, uOrigin: { value: new THREE.Vector3() } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
      }),
    );
    this.wakes.frustumCulled = false;
    // After the water, which it lies on.
    this.wakes.renderOrder = 22;
    this.wakes.onBeforeRender = () => this.onWake();
    this.group.add(this.wakes);
    for (const [x, y, tag] of index?.tiles ?? []) {
      this.harbors.push({
        ...square(index!.zoom, x, y),
        url: new URL(`${address}${x}_${y}.${tag}.things`, location.href).href,
        state: 'idle',
        group: new THREE.Group(),
        piers: null,
        header: null,
      });
    }
  }

  private shape(name: string, most: number): THREE.InstancedBufferGeometry {
    const kind = this.kinds[BOATS.indexOf(name as (typeof BOATS)[number])]!;
    const g = new THREE.InstancedBufferGeometry();
    for (const [n, a] of Object.entries(this.corners)) g.setAttribute(n, a);
    g.setIndex(this.faces);
    g.setDrawRange(3 * kind.from, 3 * kind.triangles);
    for (const n of ['aSpot', 'aBoat']) {
      g.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4));
    }
    g.instanceCount = 0;
    return g;
  }

  /** Everything the first picture needs has arrived. */
  get settled(): boolean {
    return !this.harbors.length || (this.count > 0 && this.waiting === 0);
  }

  /** `at` is the camera in the local frame, `time` in seconds. */
  update(frame: LocalFrame, at: Vec3, time: number): void {
    if (frame !== this.frame) {
      this.frame = frame;
      for (const h of this.harbors) layOut(h, frame);
    }
    this.count++;
    this.waiting = 0;
    for (const h of this.harbors) {
      const d = away(h, at);
      if (h.state === 'idle' && d < LOAD) void this.bring(h);
      if (h.state === 'asked') this.waiting++;
      if (h.state !== 'here') continue;
      if (d > LEAVE) {
        this.drop(h);
        continue;
      }
      h.group.position.set(h.place.x - at.x, h.place.y - at.y, h.place.z - at.z);
      h.group.quaternion.copy(h.turn);
      const { header } = h;
      h.piers!.geometry.setDrawRange(0, 3 * (d < THIN ? header!.triangles : header!.thick));
    }
    this.sail(frame, at, time);
  }

  /** Places everything that is on its way. */
  private sail(frame: LocalFrame, at: Vec3, time: number): void {
    const counts = new Map(this.sailing.map((m) => [m.name, 0]));
    const wake = this.wakes.geometry;
    const [ws, ww] = ['aSpot', 'aWake'].map((n) => wake.getAttribute(n)) as [
      THREE.InstancedBufferAttribute,
      THREE.InstancedBufferAttribute,
    ];
    let n = 0;
    for (const s of this.ships) {
      const { place, ahead, speed } = s.at(time);
      const p = frame.toLocal(place);
      const [x, y, z] = [p.x - at.x, p.y - at.y, p.z - at.z];
      const way = Math.hypot(x, y, z);
      if (way > SEEN[s.kind]!) continue;
      const q = frame.toLocal(ahead);
      const heading = Math.atan2(q.x - p.x, -(q.z - p.z));
      const mesh = this.sailing.find((m) => m.name === s.kind)!;
      const kind = this.kinds[BOATS.indexOf(s.kind)]!;
      const size = s.long / kind.length;
      const k = counts.get(s.kind)!;
      counts.set(s.kind, k + 1);
      const spot = mesh.geometry.getAttribute('aSpot') as THREE.InstancedBufferAttribute;
      const boat = mesh.geometry.getAttribute('aBoat') as THREE.InstancedBufferAttribute;
      // Sailing boats lean away from the wind.
      const lean = s.kind === 'sailing' ? -0.2 - 0.08 * Math.sin(time * 0.3 + s.chance) : 0;
      spot.setXYZW(k, x, y, z, heading);
      boat.setXYZW(k, size, luck(s.chance, 3), lean, speed);
      if (way < 9000 && speed > 0.5) {
        ws.setXYZW(n, x, y, z, heading);
        ww.setXYZW(n++, s.long / 2, kind.beam * size, speed, 0);
      }
    }
    for (const m of this.sailing) {
      m.geometry.instanceCount = counts.get(m.name)!;
      m.visible = m.geometry.instanceCount > 0;
      for (const a of ['aSpot', 'aBoat']) m.geometry.getAttribute(a).needsUpdate = true;
    }
    wake.instanceCount = n;
    this.wakes.visible = n > 0;
    ws.needsUpdate = ww.needsUpdate = true;
  }

  private async bring(h: Harbor): Promise<void> {
    h.state = 'asked';
    try {
      const reply = await fetch(h.url);
      if (!reply.ok) throw new Error(`${reply.status} for ${h.url}`);
      this.build(h, await readAirfield(await reply.arrayBuffer()));
      h.state = 'here';
    } catch {
      setTimeout(() => (h.state = 'idle'), AGAIN);
    }
  }

  private build(h: Harbor, { header, places, colors, faces }: Airfield): void {
    const g = new THREE.BufferGeometry();
    g.boundingSphere = new THREE.Box3().setFromArray(places).getBoundingSphere(new THREE.Sphere());
    g.setAttribute('position', passing(places, 3));
    g.setAttribute('aColor', passing(colors, 4));
    g.setIndex(new THREE.BufferAttribute(faces, 1));
    h.piers = new THREE.Mesh(g, this.solid);
    h.piers.userData['cast'] = this.solidCast;
    h.header = header;
    const meshes = [h.piers];
    const boats = header.boats ?? [];
    for (const name of ['sail', 'motor', 'skiff'] as const) {
      const those = boats.filter((b) => boatAt(b[3], b[4]) === name);
      if (!those.length) continue;
      const i = this.shape(name, those.length);
      const spot = i.getAttribute('aSpot') as THREE.InstancedBufferAttribute;
      const boat = i.getAttribute('aBoat') as THREE.InstancedBufferAttribute;
      const own = this.kinds[BOATS.indexOf(name)]!.length;
      const box = new THREE.Box3();
      those.forEach(([x, z, heading, long, chance], k) => {
        spot.setXYZW(k, x, -(x * x + z * z) / 1.2742e7, z, (heading * Math.PI) / 180);
        boat.setXYZW(k, long / own, (chance >> 8) / 256, 0, 0);
        box.expandByPoint(new THREE.Vector3(x, 0, z));
      });
      i.instanceCount = those.length;
      i.boundingSphere = box.expandByScalar(20).getBoundingSphere(new THREE.Sphere());
      const m = new THREE.Mesh(i, this.wood);
      m.userData['cast'] = this.woodCast;
      meshes.push(m);
    }
    for (const m of meshes) {
      m.renderOrder = 11;
      m.onBeforeRender = (_r, _s, _c, _g, material) => {
        // Boats at piers count from the middle of their square; its turn is too small to matter here.
        const u = (material as THREE.ShaderMaterial).uniforms['uOrigin'];
        if (u) {
          (u.value as THREE.Vector3).copy(h.group.position);
          (material as THREE.ShaderMaterial).uniformsNeedUpdate = true;
        }
        this.onDraw();
      };
      h.group.add(m);
    }
    this.group.add(h.group);
    this.version++;
  }

  private drop(h: Harbor): void {
    this.group.remove(h.group);
    for (const o of h.group.children) (o as THREE.Mesh).geometry.dispose();
    h.group.clear();
    Object.assign(h, { state: 'idle', piers: null, header: null });
  }

  dispose(): void {
    for (const h of this.harbors) if (h.state === 'here') this.drop(h);
    for (const m of [...this.sailing, this.wakes]) {
      m.geometry.dispose();
      m.material.dispose();
    }
    for (const m of [this.solid, this.solidCast, this.wood, this.woodCast]) m.dispose();
  }
}
