import * as THREE from 'three';
import { type Files, getData } from '../../platform/data.ts';
import { DEG, type Geo, type LocalFrame, type Vec3 } from '../../sim/math/geo.ts';
import {
  type Airfield,
  fillPlaces,
  type Parked,
  type ParkedKind,
  PLACES,
  readAirfield,
} from '../../world/airfields.ts';
import type { AirportEntry } from '../../world/airports.ts';
import { markCast, markMaterial } from '../city/landmarks.ts';
import { castMaterial } from '../scene-shadow.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { layOut, passing, type Square } from '../squares.ts';
import type { Airline } from '../aircraft/livery.ts';
import { LiveryPictures } from '../aircraft/livery-pictures.ts';
import {
  AIRLINER_FRAGMENT,
  AIRLINER_VERTEX,
  MOST_DOORS,
  MOST_EXITS,
  MOST_ROWS,
} from './airliner-shaders.ts';
import { liveriesOf, liveryUniforms } from './liveries.ts';
import { Movers } from './movers.ts';
import { LAMP_FRAGMENT, LAMP_VERTEX, PARKED_FRAGMENT, PARKED_VERTEX } from './shaders.ts';
import type { Gate, TerminalField } from '../../world/terminals.ts';
import { type Bridge, planBridges } from '../../world/bridges.ts';
import type { Yard, YardFile } from '../../world/service.ts';
import { Bridges, type Fleet, type Visit } from './bridges.ts';
import {
  hangarLights,
  layShade,
  type Lights,
  noLights,
  shadeOf,
  terminalLights,
  towerLights,
} from '../../world/apron-light.ts';
import { airfieldLife, type HangarField } from '../../world/hangars.ts';
import { Hangars } from './hangars.ts';
import { type Crew, type GearShapes, type Pushes, Service } from './gear.ts';
import { Terminals } from './terminals.ts';
import { Windsocks } from './windsocks.ts';

/** Airports are loaded this close to the aircraft and let go beyond the second distance, m. */
const LOAD = 12_000;
const LEAVE = 16_000;
/** Way at which thin parts are left out, and all that stands there except aircraft, m. */
const THIN = 1600;
const FAR = 9000;
/** Windsocks are a few pixels high at this way, m. */
const SOCKS = 3500;
/** Hangars are seen a little longer than the single houses of the city, m. */
const HANGARS = 4000;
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

/** Added to the number of a livery when the aircraft has no windows. */
const FREIGHT = 100;
/** Height of an aircraft that is not drawn, m, and how near its missing shadow matters. */
const DEEP = -20_000;
const SHADOWS = 2500;
/** Far away from any place on an aircraft. */
const NOWHERE = -1e4;

/** What the shader draws on the skin of an airliner. */
function skinUniforms({ skin, body }: ParkedKind) {
  const { nose, rows, pitch, doors, exits, freight, eyes } = skin!;
  const pad = (list: number[], most: number) =>
    Array.from({ length: most }, (_, k) => list[k] ?? NOWHERE);
  return {
    uShape: { value: new THREE.Vector3(body[0], body[1], nose / 0.47) },
    uNose: { value: nose },
    uRows: {
      value: Array.from(
        { length: MOST_ROWS },
        (_, k) => new THREE.Vector2(...(rows[k] ?? [NOWHERE, -NOWHERE])),
      ),
    },
    uPitch: { value: new THREE.Vector2(rows.length ? pitch : 0, freight ?? 0) },
    uDoors: { value: pad(doors, MOST_DOORS) },
    uExits: { value: pad(exits, MOST_EXITS) },
    uEyes: { value: new THREE.Vector4(...eyes) },
  };
}

interface Place extends Square {
  ident: string;
  /** Aircraft of its file: where each is drawn, and which have left. */
  spots: Map<number, { attribute: THREE.InstancedBufferAttribute; index: number; up: number }>;
  gone: Set<number>;
  bytes: number;
  url: string;
  state: 'idle' | 'asked' | 'here';
  group: THREE.Group;
  things: THREE.Mesh | null;
  terminals: THREE.Mesh | null;
  hangars: THREE.Mesh | null;
  bridges: Fleet | null;
  crew: Crew | null;
  /** Aircraft of its file and in its hangars. */
  aircraft: readonly Parked[];
  /** Type of each aircraft of its file. */
  types: Map<number, number>;
  socks: THREE.Mesh | null;
  header: Airfield['header'] | null;
  /** Largest way of its things from the origin, m. */
  reach: number;
}

/** A large airport with what is known about its terminals. */
export interface FurnishedField {
  field: TerminalField;
  gates: readonly Gate[];
  lanes: Yard['lanes'];
  yard: YardFile | undefined;
}

/** Everything that stands on the airports around the aircraft. */
export class Airfields {
  readonly group = new THREE.Group();
  readonly stats = { aircraft: 0, waiting: 0 };
  onDraw: () => void = () => {};
  /** Tells which lights an airport has besides its masts; none when it is let go. */
  onLights: (ident: string, lights: Lights | null) => void = () => {};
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
  private readonly pictures: LiveryPictures;
  readonly movers: Movers;
  private readonly terminals: Terminals;
  private readonly hangars: Hangars;
  private readonly bridges: Bridges;
  readonly service: Service;
  /** Who is at the gates of each airport, and at what time; nobody moves without. */
  private visits: {
    time: number;
    of: ReadonlyMap<string, ReadonlyMap<number, Visit>>;
    pushes: ReadonlyMap<string, Pushes>;
  } | null = null;
  private frame: LocalFrame | null = null;
  private count = 0;

  constructor(
    shared: Shared,
    ground: Record<string, THREE.IUniform>,
    entries: AirportEntry[],
    folder: string,
    shapes: ParkedShapes,
    private readonly airlines: readonly Airline[],
    hangarFields: readonly HangarField[],
    renderer: THREE.WebGLRenderer,
    packed: boolean,
    letters: string,
  ) {
    this.pictures = new LiveryPictures(
      renderer,
      airlines.map((a) => a.livery),
      packed,
      letters,
    );
    this.solid = markMaterial(shared, ground);
    this.windsocks = new Windsocks(shared, ground);
    const uniforms = {
      ...pick(shared, 'uSky', 'uGray', 'uNoise', ...SHADOW_KEYS, ...LIGHT_KEYS),
      ...ground,
    };
    this.kinds = shapes.index.kinds;
    this.parked = this.kinds.map((k) => {
      const place = PLACES.indexOf(k.class as (typeof PLACES)[number]);
      const uFar = { value: SEEN[place] ?? 4000 };
      const uFin = { value: new THREE.Vector4(...k.fin) };
      if (k.skin) {
        return new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3,
          vertexShader: AIRLINER_VERTEX,
          fragmentShader: AIRLINER_FRAGMENT,
          uniforms: {
            ...uniforms,
            ...skinUniforms(k),
            uLiveries: { value: this.pictures.texture },
            uFar,
            uFin,
          },
          side: THREE.DoubleSide,
        });
      }
      return new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: PARKED_VERTEX,
        fragmentShader: PARKED_FRAGMENT,
        uniforms: {
          ...uniforms,
          ...liveryUniforms(liveriesOf(k.class)),
          uFar,
          uShape: { value: new THREE.Vector3(k.body[0], k.body[1], k.length) },
          uFin,
        },
        side: THREE.DoubleSide,
      });
    });
    this.parkedCast = this.parked.map((m) => castMaterial(m.vertexShader, m.uniforms));
    this.terminals = new Terminals(uniforms);
    this.hangars = new Hangars(uniforms, hangarFields);
    this.bridges = new Bridges({ ...uniforms, ...pick(shared, 'uTime') });
    this.service = new Service({ ...uniforms, ...pick(shared, 'uTime') });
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
    this.movers = new Movers(shared, ground, this.kinds, this.corners, this.faces, this.parked);
    this.movers.onDraw = () => this.onDraw();
    for (const e of entries) {
      if (!e.things) continue;
      this.places.push({
        ident: e.ident,
        spots: new Map(),
        gone: new Set(),
        middle: { lat: e.lat * DEG, lon: e.lon * DEG, height: 0 },
        side: 0,
        place: new THREE.Vector3(),
        turn: new THREE.Quaternion(),
        url: folder + e.things,
        bytes: e.thingsBytes ?? 0,
        state: 'idle',
        group: new THREE.Group(),
        things: null,
        terminals: null,
        hangars: null,
        bridges: null,
        crew: null,
        aircraft: [],
        types: new Map(),
        socks: null,
        header: null,
        reach: 3000,
      });
    }
  }

  get later(): THREE.Material[] {
    const airliner = this.kinds.findIndex((k) => k.skin);
    const kinds = [0, ...(airliner > 0 ? [airliner] : [])];
    const parked = kinds.flatMap((k) => [this.parked[k]!, this.parkedCast[k]!]);
    for (const m of parked) m.userData['normals'] = true;
    const standing = [
      this.solid,
      this.terminals.material,
      this.hangars.material,
      this.bridges.material,
      ...this.service.later,
      this.solidCast,
      ...parked,
      this.lamps,
      this.windsocks.material,
    ];
    return [...standing, ...this.movers.later];
  }

  /** Everything the first picture needs has arrived. */
  get settled(): boolean {
    if (!this.places.length) return true;
    return this.count > 0 && this.stats.waiting === 0 && this.pictures.settled;
  }

  /** `at` is the camera in the local frame, `pixels` the height of the picture for one radian. */
  update(frame: LocalFrame, at: Vec3, pixels: number): void {
    if (frame !== this.frame) {
      this.frame = frame;
      for (const p of this.places) layOut(p, frame);
    }
    this.count++;
    this.pictures.update();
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
      if (p.hangars) p.hangars.visible = near < HANGARS;
      if (p.socks) p.socks.visible = near < SOCKS;
      this.moveGates(p);
      things!.geometry.setDrawRange(0, 3 * (near < THIN ? header!.triangles : header!.thick));
      this.stats.aircraft += header!.aircraft.length;
    }
  }

  /** Leaves out the standing aircraft of an airport that have left, and shows them again after a look back. */
  leave(ident: string, gone: ReadonlySet<number>): void {
    const p = this.places.find((q) => q.ident === ident);
    if (p?.state !== 'here') return;
    let changed = false;
    for (const [number, { attribute, index, up }] of p.spots) {
      const away = gone.has(number);
      if (away === p.gone.has(number)) continue;
      changed = true;
      if (away) p.gone.add(number);
      else p.gone.delete(number);
      attribute.setY(index, away ? DEEP : up);
      attribute.needsUpdate = true;
    }
    if (!changed) return;
    if (p.group.position.length() < SHADOWS) this.version++;
    this.shine(p);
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
    this.raise(p);
    p.hangars = this.hangars.of(p.ident);
    if (p.hangars) {
      p.hangars.userData['cast'] = this.solidCast;
      add(p.hangars);
    }
    // Those in hangars come after those of the file, whose numbers stay as they are.
    const aircraft = [...header.aircraft, ...this.hangars.aircraft(p.ident)];
    const all = fillPlaces({ ...header, aircraft }, this.kinds, this.airlines, p.ident);
    p.types = new Map(all.map((a) => [a.place, a.kind]));
    p.aircraft = all;
    this.shine(p);
    this.kinds.forEach((kind, k) => {
      const those = all.filter((a) => a.kind === k);
      if (!those.length) return;
      const i = new THREE.InstancedBufferGeometry();
      for (const [name, a] of Object.entries(this.corners)) i.setAttribute(name, a);
      i.setIndex(this.faces);
      i.setDrawRange(3 * kind.from, 3 * kind.triangles);
      const spots = Float32Array.from(those.flatMap((a) => a.spot));
      const attribute = new THREE.InstancedBufferAttribute(spots, 4);
      i.setAttribute('aSpot', attribute);
      those.forEach((a, index) => p.spots.set(a.place, { attribute, index, up: a.spot[1] }));
      const schemes = liveriesOf(kind.class).length;
      const paint = Float32Array.from(those, (a) =>
        a.carrier === undefined
          ? a.chance % schemes
          : a.carrier + (this.airlines[a.carrier]!.cargo ? FREIGHT : 0),
      );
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

  /** Terminals with their gates; they may arrive later than what stands around them. */
  furnish(
    fields: readonly FurnishedField[],
    bridge: ArrayBuffer | null,
    gear: GearShapes | null,
    /** Height of the ground above the sea, m. */
    height: (g: Geo) => number,
  ): void {
    for (const { field, gates, lanes, yard } of fields) {
      this.terminals.use(field, gates);
      if (bridge) this.bridges.use(field, gates, bridge);
      if (!gear || !yard) continue;
      const plans: Bridge[] = bridge ? planBridges(field.bridges, gates) : [];
      this.service.use(field, gates, plans, lanes, yard, gear, height);
    }
    if (gear)
      for (const ident of this.hangars.idents) {
        const { field, hangars } = this.hangars.known(ident)!;
        const up = field.halls[0]?.floor ?? 0;
        this.service.settle(ident, field.at, airfieldLife(field, hangars), up, gear, height);
      }
    for (const p of this.places) if (p.state === 'here') this.raise(p);
  }

  /** Lights on terminals, hangars and fuel points, and what the aircraft keep from the ground. */
  private shine(p: Place): void {
    const to = noLights();
    const terminals = this.terminals.known(p.ident);
    const hangars = this.hangars.known(p.ident);
    if (terminals) terminalLights(terminals.field, terminals.gates, to);
    if (terminals) towerLights(terminals.field.at[2], this.service.towers(p.ident), to);
    if (hangars) hangarLights(hangars.field, hangars.hangars, to);
    for (const a of p.aircraft) {
      if (p.gone.has(a.place)) continue;
      const shape = (this.shades[a.kind] ??= shadeOf(this.kinds[a.kind]!));
      layShade(shape, a.spot, to);
    }
    this.onLights(p.ident, to);
  }
  private readonly shades: ReturnType<typeof shadeOf>[] = [];

  private raise(p: Place): void {
    if (p.terminals || p.crew) return;
    p.terminals = this.terminals.of(p.ident);
    if (p.terminals) p.terminals.userData['cast'] = this.solidCast;
    p.bridges = this.bridges.of(p.ident);
    p.crew = this.service.of(p.ident);
    if (p.terminals) this.shine(p);
    const all = [p.terminals, ...(p.bridges?.meshes ?? []), ...(p.crew?.meshes ?? [])];
    for (const m of all) {
      if (!m) continue;
      m.renderOrder ||= 11;
      m.onBeforeRender = () => this.onDraw();
      p.group.add(m);
    }
    this.version++;
  }

  /** Tells who is at the gates, so that the bridges can come and go. */
  receive(
    time: number,
    of: ReadonlyMap<string, ReadonlyMap<number, Visit>>,
    pushes: ReadonlyMap<string, Pushes>,
  ): void {
    this.visits = { time, of, pushes };
  }

  private readonly eye = new THREE.Vector3();
  private stirred = 0;
  private moveGates(p: Place): void {
    const { bridges: f, crew, group } = p;
    if (!f && !crew) return;
    this.eye.copy(group.position).negate().applyQuaternion(group.quaternion.clone().invert());
    const { visits } = this;
    const time = visits?.time ?? 0;
    const here = visits?.of.get(p.ident) ?? null;
    const kindOf = (craft: number) => p.types.get(craft);
    if (f) this.bridges.place(f, this.eye, time, here, this.kinds, kindOf);
    if (crew) {
      const pushes = visits?.pushes.get(p.ident) ?? null;
      this.service.place(crew, this.eye, time, here, this.kinds, kindOf, pushes);
    }
    // Shadows that stand still are drawn once; those of a moving bridge follow it twice a second.
    const stirred = !!f?.stirred || !!crew?.stirred;
    if (stirred && group.position.length() < SHADOWS && this.count - this.stirred > 30) {
      if (f) f.stirred = false;
      if (crew) crew.stirred = false;
      this.stirred = this.count;
      this.version++;
    }
  }

  private drop(p: Place): void {
    this.onLights(p.ident, null);
    this.group.remove(p.group);
    for (const o of p.group.children) (o as THREE.Mesh).geometry.dispose();
    const signs = p.terminals?.material as THREE.ShaderMaterial | undefined;
    signs?.uniforms['uSigns']!.value.dispose();
    signs?.dispose();
    p.group.clear();
    p.spots.clear();
    p.gone.clear();
    Object.assign(p, {
      state: 'idle',
      things: null,
      terminals: null,
      hangars: null,
      bridges: null,
      crew: null,
      aircraft: [],
      socks: null,
      header: null,
    });
  }

  dispose(): void {
    for (const p of this.places) if (p.state === 'here') this.drop(p);
    const all = [this.solid, this.lamps, this.solidCast, ...this.parked, ...this.parkedCast];
    for (const m of all) m.dispose();
    this.windsocks.dispose();
    this.terminals.dispose();
    this.hangars.dispose();
    this.bridges.dispose();
    this.service.dispose();
    this.pictures.dispose();
    this.movers.dispose();
  }
}
