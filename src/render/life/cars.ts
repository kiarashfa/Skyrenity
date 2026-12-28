import * as THREE from 'three';
import type { Files } from '../../platform/data.ts';
import { type Geo, LocalFrame, type Vec3 } from '../../sim/math/geo.ts';
import { latToV } from '../../sim/math/mercator.ts';
import {
  CAR_KINDS,
  CarChains,
  carKind,
  type CarWays,
  FLOWS,
  laneFlow,
  laneMarks,
  luck,
} from '../../world/cars.ts';
import type { GroundHeights } from '../../world/tiles.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { away, type Square } from '../squares.ts';
import { shadeMaterial, shadeShape } from './shade.ts';
import { loadShapes, type Shapes, ShapeStore } from './shapes.ts';
import { SPARK_FRAGMENT } from '../lamps/spark.ts';
import {
  CAR_BEAM_FRAGMENT,
  CAR_BEAM_VERTEX,
  CAR_BODY_FRAGMENT,
  CAR_BODY_VERTEX,
  CAR_FRAGMENT,
  CAR_LAMP_VERTEX,
  CAR_SHADE_FRAGMENT,
  CAR_SHADE_VERTEX,
  CAR_VERTEX,
} from './shaders.ts';

/** How far moving and parked cars are seen, m. */
const MOVING = 1700;
const PARKED = 850;
/** How far their shadows are seen, m. */
const SHADED = 700;
/** Cars get their fine shape up to the first distance, the simpler one up to the second, m. */
const FINE = 70;
const PLAIN = 300;
/** The second one shrinks to this, m, where more cars than so many would need a shape. */
const LEAST = 110;
const ENOUGH = 1100;
/** Room for cars of one kind. */
const MOST_FINE = 160;
const MOST_PLAIN = 900;
const MOST_MOVING = 4500;
const MOST_PARKED = 9000;
/** Numbers of one car: place and heading, movement and time, kind and color. */
const VALUES = 10;
/** Points whose height is asked for in one picture. */
const HEIGHTS = 260;
/** Edge length of the groups that parked cars are chosen by, m. */
const GROUP = 125;
/** Way between two places in a parking lot, the same as its painted lines, and at the curb, m. */
const PLACE = 3.05;
const CURB = 6.4;
/** This far to both sides the ground tells how a road leans, m. */
const SIDE = 4;
const RADIUS = 6.371e6;

interface CarSize {
  /** Half length, half width, height of the body and of the roof, m. */
  size: [number, number, number, number];
  /** Where the cabin begins and ends below and above, as shares of the half length. */
  cabin: [number, number, number, number];
}

export type CarShapes = Shapes<CarSize>;

export const loadCars = (files: Files): Promise<CarShapes> =>
  loadShapes<CarSize>(files, 'cars.mesh');

/** Cars of one kind that have a shape: its numbers, and how many. */
interface Shaped {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  data: THREE.InstancedInterleavedBuffer;
  count: number;
}

interface Field {
  square: Square;
  ways: CarWays;
  /** Turns places in the square into degrees of the earth. */
  own: LocalFrame;
  heights: Float32Array;
  /** How much the left and the right half of the road rise to the right, m for each m. */
  tilts: Float32Array;
  /** Next point whose height is due, and how often all have been asked for. */
  next: number;
  rounds: number;
  /** Largest change of a height in this round, m. */
  change: number;
  cars: Float32Array;
  count: number;
  /** Parked cars, in groups by place. */
  parked: { x: number; z: number; cars: Float32Array }[] | null;
}

/** One corner list for all kinds of cars; the shader gives it its shape. */
function carShape(): { corners: number[]; faces: number[] } {
  const corners: number[] = [];
  const faces: number[] = [];
  const quad = (...p: [number, number, number][]) => {
    const k = corners.length / 3;
    for (const c of p) corners.push(...c);
    faces.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  // The second number is the height; above 1 it only tells the shader what the surface is made of.
  quad([-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]);
  for (const s of [-1, 1]) {
    quad([-1, 0, s], [1, 0, s], [1, 1, s], [-1, 1, s]);
    quad([s, 0, -1], [s, 0, 1], [s, 1, 1], [s, 1, -1]);
    quad([-2, 2, s], [2, 2, s], [3, 2, s], [-3, 2, s]);
    quad([2 * s, 2, -1], [2 * s, 2, 1], [3 * s, 2, 1], [3 * s, 2, -1]);
  }
  quad([-3, 3, -1], [3, 3, -1], [3, 3, 1], [-3, 3, 1]);
  return { corners, faces };
}

/**
 * Cars on the roads around the camera. Where they are follows from the time alone; the processor works it
 * out for a few squares in each picture, and between two visits the graphics chip moves them on.
 */
export class Cars {
  readonly group = new THREE.Group();
  readonly stats = { moving: 0, parked: 0, shaped: 0 };
  onDraw: () => void = () => {};
  private readonly fields = new Map<Square, Field>();
  private readonly chains = new CarChains();
  private readonly moving: THREE.InstancedBufferGeometry;
  private readonly still: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly stillMaterial: THREE.ShaderMaterial;
  private readonly shade: THREE.ShaderMaterial;
  private readonly shades: THREE.InstancedBufferGeometry[] = [];
  private readonly body: THREE.ShaderMaterial;
  /** Lamps of moving cars and their light on the road. */
  private readonly shining: { geometry: THREE.InstancedBufferGeometry; mesh: THREE.Object3D }[] =
    [];
  private readonly glare: [THREE.ShaderMaterial, THREE.ShaderMaterial];
  /** Fine and simpler shapes of each kind. */
  private readonly shaped: [Shaped, Shaped][] = [];
  private readonly near = { value: PLAIN };
  private readonly chosenAt = new THREE.Vector3(NaN, 0, 0);
  private turn = 0;
  private age = 0;

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    private readonly heights: GroundHeights,
    shapes: CarShapes,
    /** How many lamps are on, and how they look: `uLit` and `uSpark`. */
    private readonly lamps: { uLit: { value: number }; uSpark: THREE.IUniform },
  ) {
    const { corners, faces } = carShape();
    const position = new THREE.Float32BufferAttribute(corners, 3);
    const numbers = (g: THREE.InstancedBufferGeometry, most: number) => {
      const data = new THREE.InstancedInterleavedBuffer(new Float32Array(most * VALUES), VALUES);
      data.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aCar', new THREE.InterleavedBufferAttribute(data, 4, 0));
      g.setAttribute('aMove', new THREE.InterleavedBufferAttribute(data, 4, 4));
      g.setAttribute('aLook', new THREE.InterleavedBufferAttribute(data, 2, 8));
      g.instanceCount = 0;
      return data;
    };
    const make = (most: number) => {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', position);
      g.setIndex(faces);
      numbers(g, most);
      return g;
    };
    const store = new ShapeStore(shapes);
    const names = Object.keys(CAR_KINDS);
    const sizes = names.map((n) => store.kinds.get(n)!);
    this.moving = make(MOST_MOVING);
    this.still = make(MOST_PARKED);
    const uniforms = {
      ...pick(shared, 'uSky', 'uGray', ...SHADOW_KEYS, ...LIGHT_KEYS),
      ...ground,
      uEye: { value: new THREE.Vector3() },
      uNow: { value: 0 },
      uNear: this.near,
      uSize: { value: sizes.map((k) => new THREE.Vector4(...k.size)) },
      uCabin: { value: sizes.map((k) => new THREE.Vector4(...k.cabin)) },
    };
    this.body = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: CAR_BODY_VERTEX,
      fragmentShader: CAR_BODY_FRAGMENT,
      uniforms,
      side: THREE.DoubleSide,
    });
    const shape = (name: string, most: number): Shaped => {
      const g = store.geometry(name);
      const data = numbers(g, most);
      const mesh = new THREE.Mesh(g, this.body);
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.renderOrder = 14;
      mesh.onBeforeRender = () => this.onDraw();
      this.group.add(mesh);
      return { mesh, data, count: 0 };
    };
    for (const n of names) this.shaped.push([shape(n, MOST_FINE), shape(`${n}-far`, MOST_PLAIN)]);
    const material = (far: number) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: CAR_VERTEX,
        fragmentShader: CAR_FRAGMENT,
        uniforms: { ...uniforms, uFar: { value: far } },
        side: THREE.DoubleSide,
      });
    this.material = material(MOVING);
    this.stillMaterial = material(PARKED);
    this.shade = shadeMaterial(CAR_SHADE_VERTEX, CAR_SHADE_FRAGMENT, {
      ...uniforms,
      uFar: { value: SHADED },
    });
    const added: THREE.ShaderMaterialParameters = {
      glslVersion: THREE.GLSL3,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    };
    this.glare = [
      new THREE.ShaderMaterial({
        ...added,
        vertexShader: CAR_LAMP_VERTEX,
        fragmentShader: SPARK_FRAGMENT,
        uniforms: { ...uniforms, ...lamps },
      }),
      new THREE.ShaderMaterial({
        ...added,
        vertexShader: CAR_BEAM_VERTEX,
        fragmentShader: CAR_BEAM_FRAGMENT,
        uniforms,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
      }),
    ];
    const numbersOf = ['aCar', 'aMove', 'aLook'] as const;
    const pair = new THREE.InstancedBufferGeometry();
    pair.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1], 3),
    );
    for (const n of numbersOf) pair.setAttribute(n, this.moving.getAttribute(n));
    const beam = shadeShape(numbersOf.map((n) => [n, this.moving.getAttribute(n)]));
    for (const [geometry, mesh, order] of [
      [beam, new THREE.Mesh(beam, this.glare[1]), 22],
      [pair, new THREE.Points(pair, this.glare[0]), 34],
    ] as const) {
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      mesh.onBeforeRender = () => this.onDraw();
      this.group.add(mesh);
      this.shining.push({ geometry, mesh });
    }
    for (const [g, m] of [
      [this.moving, this.material],
      [this.still, this.stillMaterial],
    ] as const) {
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.renderOrder = 14;
      mesh.onBeforeRender = () => this.onDraw();
      this.group.add(mesh);
      // The shadows lie on the finished ground and share the numbers of the cars.
      const flat = shadeShape(['aCar', 'aMove', 'aLook'].map((n) => [n, g.getAttribute(n)]));
      this.shades.push(flat);
      const dark = new THREE.Mesh(flat, this.shade);
      dark.frustumCulled = false;
      dark.renderOrder = 21;
      dark.onBeforeRender = () => this.onDraw();
      this.group.add(dark);
    }
  }

  /** Called when the roads of a square have arrived. */
  add(square: Square, ways: CarWays): void {
    this.remove(square);
    this.chains.add(ways);
    this.fields.set(square, {
      square,
      ways,
      own: new LocalFrame(square.middle),
      heights: Float32Array.from(ways.deck),
      tilts: Float32Array.from(ways.tilt),
      next: 0,
      rounds: 0,
      change: 0,
      cars: new Float32Array(),
      count: 0,
      parked: null,
    });
  }

  remove(square: Square): void {
    const old = this.fields.get(square);
    if (old) this.chains.remove(old.ways);
    this.fields.delete(square);
  }

  /** `at` is the camera in the local frame, `time` in seconds. */
  update(at: Vec3, over: number, time: number, moved: boolean): void {
    const u = this.material.uniforms;
    (u['uEye']!.value as THREE.Vector3).set(at.x, at.y, at.z);
    u['uNow']!.value = time;
    this.group.visible = over < MOVING;
    if (!this.group.visible) return;
    const near: Field[] = [];
    for (const f of this.fields.values()) if (away(f.square, at) < MOVING) near.push(f);
    this.askHeights(near, at);
    // A few squares in each picture; all of them when the local frame has moved.
    const part = moved ? near.length : Math.max(1, Math.ceil(near.length / 8));
    for (let k = 0; k < part && near.length; k++) {
      this.drive(near[this.turn++ % near.length]!, at, time);
    }
    this.moving.instanceCount = this.gather(
      this.moving,
      MOST_MOVING,
      near.map((f) => f.cars.subarray(0, f.count * VALUES)),
    );
    this.stats.moving = this.moving.instanceCount;
    const way = Math.hypot(at.x - this.chosenAt.x, at.z - this.chosenAt.z);
    if (moved || !(way < 40) || ++this.age > 60) this.choose(near, at);
    [this.moving, this.still].forEach((g, k) => (this.shades[k]!.instanceCount = g.instanceCount));
    for (const { geometry, mesh } of this.shining) {
      geometry.instanceCount = this.moving.instanceCount;
      mesh.visible = this.lamps.uLit.value > 0;
    }
    this.dress(at, time);
  }

  /** Gives the cars around the camera their real shape. */
  private dress(at: Vec3, time: number): void {
    for (const pair of this.shaped) for (const s of pair) s.count = 0;
    const near = this.near.value;
    let all = 0;
    for (const g of [this.moving, this.still]) {
      const a = (g.getAttribute('aCar') as THREE.InterleavedBufferAttribute).data.array;
      for (let k = 0, o = 0; k < g.instanceCount; k++, o += VALUES) {
        const t = time - a[o + 7]!;
        const x = a[o]! + a[o + 4]! * t - at.x;
        const z = a[o + 2]! + a[o + 6]! * t - at.z;
        if (Math.abs(x) > near || Math.abs(z) > near) continue;
        const way = Math.hypot(x, a[o + 1]! + a[o + 5]! * t - at.y, z);
        if (way >= near) continue;
        all++;
        const [fine, plain] = this.shaped[a[o + 8]!]!;
        const into = way < FINE && fine.count < MOST_FINE ? fine : plain;
        if (into.count === into.data.count) continue;
        const list = into.data.array as Float32Array;
        for (let i = 0, to = into.count++ * VALUES; i < VALUES; i++) list[to + i] = a[o + i]!;
      }
    }
    for (const { mesh, data, count } of this.shaped.flat()) {
      mesh.geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (!count) continue;
      data.clearUpdateRanges();
      data.addUpdateRange(0, count * VALUES);
      data.needsUpdate = true;
    }
    this.stats.shaped = all;
    // Full parking lots: the simple boxes begin a little closer.
    this.near.value = Math.max(
      LEAST,
      Math.min(PLAIN, near * (all > ENOUGH ? 0.97 : all < ENOUGH * 0.8 ? 1.01 : 1)),
    );
  }

  private gather(g: THREE.InstancedBufferGeometry, most: number, lists: Float32Array[]): number {
    const { data } = g.getAttribute('aCar') as THREE.InterleavedBufferAttribute;
    let n = 0;
    for (const l of lists) {
      const some = l.subarray(0, Math.max(0, most * VALUES - n));
      (data.array as Float32Array).set(some, n);
      n += some.length;
    }
    data.clearUpdateRanges();
    data.addUpdateRange(0, n);
    data.needsUpdate = true;
    return n / VALUES;
  }

  /** Heights of the points of the ways, some in each picture. */
  private askHeights(near: Field[], at: Vec3): void {
    let left = HEIGHTS;
    const order = near.toSorted(
      (a, b) => a.rounds - b.rounds || away(a.square, at) - away(b.square, at),
    );
    for (const f of order) {
      const { place, deck, right } = f.ways;
      const n = deck.length;
      while (left > 0 && f.next < n) {
        const k = f.next++;
        if (!Number.isNaN(deck[k]!)) continue;
        left--;
        const [h, r, l] = [0, SIDE, -SIDE].map((off) => {
          const g: Geo = f.own.toGeo({
            x: place[2 * k]! + right[2 * k]! * off,
            y: 0,
            z: place[2 * k + 1]! + right[2 * k + 1]! * off,
          });
          return this.heights.at(g.lon, latToV(g.lat));
        }) as [number, number, number];
        f.tilts[2 * k] = (h - l) / SIDE;
        f.tilts[2 * k + 1] = (r - h) / SIDE;
        f.change = Math.max(f.change, Math.abs(h - (f.heights[k] || 0)));
        f.heights[k] = h;
      }
      if (f.next < n) return;
      // Finer ground may have come: parked cars move with it.
      if (f.change > 0.12) f.parked = null;
      f.next = 0;
      f.change = 0;
      f.rounds++;
    }
  }

  /** Works out where the cars of one square are at this time. */
  private drive(f: Field, at: Vec3, time: number): void {
    const { ways, square } = f;
    f.count = 0;
    if (!f.rounds) return;
    const [ex, ez] = this.inside(square, at);
    for (let w = 0; w < ways.kind.length; w++) {
      const flow = FLOWS[ways.kind[w]!];
      if (!flow) continue;
      const [a, n] = [ways.first[w]!, ways.count[w]!];
      const long = ways.along[a + n - 1]!;
      const [mx, mz] = [
        ways.place[2 * (a + (n >> 1))]! - ex,
        ways.place[2 * (a + (n >> 1)) + 1]! - ez,
      ];
      if (Math.hypot(mx, mz) > MOVING + long / 2) continue;
      for (const back of flow.oneWay ? [false] : [false, true]) {
        const [s, e] = laneMarks(ways, w, back);
        const { chain, shift } = this.chains.link(ways, w, back);
        flow.lanes.forEach((lane, l) => {
          const mix = 0.37 * l;
          const cars = laneFlow(flow, long, s + mix, e + mix, time);
          if (!cars) return;
          const speed = (flow.speed * cars.gap) / flow.gap;
          let k = 0;
          for (let j = 0, x = cars.first; x < long; j++, x += cars.gap) {
            const on = back ? long - x : x;
            if (!back) while (k < n - 2 && ways.along[a + k + 1]! < on) k++;
            else {
              if (!j) k = n - 2;
              while (k > 0 && ways.along[a + k]! > on) k--;
            }
            const car = cars.passed - j - shift;
            const chance = luck(car, chain * 16 + l);
            // Some places in the row stay empty, or it would look like a chain.
            if (luck(car, chain * 16 + l + 8) < 0.22) continue;
            this.put(
              f,
              a + k,
              on,
              back ? -lane : lane,
              back ? -speed : speed,
              time,
              chance,
              flow.oneWay,
            );
          }
        });
      }
    }
  }

  /** The camera in the axes of a square. */
  private inside(square: Square, at: Vec3): [number, number] {
    return [at.x - square.place.x, at.z - square.place.z];
  }

  private readonly spot = new THREE.Vector3();
  private readonly step = new THREE.Vector3();

  private put(
    f: Field,
    k: number,
    on: number,
    lane: number,
    speed: number,
    time: number,
    chance: number,
    freeway: boolean,
  ): void {
    const { place, along } = f.ways;
    const long = along[k + 1]! - along[k]! || 1;
    const t = (on - along[k]!) / long;
    const [dx, dz] = [
      (place[2 * k + 2]! - place[2 * k]!) / long,
      (place[2 * k + 3]! - place[2 * k + 1]!) / long,
    ];
    const rise = (f.heights[k + 1]! - f.heights[k]!) / long;
    const x = place[2 * k]! + dx * t * long - dz * lane;
    const z = place[2 * k + 1]! + dz * t * long + dx * lane;
    const half = 2 * k + +(lane > 0);
    const tilt = f.tilts[half]! + (f.tilts[half + 2]! - f.tilts[half]!) * t;
    const y = f.heights[k]! + rise * t * long + tilt * lane - (x * x + z * z) / (2 * RADIUS);
    if ((f.count + 1) * VALUES > f.cars.length) {
      const more = new Float32Array(Math.max(200, f.cars.length * 2));
      more.set(f.cars);
      f.cars = more;
    }
    const { turn, place: middle } = f.square;
    const p = this.spot.set(x, y, z).applyQuaternion(turn).add(middle);
    const d = this.step.set(dx, rise, dz).applyQuaternion(turn).multiplyScalar(speed);
    const kind = carKind(chance, freeway ? 'freeway' : 'town');
    f.cars.set(
      [p.x, p.y, p.z, Math.atan2(d.z, d.x), d.x, d.y, d.z, time, kind, (chance * 977) % 1],
      f.count++ * VALUES,
    );
  }

  /** Lists the parked cars around the camera. */
  private choose(near: Field[], at: Vec3): void {
    this.chosenAt.set(at.x, at.y, at.z);
    this.age = 0;
    const lists: Float32Array[] = [];
    let built = false;
    for (const f of near) {
      if (away(f.square, at) > PARKED || !f.rounds) continue;
      if (!f.parked && !built) {
        this.parkAll(f);
        built = true;
      }
      const [ex, ez] = this.inside(f.square, at);
      for (const g of f.parked ?? []) {
        if (Math.hypot(g.x - ex, g.z - ez) < PARKED + GROUP * 0.7) lists.push(g.cars);
      }
    }
    // The rest gets its cars in the next pictures.
    if (built) this.age = 58;
    this.still.instanceCount = this.gather(this.still, MOST_PARKED, lists);
    this.stats.parked = this.still.instanceCount;
  }

  private parkAll(f: Field): void {
    const { ways } = f;
    const groups = new Map<number, { x: number; z: number; cars: number[] }>();
    const { turn, place: middle } = f.square;
    for (let w = 0; w < ways.kind.length; w++) {
      const kind = ways.kind[w]!;
      const lot = kind === 10;
      if (!lot && kind !== 6 && kind !== 5) continue;
      const [a, n] = [ways.first[w]!, ways.count[w]!];
      const long = ways.along[a + n - 1]!;
      const [gap, off, rim, share] = lot
        ? [PLACE, 5.8, 2, 0.52]
        : [CURB, kind === 6 ? 3.55 : 4.3, 13, kind === 6 ? 0.34 : 0.2];
      const start = Math.round(ways.start[w]! * 1e6);
      let k = 0;
      for (let j = 0, on = rim + gap / 2; on < long - rim; j++, on += gap) {
        while (k < n - 2 && ways.along[a + k + 1]! < on) k++;
        for (const side of [-1, 1]) {
          const chance = luck(start + j * 2 + (side + 1) / 2, w);
          if (chance > share) continue;
          const q = a + k;
          const piece = ways.along[q + 1]! - ways.along[q]! || 1;
          const t = on - ways.along[q]!;
          const dx = (ways.place[2 * q + 2]! - ways.place[2 * q]!) / piece;
          const dz = (ways.place[2 * q + 3]! - ways.place[2 * q + 1]!) / piece;
          const x = ways.place[2 * q]! + dx * t - dz * off * side;
          const z = ways.place[2 * q + 1]! + dz * t + dx * off * side;
          const rise = (f.heights[q + 1]! - f.heights[q]!) / piece;
          const half = 2 * q + +(side > 0);
          const tilt = f.tilts[half]! + ((f.tilts[half + 2]! - f.tilts[half]!) * t) / piece;
          const y = f.heights[q]! + rise * t + tilt * off * side - (x * x + z * z) / (2 * RADIUS);
          const p = this.spot.set(x, y, z).applyQuaternion(turn).add(middle);
          const more = luck(start + j, side + 5);
          // In a lot they stand across the way, some backed in; at the curb along it.
          let angle = Math.atan2(dz, dx) + (side < 0 ? Math.PI : 0);
          if (lot) angle += Math.PI / 2 + (more < 0.25 ? Math.PI : 0);
          angle += (more - 0.5) * 0.06;
          const type = carKind((more * 57) % 1, 'parked');
          const id = Math.floor(x / GROUP) * 1000 + Math.floor(z / GROUP);
          let g = groups.get(id);
          if (!g) {
            g = {
              x: (Math.floor(x / GROUP) + 0.5) * GROUP,
              z: (Math.floor(z / GROUP) + 0.5) * GROUP,
              cars: [],
            };
            groups.set(id, g);
          }
          g.cars.push(p.x, p.y, p.z, angle, 0, 0, 0, 0, type, (chance / share + more * 31) % 1);
        }
      }
    }
    f.parked = [...groups.values()].map((g) => ({ ...g, cars: Float32Array.from(g.cars) }));
  }

  /** Forgets all places, because the local frame has moved. */
  cut(): void {
    for (const f of this.fields.values()) f.parked = null;
  }

  dispose(): void {
    this.moving.dispose();
    this.still.dispose();
    this.material.dispose();
    this.stillMaterial.dispose();
    this.body.dispose();
    for (const { mesh } of this.shaped.flat()) mesh.geometry.dispose();
    this.shade.dispose();
    for (const g of this.shades) g.dispose();
    for (const { geometry } of this.shining) geometry.dispose();
    for (const m of this.glare) m.dispose();
  }
}
