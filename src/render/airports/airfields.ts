import * as THREE from 'three';
import { type Files, getData } from '../../platform/data.ts';
import { DEG, type LocalFrame, type Vec3 } from '../../sim/math/geo.ts';
import {
  type Airfield,
  fillPlaces,
  type ParkedKind,
  PLACES,
  readAirfield,
} from '../../world/airfields.ts';
import type { AirportEntry } from '../../world/airports.ts';
import { markCast, markMaterial } from '../city/landmarks.ts';
import { castMaterial } from '../scene-shadow.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { layOut, passing, type Square } from '../squares.ts';
import { liveriesOf, liveryUniforms } from './liveries.ts';
import { LAMP_FRAGMENT, LAMP_VERTEX, PARKED_FRAGMENT, PARKED_VERTEX } from './shaders.ts';
import { Windsocks } from './windsocks.ts';

/** Airports are loaded this close to the aircraft and let go beyond the second distance, m. */
const LOAD = 12_000;
const LEAVE = 16_000;
/** Way at which thin parts are left out, and all that stands there except aircraft, m. */
const THIN = 1600;
const FAR = 9000;
/** Windsocks are a few pixels high at this way, m. */
const SOCKS = 3500;
/** How far aircraft of each class are seen, m. */
const SEEN = [3200, 3800, 4500, 8500, 9500];
const AGAIN = 10_000;

/** Aircraft that stand on the airports, see scripts/pipeline/parked.py. */
export interface ParkedShapes {
  index: { corners: number; kinds: ParkedKind[] };
  mesh: ArrayBuffer;
}

export async function loadParked(files: Files): Promise<ParkedShapes> {
  const [index, mesh] = await Promise.all(
    ['index.json', 'parked.mesh'].map((name) => getData(files(name))),
  );
  return {
    index: (await index!.json()) as ParkedShapes['index'],
    mesh: await mesh!.arrayBuffer(),
  };
}

interface Place extends Square {
  bytes: number;
  url: string;
  state: 'idle' | 'asked' | 'here';
  group: THREE.Group;
  things: THREE.Mesh | null;
  socks: THREE.Mesh | null;
  header: Airfield['header'] | null;
  /** Largest way of its things from the origin, m. */
  reach: number;
}

/** Everything that stands on the airports around the aircraft. */
export class Airfields {
  readonly group = new THREE.Group();
  readonly stats = { aircraft: 0, waiting: 0 };
  onDraw: () => void = () => {};
  private readonly places: Place[] = [];
  private readonly solid: THREE.ShaderMaterial;
  private readonly parked: THREE.ShaderMaterial[];
  private readonly solidCast = markCast();
  private readonly parkedCast: THREE.ShaderMaterial[];
  /** Bytes of everything that the first picture needs from here. */
  planned = 0;
  /** Counts up with every airport that arrives. */
  version = 0;
  private readonly lamps: THREE.ShaderMaterial;
  private readonly windsocks: Windsocks;
  private readonly corners: Record<'position' | 'normal' | 'aColor', THREE.BufferAttribute>;
  private readonly faces: THREE.BufferAttribute;
  private readonly kinds: ParkedKind[];
  private frame: LocalFrame | null = null;
  private count = 0;

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    entries: AirportEntry[],
    folder: string,
    shapes: ParkedShapes,
  ) {
    this.solid = markMaterial(shared, ground);
    this.windsocks = new Windsocks(shared, ground);
    const uniforms = { ...pick(shared, 'uSky', 'uGray', ...SHADOW_KEYS, ...LIGHT_KEYS), ...ground };
    this.kinds = shapes.index.kinds;
    this.parked = this.kinds.map((k) => {
      const place = PLACES.indexOf(k.class as (typeof PLACES)[number]);
      return new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: PARKED_VERTEX,
        fragmentShader: PARKED_FRAGMENT,
        uniforms: {
          ...uniforms,
          ...liveryUniforms(liveriesOf(k.class)),
          uFar: { value: SEEN[place] ?? 4000 },
          uShape: { value: new THREE.Vector3(k.body[0], k.body[1], k.length) },
          uFin: { value: new THREE.Vector4(...k.fin) },
        },
        side: THREE.DoubleSide,
      });
    });
    this.parkedCast = this.parked.map((m) => castMaterial(PARKED_VERTEX, m.uniforms));
    this.lamps = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: LAMP_VERTEX,
      fragmentShader: LAMP_FRAGMENT,
      uniforms: { uPixels: { value: 1000 } },
    });
    const n = shapes.index.corners;
    this.faces = new THREE.BufferAttribute(new Uint32Array(shapes.mesh, 16 * n), 1);
    const whole = new THREE.BufferGeometry();
    const places = new THREE.BufferAttribute(new Float32Array(shapes.mesh, 0, 3 * n), 3);
    whole.setAttribute('position', places);
    whole.setIndex(this.faces);
    whole.computeVertexNormals();
    this.corners = {
      position: places,
      normal: whole.getAttribute('normal') as THREE.BufferAttribute,
      aColor: new THREE.BufferAttribute(new Uint8Array(shapes.mesh, 12 * n, 4 * n), 4),
    };
    for (const e of entries) {
      if (!e.things) continue;
      this.places.push({
        middle: { lat: e.lat * DEG, lon: e.lon * DEG, height: 0 },
        side: 0,
        place: new THREE.Vector3(),
        turn: new THREE.Quaternion(),
        url: folder + e.things,
        bytes: e.thingsBytes ?? 0,
        state: 'idle',
        group: new THREE.Group(),
        things: null,
        socks: null,
        header: null,
        reach: 3000,
      });
    }
  }

  get later(): THREE.Material[] {
    const [parked, cast] = [this.parked[0]!, this.parkedCast[0]!];
    parked.userData['normals'] = cast.userData['normals'] = true;
    return [this.solid, this.solidCast, parked, cast, this.lamps, this.windsocks.material];
  }

  /** Everything the first picture needs has arrived. */
  get settled(): boolean {
    return !this.places.length || (this.count > 0 && this.stats.waiting === 0);
  }

  /** `at` is the camera in the local frame, `pixels` the height of the picture for one radian. */
  update(frame: LocalFrame, at: Vec3, pixels: number): void {
    if (frame !== this.frame) {
      this.frame = frame;
      for (const p of this.places) layOut(p, frame);
    }
    this.count++;
    this.lamps.uniforms['uPixels']!.value = pixels;
    this.stats.waiting = this.stats.aircraft = 0;
    for (const p of this.places) {
      const { group } = p;
      group.position.set(p.place.x - at.x, p.place.y - at.y, p.place.z - at.z);
      const way = group.position.length();
      if (this.count === 1 && way < LOAD) this.planned += p.bytes;
      if (p.state === 'idle' && way < LOAD) void this.bring(p);
      if (p.state === 'asked') this.stats.waiting++;
      if (p.state !== 'here') continue;
      if (way > LEAVE) {
        this.drop(p);
        continue;
      }
      group.quaternion.copy(p.turn);
      const near = way - p.reach;
      group.visible = near < SEEN[4]!;
      const { header, things } = p;
      things!.visible = near < FAR;
      if (p.socks) p.socks.visible = near < SOCKS;
      things!.geometry.setDrawRange(0, 3 * (near < THIN ? header!.triangles : header!.thick));
      this.stats.aircraft += header!.aircraft.length;
    }
  }

  private async bring(p: Place): Promise<void> {
    p.state = 'asked';
    try {
      const reply = await getData(p.url);
      this.build(p, await readAirfield(await reply.arrayBuffer()));
      p.state = 'here';
    } catch {
      setTimeout(() => (p.state = 'idle'), AGAIN);
    }
  }

  private build(p: Place, { header, places, colors, faces }: Airfield): void {
    const g = new THREE.BufferGeometry();
    const box = new THREE.Box3().setFromArray(places);
    p.reach = Math.hypot(Math.max(-box.min.x, box.max.x), Math.max(-box.min.z, box.max.z));
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    g.setAttribute('position', passing(places, 3));
    g.setAttribute('aColor', passing(colors, 4));
    g.setIndex(new THREE.BufferAttribute(faces, 1));
    const add = (o: THREE.Mesh | THREE.Points) => {
      o.renderOrder = 11;
      o.onBeforeRender = () => this.onDraw();
      p.group.add(o);
    };
    p.things = new THREE.Mesh(g, this.solid);
    p.things.userData['cast'] = this.solidCast;
    this.version++;
    p.header = header;
    add(p.things);
    const all = fillPlaces(header, this.kinds);
    this.kinds.forEach((kind, k) => {
      const those = all.filter((a) => a.kind === k);
      if (!those.length) return;
      const i = new THREE.InstancedBufferGeometry();
      for (const [name, a] of Object.entries(this.corners)) i.setAttribute(name, a);
      i.setIndex(this.faces);
      i.setDrawRange(3 * kind.from, 3 * kind.triangles);
      const spots = Float32Array.from(those.flatMap((a) => a.spot));
      i.setAttribute('aSpot', new THREE.InstancedBufferAttribute(spots, 4));
      const schemes = liveriesOf(kind.class).length;
      const paint = Float32Array.from(those, (a) => a.chance % schemes);
      i.setAttribute('aPaint', new THREE.InstancedBufferAttribute(paint, 1));
      i.instanceCount = those.length;
      const around = new THREE.Box3();
      for (const a of those) around.expandByPoint(new THREE.Vector3(...a.spot.slice(0, 3)));
      i.boundingSphere = around.expandByScalar(40).getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(i, this.parked[k]!);
      mesh.userData['cast'] = this.parkedCast[k]!;
      add(mesh);
    });
    if (header.socks?.length) add((p.socks = this.windsocks.of(header.socks)));
    if (header.lamps.length) {
      const l = new THREE.BufferGeometry();
      const spots = header.lamps.flatMap((a) => a.slice(0, 3));
      const aims = header.lamps.flatMap((a) => a.slice(3, 5));
      l.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
      l.setAttribute('aAim', new THREE.Float32BufferAttribute(aims, 2));
      add(new THREE.Points(l, this.lamps));
    }
    this.group.add(p.group);
  }

  private drop(p: Place): void {
    this.group.remove(p.group);
    for (const o of p.group.children) (o as THREE.Mesh).geometry.dispose();
    p.group.clear();
    Object.assign(p, { state: 'idle', things: null, socks: null, header: null });
  }

  dispose(): void {
    for (const p of this.places) if (p.state === 'here') this.drop(p);
    const all = [this.solid, this.lamps, this.solidCast, ...this.parked, ...this.parkedCast];
    for (const m of all) m.dispose();
    this.windsocks.dispose();
  }
}
