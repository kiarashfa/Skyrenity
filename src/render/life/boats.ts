import * as THREE from 'three';
import { type Files, getData } from '../../platform/data.ts';
import type { LocalFrame, Vec3 } from '../../sim/math/geo.ts';
import { type Airfield, readAirfield } from '../../world/airfields.ts';
import {
  boatAt,
  type BoatKind,
  type HarborIndex,
  type Mover,
  movers,
} from '../../world/harbors.ts';
import { luck } from '../../world/cars.ts';
import { markCast, markMaterial } from '../city/landmarks.ts';
import { castMaterial } from '../scene-shadow.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { truePlace } from '../../world/true-place.ts';
import { away, layOut, passing, type Square, square } from '../squares.ts';
import {
  BLOCKS,
  BOAT_FRAGMENT,
  BOAT_VERTEX,
  SHADE_FRAGMENT,
  SHADE_VERTEX,
  WAKE_FRAGMENT,
  WAKE_VERTEX,
} from './boat-shaders.ts';
import { BoatLamps, type ShipLamp, shipLamps } from './boat-lamps.ts';
import { shadeMaterial, shadeShape } from './shade.ts';
import { loadShapes, type Shapes, ShapeStore } from './shapes.ts';

/** Harbors are loaded this close to the camera and let go beyond the second distance, m. */
const LOAD = 6500;
const LEAVE = 9000;
const THIN = 1300;
/** How far boats at piers are seen, m, and the kinds that are on their way. */
const MOORED = 2600;
const SEEN = {
  sailing: 6500,
  ferry: 14_000,
  container: 40_000,
  feeder: 32_000,
  tanker: 34_000,
  bulker: 28_000,
} as const;
type Sailing = keyof typeof SEEN;
const BERTHED = ['sail', 'motor', 'skiff'] as const;
/** Boats at piers get their fine shape this close to the camera, m, and only so many of each kind. */
const FINE = 230;
const MOST_FINE = 220;
const AGAIN = 10_000;

type Block = [number, number, number, number, number, number];

interface Kind {
  length: number;
  /** Half width at the water, m. */
  beam: number;
  /** Blocks that throw shadows on the ship itself, and on the water. */
  boxes: Block[];
  shade: Block[];
  boot: number;
}

type Boat = THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

/** Corners of blocks as numbers for a shader. */
function corners(blocks: Block[]): THREE.Vector3[] {
  const all = blocks.flatMap((b) => [
    new THREE.Vector3(...b.slice(0, 3)),
    new THREE.Vector3(...b.slice(3)),
  ]);
  while (all.length < 2 * BLOCKS) all.push(new THREE.Vector3());
  return all;
}

export type BoatShapes = Shapes<Kind>;

export const loadBoats = (files: Files): Promise<BoatShapes> =>
  loadShapes<Kind>(files, 'boats.mesh');

interface Harbor extends Square {
  bytes: number;
  url: string;
  state: 'idle' | 'asked' | 'here';
  group: THREE.Group;
  piers: THREE.Mesh | null;
  header: Airfield['header'] | null;
  /** Its boats by kind. */
  boats: Map<BoatKind, THREE.InstancedBufferGeometry>;
}

/** Piers with their boats, and the ships that sail around. */
export class Boats {
  readonly group = new THREE.Group();
  onDraw: () => void = () => {};
  onWake: () => void = () => {};
  waiting = 0;
  /** Bytes of everything that the first picture needs from here. */
  planned = 0;
  /** Counts up with every harbor that arrives. */
  version = 0;
  private readonly harbors: Harbor[] = [];
  private readonly ships: Mover[];
  private readonly solid: THREE.ShaderMaterial;
  private readonly solidCast = markCast();
  private readonly wood: THREE.ShaderMaterial;
  private readonly woodCast: THREE.ShaderMaterial;
  private readonly shapes: ShapeStore<Kind>;
  /** Ships on their way and their shadows, by kind. */
  private readonly sailing = new Map<Sailing, { ship: Boat; shade: Boat }>();
  /** Boats at the nearest piers. */
  private readonly fine = new Map<BoatKind, Boat>();
  private readonly wakes: Boat;
  private readonly lamps: BoatLamps;
  private readonly around = new THREE.Sphere();
  private readonly lampsOf = new Map<Sailing, ShipLamp[]>();
  private frame: LocalFrame | null = null;
  private count = 0;
  private readonly wind: { value: THREE.Vector4 };

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    noiseOrigin: THREE.IUniform,
    index: HarborIndex | null,
    address: string,
    shapes: BoatShapes,
    /** How many lamps are on, height of the eye above the sea, place of the waves. */
    lit: { uLit: { value: number }; uAbove: THREE.IUniform; uSea: THREE.IUniform },
  ) {
    this.lamps = new BoatLamps(shared, lit);
    this.wind = shared.uAir;
    for (const o of [this.lamps.points, this.lamps.mirrored]) {
      o.onBeforeRender = () => this.onWake();
      this.group.add(o);
    }
    this.solid = markMaterial(shared, ground);
    const uniforms = {
      ...pick(shared, 'uSky', 'uGray', 'uNoise', 'uTime', ...SHADOW_KEYS, ...LIGHT_KEYS),
      ...ground,
      uNoiseOrigin: noiseOrigin,
    };
    const material = (near: number, far: number, kind?: Kind) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: BOAT_VERTEX,
        fragmentShader: BOAT_FRAGMENT,
        uniforms: {
          ...uniforms,
          uOrigin: { value: new THREE.Vector3() },
          uNear: { value: near },
          uFar: { value: far },
          uOwn: { value: corners(kind?.boxes ?? []) },
          uOwnCount: { value: kind?.boxes.length ?? 0 },
          uBoot: { value: kind?.boot ?? 0 },
        },
        side: THREE.DoubleSide,
      });
    this.wood = material(FINE, MOORED);
    this.woodCast = castMaterial(BOAT_VERTEX, this.wood.uniforms);
    this.shapes = new ShapeStore(shapes);
    this.ships = index ? movers(index) : [];
    const place = (name: string, g: THREE.InstancedBufferGeometry, m: THREE.ShaderMaterial) => {
      const mesh: Boat = new THREE.Mesh(g, m);
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.renderOrder = 11;
      mesh.onBeforeRender = () => this.onDraw();
      this.group.add(mesh);
      return mesh;
    };
    for (const name of Object.keys(SEEN) as Sailing[]) {
      const most = this.ships.filter((s) => s.kind === name).length;
      if (!most) continue;
      const kind = this.shapes.kinds.get(name)!;
      this.lampsOf.set(name, shipLamps(kind.length, kind.shade, name === 'sailing'));
      const ship = place(name, this.shape(name, most), material(0, SEEN[name], kind));
      const g = shadeShape(
        ['aSpot', 'aBoat'].map((a) => [a, ship.geometry.getAttribute(a) as THREE.BufferAttribute]),
      );
      const all = corners(kind.shade);
      const span = new THREE.Box3().setFromPoints(all);
      const shade = place(
        `${name} shadow`,
        g,
        shadeMaterial(SHADE_VERTEX, SHADE_FRAGMENT, {
          ...uniforms,
          uOrigin: { value: new THREE.Vector3() },
          uSpan: { value: [span.min, span.max] },
          uShade: { value: all },
          uShadeCount: { value: kind.shade.length },
        }),
      );
      // After the water, before the foam.
      shade.renderOrder = 21;
      shade.onBeforeRender = () => this.onWake();
      this.sailing.set(name, { ship, shade });
    }
    const close = material(0, FINE);
    for (const name of BERTHED) {
      this.fine.set(name, place(`${name} near`, this.shape(`${name}-near`, MOST_FINE), close));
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
    for (const [x, y, tag, bytes] of index?.tiles ?? []) {
      this.harbors.push({
        ...square(index!.zoom, x, y),
        bytes,
        url: new URL(`${address}${x}_${y}.${tag}.things`, location.href).href,
        state: 'idle',
        group: new THREE.Group(),
        piers: null,
        header: null,
        boats: new Map(),
      });
    }
  }

  private shape(name: string, most: number): THREE.InstancedBufferGeometry {
    const g = this.shapes.geometry(name);
    for (const n of ['aSpot', 'aBoat']) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4);
      g.setAttribute(n, a);
    }
    return g;
  }

  get later(): THREE.Material[] {
    return [this.solid, this.solidCast, this.wood, this.woodCast, ...this.lamps.materials];
  }

  /** Everything the first picture needs has arrived. */
  get settled(): boolean {
    return !this.harbors.length || (this.count > 0 && this.waiting === 0);
  }

  /** `at` is the camera in the local frame, `time` in seconds. */
  update(frame: LocalFrame, at: Vec3, time: number, view: THREE.Frustum): void {
    if (frame !== this.frame) {
      this.frame = frame;
      for (const h of this.harbors) layOut(h, frame);
    }
    this.count++;
    this.waiting = 0;
    for (const h of this.harbors) {
      const d = away(h, at);
      if (this.count === 1 && d < LOAD) this.planned += h.bytes;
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
    this.berth(at);
    this.sail(frame, at, time, view);
  }

  /** Lists the boats at piers that are close enough for their fine shape. */
  private berth(at: Vec3): void {
    const counts = new Map(BERTHED.map((name) => [name as BoatKind, 0]));
    for (const h of this.harbors) {
      if (h.state !== 'here' || away(h, at) > FINE) continue;
      const { x, y, z } = h.group.position;
      for (const [name, far] of h.boats) {
        const spots = far.getAttribute('aSpot').array;
        const looks = far.getAttribute('aBoat').array;
        const { geometry } = this.fine.get(name)!;
        const spot = geometry.getAttribute('aSpot') as THREE.BufferAttribute;
        const look = geometry.getAttribute('aBoat') as THREE.BufferAttribute;
        let n = counts.get(name)!;
        for (let k = 0; k < spots.length && n < MOST_FINE; k += 4) {
          const [a, b, c] = [spots[k]! + x, spots[k + 1]! + y, spots[k + 2]! + z];
          if (Math.hypot(a, b, c) > FINE) continue;
          spot.setXYZW(n, a, b, c, spots[k + 3]!);
          look.setXYZW(n++, looks[k]!, looks[k + 1]!, 0, 0);
        }
        counts.set(name, n);
      }
    }
    for (const [name, mesh] of this.fine) {
      const n = counts.get(name)!;
      mesh.visible = n > 0;
      mesh.geometry.instanceCount = n;
      if (!n) continue;
      for (const a of ['aSpot', 'aBoat']) mesh.geometry.getAttribute(a).needsUpdate = true;
    }
  }

  /** Places everything that is on its way. */
  private sail(frame: LocalFrame, at: Vec3, time: number, view: THREE.Frustum): void {
    const counts = new Map([...this.sailing.keys()].map((name) => [name, 0]));
    const wake = this.wakes.geometry;
    const [ws, ww] = ['aSpot', 'aWake'].map((n) => wake.getAttribute(n)) as [
      THREE.InstancedBufferAttribute,
      THREE.InstancedBufferAttribute,
    ];
    let n = 0;
    const wind = this.wind.value;
    this.lamps.begin();
    for (const s of this.ships) {
      const { place, ahead, speed } = s.at(time);
      const name = s.kind as Sailing;
      const p = frame.toLocal(place);
      const [x, y, z] = [p.x - at.x, p.y - at.y, p.z - at.z];
      const way = Math.hypot(x, y, z);
      if (way > SEEN[name]) continue;
      const q = frame.toLocal(ahead);
      const heading = Math.atan2(q.x - p.x, -(q.z - p.z));
      const { geometry } = this.sailing.get(name)!.ship;
      const kind = this.shapes.kinds.get(name)!;
      const size = s.long / kind.length;
      if (way < 9000 && speed > 0.5) {
        ws.setXYZW(n, x, y, z, heading);
        ww.setXYZW(n++, s.long / 2, kind.beam * size, speed, 0);
      }
      this.lamps.add(this.lampsOf.get(name)!, x, y, z, heading, size, speed);
      // A long shadow or a mast may still reach into the picture.
      this.around.center.set(x, y, z);
      this.around.radius = s.long * 1.5 + 60;
      if (!view.intersectsSphere(this.around)) continue;
      const k = counts.get(name)!;
      counts.set(name, k + 1);
      const spot = geometry.getAttribute('aSpot') as THREE.InstancedBufferAttribute;
      const boat = geometry.getAttribute('aBoat') as THREE.InstancedBufferAttribute;
      // Sailing boats lean away from the wind.
      const aside = (Math.cos(heading) * wind.x + Math.sin(heading) * wind.y) * wind.z;
      const gusty = 1 + 0.35 * Math.sin(time * 0.3 + s.chance);
      const lean = s.kind === 'sailing' ? 0.24 * Math.tanh(aside / 5) * gusty : 0;
      spot.setXYZW(k, x, y, z, heading);
      boat.setXYZW(k, size, luck(s.chance, 3), lean, speed);
    }
    for (const [name, { ship, shade }] of this.sailing) {
      const many = counts.get(name)!;
      ship.geometry.instanceCount = shade.geometry.instanceCount = many;
      ship.visible = shade.visible = many > 0;
      for (const a of ['aSpot', 'aBoat']) ship.geometry.getAttribute(a).needsUpdate = true;
    }
    this.lamps.finish();
    wake.instanceCount = n;
    this.wakes.visible = n > 0;
    ws.needsUpdate = ww.needsUpdate = true;
  }

  private async bring(h: Harbor): Promise<void> {
    h.state = 'asked';
    try {
      const reply = await getData(h.url);
      this.build(h, await readAirfield(await reply.arrayBuffer()));
      h.state = 'here';
    } catch {
      setTimeout(() => (h.state = 'idle'), AGAIN);
    }
  }

  private build(h: Harbor, { header, places, colors, faces }: Airfield): void {
    const settled = truePlace(h.middle);
    for (let k = 0; k < places.length; k += 3) {
      [places[k], places[k + 2]] = settled(places[k]!, places[k + 2]!);
    }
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
    for (const name of BERTHED) {
      const those = boats.filter((b) => boatAt(b[3], b[4]) === name);
      if (!those.length) continue;
      const i = this.shape(name, those.length);
      const spot = i.getAttribute('aSpot') as THREE.InstancedBufferAttribute;
      const boat = i.getAttribute('aBoat') as THREE.InstancedBufferAttribute;
      const own = this.shapes.kinds.get(name)!.length;
      const box = new THREE.Box3();
      those.forEach(([east, south, heading, long, chance], k) => {
        const [x, z] = settled(east, south);
        spot.setXYZW(k, x, -(x * x + z * z) / 1.2742e7, z, (heading * Math.PI) / 180);
        boat.setXYZW(k, long / own, (chance >> 8) / 256, 0, 0);
        box.expandByPoint(new THREE.Vector3(x, 0, z));
      });
      i.instanceCount = those.length;
      h.boats.set(name, i);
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
    h.boats.clear();
    Object.assign(h, { state: 'idle', piers: null, header: null });
  }

  dispose(): void {
    for (const h of this.harbors) if (h.state === 'here') this.drop(h);
    const own = [...this.sailing.values()].flatMap(({ ship, shade }) => [ship, shade]);
    for (const m of [...own, ...this.fine.values(), this.wakes]) {
      m.geometry.dispose();
      m.material.dispose();
    }
    for (const m of [this.solid, this.solidCast, this.wood, this.woodCast]) m.dispose();
    this.lamps.dispose();
  }
}
