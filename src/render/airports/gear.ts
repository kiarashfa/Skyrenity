import * as THREE from 'three';
import { type Files, getData } from '../../platform/data.ts';
import { DEG, type Geo, LocalFrame } from '../../sim/math/geo.ts';
import type { ParkedKind } from '../../world/airfields.ts';
import type { Bridge } from '../../world/bridges.ts';
import type { Nook } from '../../world/hangars.ts';
import { type Push, Pushback } from '../../world/pushback.ts';
import {
  GEAR,
  type Gear,
  gearAt,
  luck,
  type Placed,
  type Slot,
  slotsOf,
  type Step,
  Surroundings,
  type Walker,
  walkerAt,
  type Work,
  workSteps,
  type Yard,
  type YardFile,
} from '../../world/service.ts';
import { corners, type Gate, type TerminalField } from '../../world/terminals.ts';
import { shadeMaterial, shadeShape } from '../life/shade.ts';
import { castMaterial } from '../scene-shadow.ts';
import { stack } from '../trees/trees.ts';
import type { Visit } from './bridges.ts';
import {
  GEAR_BEAM_FRAGMENT,
  GEAR_BEAM_VERTEX,
  GEAR_FRAGMENT,
  GEAR_SHADE_FRAGMENT,
  GEAR_SHADE_VERTEX,
  GEAR_VERTEX,
  PERSON_FRAGMENT,
  PERSON_VERTEX,
} from './gear-shaders.ts';

/** Up to these ways vehicles are drawn with all details, with fewer, and as a few plain faces, m. */
const LEVELS = [55, 230, 1700] as const;
/** The same for cones and chocks, and for people. */
const SMALL = [40, 350] as const;
const PEOPLE = [26, 320] as const;
/** Moving things have a shadow of their own up to this way, m. */
const SHADED = 420;
/** Room for things of one kind and level. */
const MOST = 700;
const MOST_PEOPLE = 160;
/** Time for plans in one picture, ms: more while a whole airport is new. */
const PLANNING = [1, 3] as const;
/** What stands still is looked at anew after this time, s, and sorted by its distance after so many pictures. */
const LOOK = 0.25;
const SORT = 8;
const EARTH = 6.371e6;

interface ShapeIndex {
  size: number;
  squares: number;
  bones: number;
  frames: number;
  shapes: { name: string; box: number[]; levels: { corners: number; faces: number }[] }[];
  clips: Record<string, { from: number; count: number; seconds: number }>;
}
interface Level {
  attributes: Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute>;
  faces: THREE.BufferAttribute;
}
/** Vehicles, small gear and people of the aprons, see scripts/pipeline/gear.mjs. */
export interface GearShapes {
  index: ShapeIndex;
  shapes: Map<string, { box: number[]; levels: Level[] }>;
  pictures: THREE.Texture;
  moves: THREE.DataTexture;
}

export async function loadGear(files: Files, packed: boolean): Promise<GearShapes> {
  const file = await (await getData(files('gear.mesh'))).arrayBuffer();
  const size = new DataView(file).getUint32(0, true);
  const text = new TextDecoder().decode(new Uint8Array(file, 4, size));
  const index = JSON.parse(text) as ShapeIndex;
  const body = new Blob([new Uint8Array(file, 4 + size)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const [data, pictures] = await Promise.all([
    new Response(body).arrayBuffer(),
    stack(files('gear.webp'), index.size, index.squares, 6, packed),
  ]);
  let from = 0;
  const take = (bytes: number) => (from += bytes) - bytes;
  const shapes: GearShapes['shapes'] = new Map();
  for (const { name, box, levels } of index.shapes) {
    const all = levels.map(({ corners: n, faces }): Level => {
      const places = new THREE.InterleavedBuffer(new Int16Array(data, take(8 * n), 4 * n), 4);
      const ways = new THREE.InterleavedBuffer(new Int8Array(data, take(4 * n), 4 * n), 4);
      const attributes: Level['attributes'] = {
        position: new THREE.InterleavedBufferAttribute(places, 3, 0),
        aPart: new THREE.InterleavedBufferAttribute(places, 1, 3),
        normal: new THREE.InterleavedBufferAttribute(ways, 3, 0, true),
        aSquare: new THREE.InterleavedBufferAttribute(ways, 1, 3),
        uv: new THREE.BufferAttribute(new Uint16Array(data, take(4 * n), 2 * n), 2, true),
        aColor: new THREE.BufferAttribute(new Uint8Array(data, take(4 * n), 4 * n), 4),
      };
      if (name === 'person') {
        for (const [k, normal] of [
          ['aBones', false],
          ['aWeights', true],
        ] as const)
          attributes[k] = new THREE.BufferAttribute(
            new Uint8Array(data, take(4 * n), 4 * n),
            ...([4, normal] as const),
          );
      }
      const list = new Uint16Array(data, take(2 * (faces + (faces % 2))), faces);
      return { attributes, faces: new THREE.BufferAttribute(list, 1) };
    });
    shapes.set(name, { box, levels: all });
  }
  const { bones, frames } = index;
  const rows = new Float32Array(data, take(48 * bones * frames), 12 * bones * frames);
  const moves = new THREE.DataTexture(
    ...([rows, 3 * bones, frames, THREE.RGBAFormat, THREE.FloatType] as const),
  );
  moves.needsUpdate = true;
  return { index, shapes, pictures, moves };
}

type Pile = {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  spot: THREE.InstancedBufferAttribute;
  state: THREE.InstancedBufferAttribute;
  count: number;
  /** How many of them stand still: those come first and stay in the list for some pictures. */
  still: number;
};

/** Something with its place in the space of what stands on the airport. */
interface Thing extends Placed {
  east: number;
  up: number;
  south: number;
}

/** One gate with everything that belongs to it. */
interface Post {
  gate: Gate;
  slots: Slot[];
  around: Surroundings | null;
  /** Things that never move and people who stay there, where no aircraft comes and goes. */
  fixed: { things: Placed[]; work: Work } | null;
  /** What happens there with each type of aircraft. */
  works: Map<number, Work | null>;
  /** Heights of the ground in squares of some meters, asked for when they are needed. */
  heights: Map<number, number>;
  /** The gate itself in the space of what stands on the airport: east and south. */
  east: number;
  south: number;
  /** What was there when it was last looked at, and who was at the gate. */
  things: Thing[];
  seen: {
    time: number;
    kind: number;
    came: number;
    goes: number;
    work: Work | null;
    moves: boolean;
  };
  /** Which things stood still when the shadows were drawn. */
  still: string;
  /** The aircraft that is pushed out of here, with its tug and crew. */
  out: Pushback | null;
}

/** Who is pushed out of which stand, and the clock of its plan. */
export type Pushes = ReadonlyMap<number, { push: Push; clock: number }>;

/** While an aircraft is pushed its tug is with it and not where the plan of the gate has it. */
function tow(out: Pushback, things: Placed[], clock = 0): void {
  const at = out.tug(clock);
  const tug = things.find((t) => t.gear === 'tug');
  if (at && tug) Object.assign(tug, at, { lift: 0, moves: true });
}

/** What is known about an airport before anybody looks at it. */
interface Known {
  heading: number;
  up: number;
  ground: (x: number, y: number) => number;
  yard: Yard | null;
  file: YardFile | null;
  nooks: readonly Nook[];
}

/** Everything around the gates of one airport. */
export interface Crew {
  meshes: THREE.Object3D[];
  piles: Map<Gear, Pile[]>;
  people: Pile[];
  shade: Pile;
  beams: Pile;
  posts: Post[];
  /** Height of the ground at a place of the airport, m above the sea. */
  ground: (x: number, y: number) => number;
  heading: number;
  /** Height of the airport, m. */
  up: number;
  /** Something has come to rest or set off since the shadows were drawn. */
  stirred: boolean;
  /** Pictures since everything that stands still was sorted. */
  age: number;
  /** Which gate forgets its heights next: finer ground may have arrived. */
  turn: number;
}

/** Share of the height that throws most of the shadow: seats, rails and roofs on posts hardly count. */
const DENSE: Partial<Record<Gear, number>> = { belt: 0.55, tractor: 0.6, stairs: 0.55, tug: 0.75 };

/** Edge length of the squares in which the height of the ground is asked for, m. */
const PATCH = 5;

/** Vehicles and people around the gates. */
export class Service {
  readonly material: THREE.ShaderMaterial;
  readonly cast: THREE.ShaderMaterial;
  readonly crowd: THREE.ShaderMaterial;
  readonly shade: THREE.ShaderMaterial;
  readonly beam: THREE.ShaderMaterial;
  readonly stats = { gear: 0, people: 0, moving: 0, unplanned: 0 };
  private shapes: GearShapes | null = null;
  private readonly fields = new Map<string, Known>();
  private readonly pictures: THREE.IUniform<THREE.Texture | null> = { value: null };
  private readonly moves: THREE.IUniform<THREE.Texture | null> = { value: null };

  constructor(private readonly uniforms: Record<string, THREE.IUniform>) {
    const own = { ...uniforms, uPictures: this.pictures, uMoves: this.moves };
    const make = (vertexShader: string, fragmentShader: string) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        ...{ vertexShader, fragmentShader, uniforms: own, side: THREE.DoubleSide },
      });
    this.material = make(GEAR_VERTEX, GEAR_FRAGMENT);
    this.crowd = make(PERSON_VERTEX, PERSON_FRAGMENT);
    this.cast = castMaterial(GEAR_VERTEX, own);
    this.shade = shadeMaterial(GEAR_SHADE_VERTEX, GEAR_SHADE_FRAGMENT, own);
    this.beam = shadeMaterial(GEAR_BEAM_VERTEX, GEAR_BEAM_FRAGMENT, own);
    this.beam.blendSrc = this.beam.blendDst = THREE.OneFactor;
  }

  get later(): THREE.Material[] {
    return [this.material, this.crowd, this.shade, this.beam];
  }

  use(
    field: TerminalField,
    gates: readonly Gate[],
    bridges: readonly Bridge[],
    lanes: Yard['lanes'],
    file: YardFile,
    shapes: GearShapes,
    /** Height of the ground above the sea. */
    height: (g: Geo) => number,
  ): void {
    this.take(shapes);
    const rings = [...field.halls.map((h) => h.ring), ...file.rings].map(corners);
    const place = this.known(field.ident, field.at, field.halls[0]?.floor ?? 0, height);
    place.yard = { gates, bridges, rings, lanes };
    place.file = file;
  }

  /** People and machines that stay around some places of an airport. */
  settle(
    ident: string,
    at: readonly [number, number, number],
    nooks: readonly Nook[],
    up: number,
    shapes: GearShapes,
    height: (g: Geo) => number,
  ): void {
    this.take(shapes);
    this.known(ident, at, up, height).nooks = nooks;
  }

  private take(shapes: GearShapes): void {
    this.shapes = shapes;
    this.pictures.value = shapes.pictures;
    this.moves.value = shapes.moves;
  }
  private known(
    ident: string,
    at: readonly [number, number, number],
    up: number,
    height: (g: Geo) => number,
  ): Known {
    const old = this.fields.get(ident);
    if (old) return old;
    const [lat, lon, heading] = at;
    const frame = new LocalFrame({ lat: lat * DEG, lon: lon * DEG, height: 0 });
    const [sin, cos] = [Math.sin(heading * DEG), Math.cos(heading * DEG)];
    const ground = (x: number, y: number) =>
      height(frame.toGeo({ x: x * sin - y * cos, y: 0, z: -(x * cos + y * sin) }));
    const made: Known = { heading: heading * DEG, up, ground, yard: null, file: null, nooks: [] };
    this.fields.set(ident, made);
    return made;
  }

  /** Where the mobile light towers of an airport stand, with the ground there, m above the sea. */
  towers(ident: string): { x: number; y: number; turn: number; ground: number }[] {
    const found = this.fields.get(ident);
    if (!found?.yard) return [];
    const { yard, file, ground } = found;
    return yard.gates.flatMap((g) =>
      slotsOf(file!, g.stand)
        .filter((s) => s.unit === 'tower')
        .map(({ x, y, turn }) => ({ x, y, turn, ground: ground(x, y) })),
    );
  }

  of(ident: string): Crew | null {
    const found = this.fields.get(ident);
    const { shapes } = this;
    if (!found || !shapes) return null;
    const pile = (g: THREE.InstancedBufferGeometry, most: number, m: THREE.Material): Pile => {
      const [spot, state] = [0, 1].map(() =>
        new THREE.InstancedBufferAttribute(new Float32Array(4 * most), 4).setUsage(
          THREE.DynamicDrawUsage,
        ),
      ) as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute];
      g.setAttribute('aSpot', spot);
      g.setAttribute('aState', state);
      g.instanceCount = 0;
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.visible = false;
      return { mesh, spot, state, count: 0, still: 0 };
    };
    const levels = (name: string, most: number, m: THREE.Material) =>
      shapes.shapes.get(name)!.levels.map(({ attributes, faces }) => {
        const g = new THREE.InstancedBufferGeometry();
        for (const [key, a] of Object.entries(attributes)) g.setAttribute(key, a);
        g.setIndex(faces);
        return pile(g, most, m);
      });
    const piles = new Map(GEAR.map((name) => [name, levels(name, MOST, this.material)]));
    for (const p of [...piles.values()].flat()) {
      p.mesh.userData['cast'] = this.cast;
      p.mesh.userData['small'] = true;
    }
    const people = levels('person', MOST_PEOPLE, this.crowd);
    const shade = pile(shadeShape([]), MOST, this.shade);
    const size = new THREE.InstancedBufferAttribute(new Float32Array(4 * MOST), 4);
    shade.mesh.geometry.setAttribute('aSize', size.setUsage(THREE.DynamicDrawUsage));
    shade.mesh.renderOrder = 21;
    const beams = pile(shadeShape([]), MOST, this.beam);
    beams.mesh.renderOrder = 22;
    const { heading, up, yard, file, ground, nooks } = found;
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const never = { time: NaN, kind: -1, came: 0, goes: 0, work: null, moves: false };
    const post = (gate: Gate, rest: Pick<Post, 'slots' | 'around' | 'fixed'>): Post => ({
      ...{ east: gate.x * sin - gate.y * cos, south: -(gate.x * cos + gate.y * sin) },
      ...{ things: [], seen: { ...never } },
      ...{ gate, ...rest, works: new Map(), heights: new Map(), still: '', out: null },
    });
    const posts = (yard?.gates ?? []).map((gate) =>
      post(gate, {
        ...{ slots: slotsOf(file!, gate.stand), around: new Surroundings(yard!, gate) },
        fixed: null,
      }),
    );
    nooks.forEach(({ x, y, people: walkers, things }, k) => {
      const gate: Gate = { name: '', x, y, turn: 0, place: 0, craft: -1, stand: -1 - k };
      const work: Work = { shape: null, jobs: [], people: walkers, marks: [] };
      posts.push(post(gate, { slots: [], around: null, fixed: { things, work } }));
    });
    return {
      meshes: [...[...piles.values()].flat(), ...people, shade, beams].map((p) => p.mesh),
      ...{
        piles,
        people,
        shade,
        beams,
        posts,
        ground,
        heading,
        up,
        stirred: true,
        age: SORT,
        turn: 0,
      },
    };
  }

  /**
   * Puts everything where it is at this time. `eye` is the camera in the space of what stands on the
   * airport, `kindOf` tells the type of an aircraft of the airport's file.
   */
  place(
    c: Crew,
    eye: THREE.Vector3,
    time: number,
    visits: ReadonlyMap<number, Visit> | null,
    kinds: readonly ParkedKind[],
    kindOf: (craft: number) => number | undefined,
    pushes: Pushes | null = null,
  ): void {
    const { stats } = this;
    const { ground } = c;
    this.night = this.uniforms['uLampPower']!.value > 0;
    Object.assign(stats, { gear: 0, people: 0, moving: 0, unplanned: 0 });
    const near: Post[] = [];
    const all = [...[...c.piles.values()].flat(), ...c.people, c.shade, c.beams];
    const [sin, cos] = [Math.sin(c.heading), Math.cos(c.heading)];
    // Now and then the ground is looked at anew.
    if (c.posts.length) {
      c.turn = (c.turn + 1) % (c.posts.length * 8);
      if (c.turn % 8 === 0) c.posts[c.turn / 8]!.heights.clear();
    }
    let nearest: { post: Post; kind: number; way: number } | null = null;
    for (const post of c.posts) {
      const { gate, seen } = post;
      const way = Math.hypot(post.east - eye.x, post.south - eye.z, eye.y - c.up);
      if (way > LEVELS[2]) continue;
      const { fixed } = post;
      const visit: Visit | undefined = fixed
        ? undefined
        : visits
          ? visits.get(gate.stand)
          : gate.craft >= 0
            ? { craft: gate.craft, kind: -1, came: -Infinity, goes: Infinity }
            : undefined;
      let work: Work | null = fixed?.work ?? null;
      let kind = -1;
      if (visit) {
        kind = visit.craft >= 0 ? (kindOf(visit.craft) ?? -1) : visit.kind;
        const known = post.works.get(kind);
        if (known !== undefined) work = known;
        else if (kinds[kind]) {
          stats.unplanned++;
          if (!nearest || way < nearest.way) nearest = { post, kind, way };
        }
      }
      const [came, goes] = visit
        ? [visit.came, visit.goes]
        : [fixed ? -Infinity : Infinity, Infinity];
      const push = pushes?.get(gate.stand);
      if (post.out && post.out.push !== push?.push) post.out = null;
      if (push && work && !post.out && kinds[kind]?.skin) {
        const slot = work.jobs.find((j) => j?.slot.unit === 'tug')?.slot ?? null;
        const { place } = gate;
        post.out = new Pushback(push.push, kinds[kind]!, place, post.around!, slot, work.people);
      }
      post.out?.think(1);
      const same = seen.work === work && seen.came === came && seen.goes === goes;
      if (!same || seen.moves || !(Math.abs(time - seen.time) < LOOK)) {
        const things = fixed?.things ?? gearAt(gate, post.slots, work, time, came, goes);
        if (post.out) tow(post.out, things, pushes?.get(gate.stand)?.clock);
        this.look(c, post, things, sin, cos, ground, way);
        const moves = post.things.some((t) => t.moves);
        // Not all gates in the same picture.
        const from = time - luck(gate.stand, 5) * LOOK * (same ? 0 : 1);
        post.seen = { time: from, kind, came, goes, work, moves };
      }
      near.push(post);
    }
    const sorts = ++c.age > SORT;
    if (sorts) {
      c.age = 0;
      for (const p of all) p.count = 0;
      for (const post of near) for (const t of post.things) if (!t.moves) this.lay(c, t, eye);
      for (const p of all) p.still = p.count;
    } else for (const p of all) p.count = p.still;
    for (const post of near) {
      const { seen } = post;
      if (seen.moves) for (const t of post.things) if (t.moves) this.lay(c, t, eye);
      // Those who push an aircraft walk far from their gate.
      const reach = PEOPLE[1] + (post.out ? 240 : 60);
      if (!seen.work || Math.hypot(post.east - eye.x, post.south - eye.z) > reach) continue;
      const clock = pushes?.get(post.gate.stand)?.clock ?? 0;
      seen.work.people.forEach((w, k) => {
        const step = post.out?.walker(k, clock, time) ?? walkerAt(w, time, seen.came, seen.goes);
        this.stand(c, post, w, step, eye, sin, cos, ground);
      });
    }
    if (nearest) this.plan(nearest.post, nearest.kind, kinds, stats.unplanned > 20);
    for (const p of all) {
      p.mesh.visible = p.count > 0;
      p.mesh.geometry.instanceCount = p.count;
      const from = sorts ? 0 : p.still;
      stats.gear += p.count;
      if (p.count <= from) continue;
      const list = [p.spot, p.state];
      if (p === c.shade) list.push(p.mesh.geometry.getAttribute('aSize') as typeof p.spot);
      for (const a of list) {
        a.clearUpdateRanges();
        a.addUpdateRange(4 * from, 4 * (p.count - from));
        a.needsUpdate = true;
      }
    }
  }

  /** Height of the ground at a place in the space of what stands on the airport. */
  private height(post: Post, x: number, y: number, ground: (x: number, y: number) => number) {
    const { heights } = post;
    const at = (i: number, j: number) => {
      const key = (i + 32768) * 65536 + j + 32768;
      let h = heights.get(key);
      if (h === undefined) heights.set(key, (h = ground(i * PATCH, j * PATCH)));
      return h;
    };
    const [i, j] = [Math.floor(x / PATCH), Math.floor(y / PATCH)];
    const [u, v] = [x / PATCH - i, y / PATCH - j];
    const low = at(i, j) * (1 - u) + at(i + 1, j) * u;
    const high = at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u;
    return low * (1 - v) + high * v - (x * x + y * y) / (2 * EARTH);
  }

  /** The plan for a gate goes on a little. */
  private planning: { post: Post; kind: number; steps: ReturnType<typeof workSteps> } | null = null;
  private plan(post: Post, kind: number, kinds: readonly ParkedKind[], many: boolean): void {
    const until = performance.now() + PLANNING[many ? 1 : 0];
    this.planning ??= { post, kind, steps: workSteps(post.around!, post.slots, kinds[kind]!) };
    const { steps, ...now } = this.planning;
    do {
      const { done, value } = steps.next();
      if (!done) continue;
      now.post.works.set(now.kind, value);
      this.planning = null;
      return;
    } while (performance.now() < until);
  }

  /** Keeps what is at a gate, with its height, and notes whether something has come to rest or set off. */
  private look(
    c: Crew,
    post: Post,
    things: Placed[],
    sin: number,
    cos: number,
    ground: (x: number, y: number) => number,
    way: number,
  ): void {
    let still = '';
    post.things = things.map((t) => {
      if (t.gear !== 'cone') still += t.moves ? '1' : `${Math.round(t.x)}`;
      return {
        ...t,
        ...{ east: t.x * sin - t.y * cos, south: -(t.x * cos + t.y * sin) },
        up: this.height(post, t.x, t.y, ground),
      };
    });
    if (still === post.still) return;
    post.still = still;
    c.age = SORT;
    // Far away the shadow of a cart is not worth a new drawing of all shadows.
    if (way < SHADED) c.stirred = true;
  }

  private night = false;
  private lay(c: Crew, t: Thing, eye: THREE.Vector3): void {
    const { east, up, south } = t;
    const way = Math.hypot(east - eye.x, eye.y - up, south - eye.z);
    const small = t.gear === 'cone' || t.gear === 'chock';
    const level = (small ? SMALL : LEVELS).findIndex((l) => way < l);
    if (t.moves) this.stats.moving++;
    if (level < 0) return;
    const p = c.piles.get(t.gear)![level]!;
    if (p.count >= MOST) return;
    const k = p.count++;
    const heading = c.heading - t.turn;
    p.spot.setXYZW(k, east, up, south, heading);
    // A number for its paint, and more when it moves.
    const own = t.gear === 'tractor' || t.gear === 'cart' || t.gear === 'stairs';
    const paint = (own ? Math.floor(t.luck * 8) : 0) + (t.moves ? 8 : 0);
    p.state.setXYZW(k, t.lift, t.rolled, t.bend, paint);
    // By day the shadow maps know what stands still; lamps throw no shadows in them.
    if (way > SHADED || small || !(t.moves || this.night)) return;
    const box = this.shapes!.shapes.get(t.gear)!.box;
    this.darken(c, east, up, south, heading, box, DENSE[t.gear] ?? 0.95);
    if (!this.night || !t.moves || t.gear === 'cart' || c.beams.count >= MOST) return;
    const n = c.beams.count++;
    c.beams.spot.setXYZW(n, east, up, south, heading);
    c.beams.state.setXYZW(n, box[5]!, 0, 0, 0);
  }

  private darken(
    c: Crew,
    east: number,
    up: number,
    south: number,
    heading: number,
    box: readonly number[],
    dense = 1,
  ): void {
    const s = c.shade;
    if (s.count >= MOST) return;
    const k = s.count++;
    s.spot.setXYZW(k, east, up, south, heading);
    const size = s.mesh.geometry.getAttribute('aSize') as THREE.InstancedBufferAttribute;
    // Behind, ahead, half width and height.
    size.setXYZW(k, box[2]!, box[5]!, ((box[3]! - box[0]!) / 2) * 0.92, box[4]! * dense);
  }

  private stand(
    c: Crew,
    post: Post,
    w: Walker,
    s: Step,
    eye: THREE.Vector3,
    sin: number,
    cos: number,
    ground: (x: number, y: number) => number,
  ): void {
    const east = s.x * sin - s.y * cos;
    const south = -(s.x * cos + s.y * sin);
    const up = this.height(post, s.x, s.y, ground);
    const way = Math.hypot(east - eye.x, up - eye.y, south - eye.z);
    const level = PEOPLE.findIndex((l) => way < l);
    if (level < 0) return;
    const p = c.people[level]!;
    if (p.count >= MOST_PEOPLE) return;
    const k = p.count++;
    this.stats.people++;
    const heading = c.heading - s.turn;
    p.spot.setXYZW(k, east, up, south, heading);
    const { clips } = this.shapes!.index;
    const frame = (name: string, seconds: number) => {
      const { from, count, seconds: long } = clips[name]!;
      const at = ((((seconds / long) % 1) + 1) % 1) * count;
      const a = Math.floor(at) % count;
      return { a: from + a, b: from + ((a + 1) % count), mix: at - Math.floor(at) };
    };
    const looks = luck(Math.floor(w.luck * 1e6), s.stop) < 0.45 ? 'look_around' : 'idle';
    const stands = s.waves ? 'wave' : looks;
    const walk = frame('walk', s.since);
    const idle = frame(stands, s.since + w.luck * 5);
    if (s.walks > 0.99) p.state.setXYZW(k, walk.a, walk.b, walk.mix, w.luck);
    else if (s.walks < 0.01) p.state.setXYZW(k, idle.a, idle.b, idle.mix, w.luck);
    else p.state.setXYZW(k, idle.a, walk.a, s.walks, w.luck);
    this.darken(c, east, up, south, heading, [-0.24, 0, -0.16, 0.24, 1.75, 0.16]);
  }

  dispose(): void {
    for (const m of [this.material, this.cast, this.crowd, this.shade, this.beam]) m.dispose();
    this.shapes?.pictures.dispose();
    this.shapes?.moves.dispose();
  }
}
