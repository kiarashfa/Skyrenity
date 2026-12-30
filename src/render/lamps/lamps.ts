import * as THREE from 'three';
import { getData } from '../../platform/data.ts';
import { DEG, type LocalFrame, type Vec3 } from '../../sim/math/geo.ts';
import type { AirportEntry } from '../../world/airports.ts';
import {
  type LampIndex,
  type LampSquare,
  lampsOn,
  readFieldLamps,
  readLamps,
  RED,
} from '../../world/lamps.ts';
import { lightAt, type Lights, mastPools, POOL, SHADE, SPOT } from '../../world/apron-light.ts';
import type { Listed } from '../../world/lists.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT } from '../glsl.ts';
import { LAMP_KEYS, LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { away, layOut, type MapSquare, passing, type Square, square } from '../squares.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { LAMP_LAYER, LAMP_PIXELS } from './light.ts';
import {
  FIELD_LAMP_VERTEX,
  FIELD_STREAK_VERTEX,
  LAMP_POINT_VERTEX,
  FIELD_SHADE_FRAGMENT,
  FIELD_SHADE_VERTEX,
  FLOOD_POINT_VERTEX,
  MAST_POOL_FRAGMENT,
  MAST_POOL_VERTEX,
  POOL_FRAGMENT,
  POOL_VERTEX,
  POST_VERTEX,
  postFragment,
  STREAK_VERTEX,
  TRAFFIC_VERTEX,
} from './shaders.ts';
import { SPARK_FRAGMENT } from './spark.ts';
import { STREAK_FRAGMENT } from './streak.ts';

/** Edge lengths of the fine and of the wide map of light, m, and how far the camera moves before they are redrawn. */
const SIZES = [3000, 22_000] as const;
const MOVES = [240, 2200] as const;
/** Lamps are loaded this close to the camera at night, and by day, when only their posts are seen, m. */
const FAR = 46_000;
const BY_DAY = 1200;
/** Within the first distance every lamp is drawn, beyond it ever fewer, m. */
const ALL = 6500;
/** Lights of cars are lost among all others beyond this way, m. */
const TRAFFIC = 20_000;
/** Posts stand up to this far away, and this many at most, m. */
const POSTS = 420;
const MOST_POSTS = 1400;
/** The posts are chosen anew when the camera has moved this far, m. */
const POST_MOVE = 40;
/** Lamps of airports are loaded this close and let go beyond the second distance, m. */
const FIELD = 30_000;
/** Places around the camera at which the light of an apron is asked for, m. */
const AROUND = [
  [0, 0],
  [28, 0],
  [-28, 0],
  [0, 28],
  [0, -28],
] as const;
const FIELD_LEAVE = 36_000;
const AGAIN = 10_000;
/** Brightest light of an avenue for an eye that is used to the night. */
const BRIGHTEST = 1.1;
/** Light of an avenue against the sun, times the share that one direction gets. */
const AGAINST_SUN = 0.0012;
/** Rows and columns of the picture of all towns, and the length that it covers, m. */
export const GLOW_CELLS = 96;
export const GLOW_SPAN = 96_000;

interface Part extends MapSquare {
  url: string;
  bytes: number;
  state: 'idle' | 'asked' | 'here';
  group: THREE.Group;
  pool: THREE.Mesh | null;
  points: THREE.Points | null;
  streaks: THREE.Mesh | null;
  traffic: THREE.Points[];
  data: LampSquare | null;
}

interface FieldPart extends Square {
  url: string;
  bytes: number;
  state: 'idle' | 'asked' | 'here';
  points: THREE.Points | null;
  /** The same lamps in wet pavement. */
  wet: THREE.Mesh | null;
  pool: THREE.Mesh | null;
  ident: string;
  /** Floodlights, doors and shades: what is drawn into the maps, and the lamps themselves. */
  more: { flat: THREE.Mesh[]; points: THREE.Points | null; pools: readonly number[] } | null;
  /** Pools of its masts, as in `Lights`. */
  masts: number[];
}

/** A map of light that is being drawn. */
interface MapJob {
  k: 0 | 1;
  middle: THREE.Vector2;
  steps: { pools: (Part | FieldPart)[]; stripe: number }[];
  next: number;
}

const isTown = (p: Part | FieldPart): p is Part => 'data' in p;

/** Lamps of streets, freeways, lots and airports, their light on the ground, and the lights of far traffic. */
export class Lamps {
  readonly group = new THREE.Group();
  readonly stats = { squares: 0, waiting: 0 };
  onDraw: () => void = () => {};
  /** How bright the lamps of airports are switched. */
  readonly fieldLit = { value: 0 };
  /** Light of the towns below, for the clouds: east and south around `glowAt`. */
  readonly glow: THREE.DataTexture;
  readonly glowAt = new THREE.Vector2();
  /** Bytes of everything that the first picture needs from here. */
  planned = 0;
  private readonly parts: Part[] = [];
  private readonly fields: FieldPart[] = [];
  private readonly u;
  readonly lit = { value: 0 };
  /** The same for lamps of streets, of which only a part is drawn from afar. */
  private readonly some = { value: new THREE.Vector4(1000, 1, 1, 0) };
  readonly sea = { value: new THREE.Vector2() };
  readonly above = { value: 100 };
  /** Height of the camera above the ground, m. */
  readonly over = { value: 100 };
  private readonly view = { value: new THREE.Vector3() };
  private readonly amount = { value: 0.7 };
  private readonly poolMaterial: THREE.ShaderMaterial;
  private readonly mastMaterial: THREE.ShaderMaterial;
  private readonly shadeMaterial: THREE.ShaderMaterial;
  private readonly floodMaterial: THREE.ShaderMaterial;
  private readonly pointMaterial: THREE.ShaderMaterial;
  private readonly fieldMaterial: THREE.ShaderMaterial;
  private readonly streakMaterial: THREE.ShaderMaterial;
  private readonly wetMaterial: THREE.ShaderMaterial;
  private readonly traffic: [THREE.ShaderMaterial, THREE.ShaderMaterial];
  private readonly postMaterial: THREE.ShaderMaterial;
  private readonly posts: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly postsAt = new THREE.Vector3(NaN, 0, 0);
  private readonly mapScene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad = new THREE.Float32BufferAttribute(
    [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
    3,
  );
  /** Corners of a stripe: across from -1 to 1, along from 0 to 1. */
  private readonly stripe = new THREE.Float32BufferAttribute(
    [-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0],
    3,
  );
  private readonly middle = [new THREE.Vector2(), new THREE.Vector2()] as const;
  private readonly stale = [true, true];
  /** Share of lamps that were on when the maps were drawn. */
  private drawn = -1;
  private readonly glowData = new Uint8Array(GLOW_CELLS * GLOW_CELLS);
  private glowStale = false;
  private frame: LocalFrame | null = null;
  private count = 0;
  private busy = 0;

  constructor(
    private readonly shared: Shared,
    ground: Record<string, THREE.IUniform>,
    /** The texture that the maps of light are layers of. */
    private readonly target: THREE.WebGLArrayRenderTarget,
    file: Listed<LampIndex> | null,
    airports: AirportEntry[],
    folder: string,
  ) {
    this.u = pick(shared, 'uTime', 'uNoise');
    shared.uLampSize.value.set(...SIZES);
    shared.uLampMap.value = target.texture;
    const own = { ...this.u, uLit: this.lit, uSpark: shared.uSpark };
    const material = (
      vertexShader: string,
      fragmentShader: string,
      uniforms: Record<string, THREE.IUniform>,
      flat = false,
    ) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader,
        fragmentShader,
        uniforms,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        depthWrite: false,
        depthTest: !flat,
        side: THREE.DoubleSide,
      });
    const map = { uMapView: this.view, uLit: this.lit };
    this.poolMaterial = material(POOL_VERTEX, POOL_FRAGMENT, map, true);
    this.mastMaterial = material(MAST_POOL_VERTEX, MAST_POOL_FRAGMENT, map, true);
    this.shadeMaterial = material(FIELD_SHADE_VERTEX, FIELD_SHADE_FRAGMENT, map, true);
    this.floodMaterial = material(FLOOD_POINT_VERTEX, SPARK_FRAGMENT, own);
    this.pointMaterial = material(LAMP_POINT_VERTEX, SPARK_FRAGMENT, {
      ...own,
      uSpark: this.some,
    });
    this.fieldMaterial = material(FIELD_LAMP_VERTEX, SPARK_FRAGMENT, {
      ...own,
      uLit: this.fieldLit,
    });
    this.streakMaterial = material(STREAK_VERTEX, STREAK_FRAGMENT, {
      ...own,
      uAbove: this.above,
      uSea: this.sea,
    });
    this.wetMaterial = material(FIELD_STREAK_VERTEX, `#define WET\n${STREAK_FRAGMENT}`, {
      ...own,
      ...pick(shared, 'uWeather'),
      uLit: this.fieldLit,
      uOver: this.over,
      uSea: this.sea,
    });
    const run = (back: number) =>
      material(TRAFFIC_VERTEX, SPARK_FRAGMENT, {
        ...own,
        uBack: { value: back },
        uAmount: this.amount,
      });
    this.traffic = [run(0), run(1)];
    const light = GLSL_CLOUD_SHADOW + GLSL_LIGHT + GLSL_LAND;
    this.postMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: POST_VERTEX,
      fragmentShader: postFragment(light),
      uniforms: {
        ...own,
        ...pick(shared, ...SHADOW_KEYS, ...LIGHT_KEYS, ...LAMP_KEYS),
        ...ground,
      },
      side: THREE.DoubleSide,
    });
    this.posts = new THREE.Mesh(postShape(), this.postMaterial);
    this.posts.frustumCulled = false;
    this.posts.renderOrder = 14;
    this.posts.onBeforeRender = () => this.onDraw();
    this.posts.visible = false;
    this.group.add(this.posts);
    this.glow = new THREE.DataTexture(this.glowData, GLOW_CELLS, GLOW_CELLS, THREE.RedFormat);
    this.glow.magFilter = this.glow.minFilter = THREE.LinearFilter;
    this.glow.needsUpdate = true;
    for (const [x, y, tag, bytes] of file?.index.tiles ?? []) {
      this.parts.push({
        ...square(file!.index.zoom, x, y),
        url: `${file!.address}${x}_${y}.${tag}.lamps`,
        bytes,
        state: 'idle',
        group: new THREE.Group(),
        pool: null,
        points: null,
        streaks: null,
        traffic: [],
        data: null,
      });
    }
    for (const e of airports) {
      if (!e.lamps) continue;
      this.fields.push({
        middle: { lat: e.lat * DEG, lon: e.lon * DEG, height: 0 },
        side: 0,
        place: new THREE.Vector3(),
        turn: new THREE.Quaternion(),
        ident: e.ident,
        more: null,
        masts: [],
        url: folder + e.lamps,
        bytes: e.lampsBytes ?? 0,
        state: 'idle',
        points: null,
        wet: null,
        pool: null,
      });
    }
  }

  get later(): THREE.Material[] {
    const own = [this.pointMaterial, this.fieldMaterial, this.streakMaterial, ...this.traffic];
    const flat = [this.poolMaterial, this.mastMaterial, this.shadeMaterial];
    return [...own, ...flat, this.wetMaterial, this.floodMaterial, this.postMaterial];
  }

  get settled(): boolean {
    if (!this.parts.length && !this.fields.length) return true;
    return this.count > 0 && this.stats.waiting === 0 && !this.stale.includes(true) && !this.job;
  }

  /** `at` is the camera in the local frame, `above` its height over the sea, `pixels` for one radian. */
  update(
    renderer: THREE.WebGLRenderer,
    frame: LocalFrame,
    at: Vec3,
    above: number,
    pixels: number,
    hour: number,
    everything = false,
  ): void {
    this.light(at, above, pixels, hour);
    const on = this.lit.value > 0;
    if (frame !== this.frame) {
      // The maps stay where they are on the earth.
      for (const m of this.frame ? this.middle : []) {
        const p = frame.toLocal(this.frame!.toGeo({ x: m.x, y: 0, z: m.y }));
        m.set(p.x, p.z);
      }
      this.frame = frame;
      for (const p of [...this.parts, ...this.fields]) layOut(p, frame);
      if (this.job) this.stale[this.job.k] = true;
      this.job = null;
      this.postsAt.set(NaN, 0, 0);
    }
    if (everything || this.count % 10 === 0) this.choose(at, on, everything ? 8 : 2);
    this.count++;
    for (const { more, place, turn } of this.fields) {
      if (!more?.points) continue;
      more.points.position.set(place.x - at.x, place.y - at.y, place.z - at.z);
      more.points.quaternion.copy(turn);
      more.points.visible = on;
    }
    for (const p of [...this.parts, ...this.fields]) {
      if (p.state !== 'here') continue;
      const o = isTown(p) ? p.group : p.points!;
      o.position.set(p.place.x - at.x, p.place.y - at.y, p.place.z - at.z);
      o.quaternion.copy(p.turn);
      o.visible = isTown(p) ? on : this.fieldLit.value > 0;
      if (isTown(p)) {
        if (on) this.thin(p, at);
        continue;
      }
      const wet = p.wet!;
      wet.position.copy(o.position);
      wet.quaternion.copy(p.turn);
      wet.visible =
        o.visible &&
        this.shared.uWeather.value.x > 0.02 &&
        this.over.value < 250 &&
        o.position.length() < 6000;
    }
    if (this.count % 6 === 0) this.apron = on ? this.lookDown(at) : 0;
    this.setPosts(at);
    if (on) this.drawMaps(renderer, at, everything);
    else this.stale.fill(false);
    this.shared.uLampLayer.value.set(this.layers[0]!, this.layers[1]!);
    const [a, b] = this.middle;
    this.shared.uLampAt.value.set(a.x - at.x, a.y - at.z, b.x - at.x, b.y - at.z);
  }

  /**
   * All lamps shine whatever the hour: once behind the loading screen. The graphics chip gets each kind ready when it is
   * drawn for the first time, and would stand still for that when night falls.
   */
  rehearsal = false;

  /** Light of an airport's lamps on the ground around the camera, as long as it is low; 1 in the middle of an apron. */
  apron = 0;
  private lookDown(at: Vec3): number {
    const low = 1 - THREE.MathUtils.smoothstep(this.over.value, 25, 160);
    if (low <= 0) return 0;
    let sum = 0;
    const [v, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
    for (const p of this.fields) {
      if (!p.masts.length && !p.more) continue;
      v.set(at.x - p.place.x, at.y - p.place.y, at.z - p.place.z);
      if (v.length() > 6000) continue;
      v.applyQuaternion(turn.copy(p.turn).invert());
      // Not only right below: what is seen counts, too.
      for (const [e, s] of AROUND)
        for (const list of [p.masts, p.more?.pools ?? []])
          sum += lightAt(list, v.x + e, v.z + s) / AROUND.length;
    }
    return Math.min(1, sum / 0.9) * low * this.lit.value;
  }

  /** How bright lamps are for an eye that is used to the hour. */
  private light(at: Vec3, above: number, pixels: number, hour: number): void {
    const s = this.shared;
    const [sun, dark] = [s.uTrueSun.value.y, Math.min(1, s.uGray.value.w)];
    this.lit.value = this.rehearsal ? 1 : lampsOn(sun, dark);
    const real = this.rehearsal ? 1 : s.uEye.value * AGAINST_SUN;
    const power = BRIGHTEST * (1 - Math.exp(-real / BRIGHTEST));
    s.uLampPower.value = this.lit.value > 0 ? power : 0;
    const mist = s.uHaze.value.x * s.uHaze.value.z;
    // By day a lamp hardly shows; at night it outshines everything.
    const seen = (0.25 + 0.75 * s.uNight.value) / s.uExposure.value;
    s.uSpark.value.set(pixels, seen * 2.6, 1, mist);
    this.fieldLit.value = Math.max(this.lit.value, Math.min(1, Math.max(dark, mist * 6000 - 0.5)));
    this.above.value = above;
    this.sea.value.set(at.x % 4096, at.z % 4096);
    // Few are on the road after midnight.
    const h = ((hour % 24) + 24) % 24;
    this.amount.value = h > 23 || h < 5 ? 0.3 : 0.75;
  }

  /** From afar a part of the lamps stands for all of them. */
  private thin(p: Part, at: Vec3): void {
    const way = away(p, at);
    // Far away dozens of them fall into one pixel.
    const share = Math.max(0.1, (ALL / Math.max(way, ALL)) ** 1.2);
    const all = p.data!.lamps.length / 3;
    const n = Math.ceil(all * share);
    if (p.points) {
      p.points.geometry.setDrawRange(0, n);
      p.points.onBeforeRender = () => {
        this.some.value.copy(this.shared.uSpark.value);
        this.some.value.y *= share ** -0.6;
        this.some.value.z = share >= 1 ? 1e9 : n;
        this.pointMaterial.uniformsNeedUpdate = true;
        this.onDraw();
      };
    }
    if (p.streaks) p.streaks.visible = way < 13_000;
    for (const t of p.traffic) t.visible = way < TRAFFIC;
  }

  private choose(at: Vec3, on: boolean, most: number): void {
    const wanted: { p: Part | FieldPart; d: number }[] = [];
    this.stats.waiting = 0;
    this.stats.squares = 0;
    const far = on ? FAR : BY_DAY;
    for (const p of [...this.parts, ...this.fields]) {
      const d = away(p, at);
      const field = !isTown(p);
      const reach = field ? FIELD : far;
      if (p.state === 'here') {
        this.stats.squares++;
        if (d > (field ? FIELD_LEAVE : Math.max(far, 9000) * 1.2)) this.drop(p);
      }
      if (d > reach) continue;
      if (this.count === 0) this.planned += p.bytes;
      if (p.state === 'idle') wanted.push({ p, d });
      if (p.state !== 'here') this.stats.waiting++;
    }
    wanted.sort((a, b) => a.d - b.d);
    for (const { p } of wanted) {
      if (this.busy >= most) break;
      this.busy++;
      p.state = 'asked';
      void this.bring(p).finally(() => this.busy--);
    }
  }

  private async bring(p: Part | FieldPart): Promise<void> {
    try {
      const reply = await getData(p.url);
      const file = await reply.arrayBuffer();
      if (isTown(p)) this.build(p, await readLamps(file, p));
      else this.buildField(p, await readFieldLamps(file));
      p.state = 'here';
      const beyond = isTown(p) ? 0 : 2500;
      this.middle.forEach((m, k) => {
        if (away(p, { x: m.x, y: 0, z: m.y }) < SIZES[k]! * 0.71 + beyond) this.stale[k] = true;
      });
    } catch {
      setTimeout(() => (p.state = 'idle'), AGAIN);
    }
  }

  private add(p: THREE.Object3D, o: THREE.Mesh | THREE.Points, order: number): void {
    o.renderOrder = order;
    o.onBeforeRender = () => this.onDraw();
    p.add(o);
  }

  private build(p: Part, data: LampSquare): void {
    p.data = data;
    const n = data.lamps.length / 3;
    const reach = new THREE.Sphere(new THREE.Vector3(0, 100, 0), p.side * 0.95);
    const [lamps, looks] = [data.lamps, data.looks];
    if (n) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(lamps, 3));
      g.setAttribute('aLamp', g.getAttribute('position'));
      g.setAttribute('aLook', new THREE.BufferAttribute(looks, 4));
      g.boundingSphere = reach;
      p.points = new THREE.Points(g, this.pointMaterial);
      this.add(p.group, p.points, 33);
      p.pool = this.flat(lamps, looks);
      this.mapScene.add(p.pool);
      const shore: number[] = [];
      for (let k = 0; k < n; k++) if (looks[4 * k + 2]! & 1) shore.push(k);
      if (shore.length) {
        const [a, b] = [new Float32Array(3 * shore.length), new Uint8Array(4 * shore.length)];
        shore.forEach((k, i) => {
          a.set(lamps.subarray(3 * k, 3 * k + 3), 3 * i);
          b.set(looks.subarray(4 * k, 4 * k + 4), 4 * i);
        });
        const s = this.instanced([
          ['aLamp', passing(a, 3, 1)],
          ['aLook', passing(b, 4, 1)],
        ]);
        s.setAttribute('position', this.stripe);
        s.instanceCount = shore.length;
        // Stripes reach far out of their square.
        s.boundingSphere = new THREE.Sphere(new THREE.Vector3(), p.side * 2);
        p.streaks = new THREE.Mesh(s, this.streakMaterial);
        this.add(p.group, p.streaks, 22);
      }
      this.addGlow(p, data, 1);
    }
    if (data.from.length) {
      const { from, to, rows } = data;
      // Only on some roads cars come the other way as well: those pieces stand first.
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', passing(from, 3));
      g.setAttribute('aFrom', g.getAttribute('position'));
      g.setAttribute('aTo', passing(to, 3));
      g.setAttribute('aRow', passing(rows, 4));
      const sphere = new THREE.Sphere(new THREE.Vector3(0, 100, 0), p.side * 1.3);
      const back = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(g.attributes)) back.setAttribute(name, a);
      back.setDrawRange(0, data.both);
      this.traffic.forEach((m, k) => {
        const shape = k ? back : g;
        shape.boundingSphere = sphere;
        const t = new THREE.Points(shape, m);
        p.traffic.push(t);
        this.add(p.group, t, 33);
      });
    }
    this.group.add(p.group);
    this.postsAt.set(NaN, 0, 0);
  }

  private instanced(list: [string, THREE.BufferAttribute][]): THREE.InstancedBufferGeometry {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', this.quad);
    g.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [name, a] of list) g.setAttribute(name, a);
    return g;
  }

  private flat(lamps: Float32Array<ArrayBuffer>, looks: Uint8Array<ArrayBuffer>): THREE.Mesh {
    const g = this.instanced([
      ['aLamp', new THREE.InstancedBufferAttribute(lamps, 3)],
      ['aLook', new THREE.InstancedBufferAttribute(looks, 4)],
    ]);
    g.instanceCount = lamps.length / 3;
    const m = new THREE.Mesh(g, this.poolMaterial);
    m.frustumCulled = false;
    return m;
  }

  /** Adds the lamps of a square to the picture of all towns, or takes them out again. */
  private addGlow(p: Part, { lamps, looks }: LampSquare, sign: number): void {
    const o = this.glowOrigin(p);
    const cell = GLOW_SPAN / GLOW_CELLS;
    const sum = new Map<number, number>();
    for (let k = 0; k < looks.length / 4; k++) {
      if (looks[4 * k + 1] === RED) continue;
      const i = Math.floor((o.x + lamps[3 * k]!) / cell + GLOW_CELLS / 2);
      const j = Math.floor((o.z + lamps[3 * k + 2]!) / cell + GLOW_CELLS / 2);
      if (i < 0 || j < 0 || i >= GLOW_CELLS || j >= GLOW_CELLS) continue;
      const at = j * GLOW_CELLS + i;
      sum.set(at, (sum.get(at) ?? 0) + (looks[4 * k + 1] === 0 ? 0.55 : 1));
    }
    for (const [at, n] of sum) this.glowSum[at]! += sign * n;
    this.glowStale = true;
  }
  private readonly glowSum = new Float32Array(GLOW_CELLS * GLOW_CELLS);
  /** Middle of the picture of all towns: that of the first square that arrives. */
  private center: { lat: number; lon: number } | null = null;

  private glowOrigin(p: Square): { x: number; z: number } {
    this.center ??= { lat: p.middle.lat, lon: p.middle.lon };
    const { lat, lon } = this.center;
    return {
      x: (p.middle.lon - lon) * 6.378e6 * Math.cos(lat),
      z: (lat - p.middle.lat) * 6.371e6,
    };
  }

  /** Brings the picture of all towns to the graphics chip; `eye` is where the camera is. */
  updateGlow(eye: { lat: number; lon: number }): void {
    if (this.center) {
      const { lat, lon } = this.center;
      this.glowAt.set((eye.lon - lon) * 6.378e6 * Math.cos(lat), (lat - eye.lat) * 6.371e6);
      if (Math.max(Math.abs(this.glowAt.x), Math.abs(this.glowAt.y)) > GLOW_SPAN * 0.3) {
        this.center = { lat: eye.lat, lon: eye.lon };
        this.glowSum.fill(0);
        for (const p of this.parts) if (p.data) this.addGlow(p, p.data, 1);
        this.glowAt.set(0, 0);
      }
    }
    if (!this.glowStale || this.count % 30) return;
    this.glowStale = false;
    // Light spreads on its way up.
    const n = GLOW_CELLS;
    const at = (i: number, j: number) =>
      this.glowSum[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))]!;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        let v = 0;
        for (let b = -3; b < 4; b++) {
          for (let a = -3; a < 4; a++) v += at(i + a, j + b) / (3 + a * a + b * b);
        }
        // A dense town has about 450 lamps on a square kilometer.
        this.glowData[j * n + i] = Math.min(255, (v / 5.6 / 450) * 200);
      }
    }
    this.glow.needsUpdate = true;
  }

  /** Light of the towns around the camera, 0 in the wild to about 1 in the middle of a large one. */
  get town(): number {
    const cell = GLOW_SPAN / GLOW_CELLS;
    const i = Math.round(this.glowAt.x / cell + GLOW_CELLS / 2);
    const j = Math.round(this.glowAt.y / cell + GLOW_CELLS / 2);
    let sum = 0;
    for (const [a, b] of [
      [0, 0],
      [6, 0],
      [-6, 0],
      [0, 6],
      [0, -6],
    ] as const) {
      sum += this.glowData[(j + b) * GLOW_CELLS + i + a] ?? 0;
    }
    return (sum / 5 / 255) * this.lit.value;
  }

  private buildField(
    p: FieldPart,
    { places, looks }: { places: Float32Array<ArrayBuffer>; looks: Uint8Array<ArrayBuffer> },
  ): void {
    const g = new THREE.BufferGeometry();
    const n = places.length / 3;
    g.setAttribute('position', new THREE.BufferAttribute(places, 3));
    g.setAttribute('aLamp', g.getAttribute('position'));
    const all = new THREE.InterleavedBuffer(looks, 8);
    g.setAttribute('aLook', new THREE.InterleavedBufferAttribute(all, 4, 0));
    g.setAttribute('aNumber', new THREE.InterleavedBufferAttribute(all, 1, 4));
    p.points = new THREE.Points(g, this.fieldMaterial);
    this.add(this.group, p.points, 33);
    const each = new THREE.InstancedInterleavedBuffer(looks, 8);
    const wet = this.instanced([
      ['aLamp', new THREE.InstancedBufferAttribute(places, 3)],
      [
        'aLook',
        new THREE.InterleavedBufferAttribute(each, 4, 0) as unknown as THREE.BufferAttribute,
      ],
      [
        'aNumber',
        new THREE.InterleavedBufferAttribute(each, 1, 4) as unknown as THREE.BufferAttribute,
      ],
    ]);
    wet.setAttribute('position', this.stripe);
    wet.instanceCount = n;
    p.wet = new THREE.Mesh(wet, this.wetMaterial);
    p.wet.frustumCulled = false;
    this.add(this.group, p.wet, 22);
    p.masts = mastPools({ places, looks });
    if (p.masts.length) p.pool = this.pools(p.masts);
  }

  /** Pools of light, as in `Lights`. */
  private pools(list: number[]): THREE.Mesh {
    const all = new THREE.InstancedInterleavedBuffer(Float32Array.from(list), POOL);
    const part = (size: number, from: number) =>
      new THREE.InterleavedBufferAttribute(all, size, from) as unknown as THREE.BufferAttribute;
    const g = this.instanced([
      ['aLamp', part(3, 0)],
      ['aPool', part(4, 3)],
      ['aKind', part(2, 7)],
    ]);
    g.instanceCount = list.length / POOL;
    const m = new THREE.Mesh(g, this.mastMaterial);
    m.frustumCulled = false;
    this.mapScene.add(m);
    return m;
  }

  /** Lights of an airport besides its masts, or none when it is let go. They may come at any time. */
  furnish(ident: string, lights: Lights | null): void {
    const p = this.fields.find((q) => q.ident === ident);
    if (!p) return;
    this.strip(p);
    if (lights) {
      const flat: THREE.Mesh[] = [];
      if (lights.pools.length) flat.push(this.pools(lights.pools));
      /** Lists of numbers that belong together, taken apart. */
      const shape = (list: number[], each: number, name: string) => {
        const all = new THREE.InterleavedBuffer(Float32Array.from(list), each);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.InterleavedBufferAttribute(all, 3, 0));
        g.setAttribute(name, new THREE.InterleavedBufferAttribute(all, each - 3, 3));
        return g;
      };
      if (lights.shades.length) {
        const m = new THREE.Mesh(shape(lights.shades, SHADE, 'aDark'), this.shadeMaterial);
        m.frustumCulled = false;
        this.mapScene.add(m);
        flat.push(m);
      }
      let points: THREE.Points | null = null;
      if (lights.spots.length) {
        points = new THREE.Points(shape(lights.spots, SPOT, 'aGlow'), this.floodMaterial);
        points.geometry.computeBoundingSphere();
        this.add(this.group, points, 33);
      }
      p.more = { flat, points, pools: lights.pools };
    }
    this.stale[0] = this.stale[1] = true;
  }
  private strip(p: FieldPart): void {
    for (const m of p.more?.flat ?? []) {
      this.mapScene.remove(m);
      m.geometry.dispose();
    }
    if (p.more?.points) {
      this.group.remove(p.more.points);
      p.more.points.geometry.dispose();
    }
    p.more = null;
  }

  /**
   * Draws the light on the ground from above into the spare layer, a piece in each picture, or single pictures would
   * take too long; the new map takes over when it is complete.
   */
  private drawMaps(renderer: THREE.WebGLRenderer, at: Vec3, everything: boolean): void {
    if (
      Math.abs(this.lit.value - this.drawn) > 0.06 ||
      (this.lit.value === 1 && this.drawn !== 1)
    ) {
      this.stale.fill(true);
      this.drawn = this.lit.value;
    }
    do {
      this.job ??= this.begin(at, everything);
      if (this.job) this.work(renderer, this.job, everything);
    } while (everything && this.stale.includes(true) && !this.stats.waiting);
  }

  /** Which map is due, and the pieces that it is drawn in. */
  private begin(at: Vec3, everything: boolean): MapJob | null {
    this.middle.forEach((m, k) => {
      if (Math.hypot(at.x - m.x, at.z - m.y) > MOVES[k]!) this.stale[k] = true;
    });
    // While towns still arrive, both take turns.
    const other = (1 - this.lastMap) as 0 | 1;
    for (const k of [other, this.lastMap]) {
      if (!this.stale[k]) continue;
      if (this.stats.waiting > 4 && !everything && this.count % 15) continue;
      this.stale[k] = false;
      this.lastMap = k;
      const texel = SIZES[k] / LAMP_PIXELS;
      const middle = new THREE.Vector2(
        Math.round(at.x / texel) * texel,
        Math.round(at.z / texel) * texel,
      );
      const pools = [...this.parts, ...this.fields].filter((p) => {
        if (!p.pool && (isTown(p) || !p.more?.flat.length)) return false;
        const reach = SIZES[k] / 2 + (isTown(p) ? p.side * 0.5 : 2500) + 60;
        const [dx, dz] = [Math.abs(p.place.x - middle.x), Math.abs(p.place.z - middle.y)];
        return dx < reach && dz < reach;
      });
      // The fine map is cut into stripes, for its pools are large; the wide one into groups of squares.
      if (k === 0)
        return {
          k,
          middle,
          steps: [0, 1, 2, 3, 4, 5].map((stripe) => ({ pools, stripe })),
          next: 0,
        };
      const steps: MapJob['steps'] = [];
      let room = 0;
      for (const p of pools) {
        const n = (p.pool?.geometry as THREE.InstancedBufferGeometry)?.instanceCount ?? 0;
        if (room < n || !steps.length) {
          steps.push({ pools: [], stripe: -1 });
          room = 24_000;
        }
        steps.at(-1)!.pools.push(p);
        room -= n;
      }
      return { k, middle, steps: steps.length ? steps : [{ pools: [], stripe: -1 }], next: 0 };
    }
    return null;
  }

  private work(renderer: THREE.WebGLRenderer, job: MapJob, everything: boolean): void {
    const { k, middle, steps } = job;
    const { target } = this;
    const before = renderer.getRenderTarget();
    this.view.value.set(middle.x, middle.y, SIZES[k] / 2);
    do {
      const step = steps[job.next]!;
      for (const o of this.mapScene.children) o.visible = false;
      for (const p of step.pools) {
        // It may have been let go since the job began.
        for (const m of [p.pool, ...(isTown(p) ? [] : (p.more?.flat ?? []))]) {
          if (!m) continue;
          m.position.copy(p.place);
          m.quaternion.copy(p.turn);
          m.visible = true;
        }
      }
      target.scissorTest = false;
      if (step.stripe >= 0 && job.next) {
        const high = Math.ceil(LAMP_PIXELS / steps.length);
        target.scissor.set(0, high * step.stripe, LAMP_PIXELS, high);
        target.scissorTest = true;
      }
      renderer.setRenderTarget(target, this.spare);
      if (!job.next) {
        const color = renderer.getClearColor(new THREE.Color());
        const alpha = renderer.getClearAlpha();
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, false, false);
        renderer.setClearColor(color, alpha);
        if (step.stripe >= 0) {
          target.scissor.set(0, 0, LAMP_PIXELS, Math.ceil(LAMP_PIXELS / steps.length));
          target.scissorTest = true;
          renderer.setRenderTarget(target, this.spare);
        }
      }
      renderer.render(this.mapScene, this.camera);
      job.next++;
    } while (everything && job.next < steps.length);
    target.scissorTest = false;
    renderer.setRenderTarget(before);
    if (job.next < steps.length) return;
    this.middle[k].copy(middle);
    [this.layers[k], this.spare] = [this.spare, this.layers[k]!];
    this.job = null;
  }
  private job: MapJob | null = null;
  /** Layers of the fine and of the wide map, and the one that is free. */
  private readonly layers = [LAMP_LAYER, LAMP_LAYER + 1];
  private spare = LAMP_LAYER + 2;
  private lastMap: 0 | 1 = 1;

  /** Chooses the lamps whose posts can be seen. */
  private setPosts(at: Vec3): void {
    const o = this.posts;
    if (
      !(Math.hypot(at.x - this.postsAt.x, at.y - this.postsAt.y, at.z - this.postsAt.z) < POST_MOVE)
    ) {
      this.postsAt.set(at.x, at.y, at.z);
      const place = o.geometry.getAttribute('aLamp') as THREE.InstancedBufferAttribute;
      const look = o.geometry.getAttribute('aLook') as THREE.InstancedBufferAttribute;
      let n = 0;
      const [v, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
      for (const p of this.parts) {
        if (!p.data || away(p, at) > POSTS) continue;
        const { lamps, looks } = p.data;
        const local = v
          .set(at.x, at.y, at.z)
          .sub(p.place)
          .applyQuaternion(turn.copy(p.turn).invert())
          .clone();
        for (let k = 0; k < looks.length / 4 && n < MOST_POSTS; k++) {
          const [x, z] = [lamps[3 * k]! - local.x, lamps[3 * k + 2]! - local.z];
          if (Math.abs(x) > POSTS || Math.abs(z) > POSTS || looks[4 * k + 1] === RED) continue;
          const y = lamps[3 * k + 1]!;
          if (Math.hypot(x, z, y - local.y) > POSTS) continue;
          // From the place where they were chosen, in the axes of the frame.
          v.set(x, y - local.y, z).applyQuaternion(p.turn);
          place.setXYZ(n, v.x, v.y, v.z);
          const a = looks[4 * k]!;
          look.setXYZW(n++, a, looks[4 * k + 1]!, looks[4 * k + 2]!, looks[4 * k + 3]!);
        }
      }
      place.needsUpdate = look.needsUpdate = true;
      o.geometry.instanceCount = n;
      o.visible = n > 0;
    }
    o.position.copy(this.postsAt).sub(v3(at));
  }

  private drop(p: Part | FieldPart): void {
    if (isTown(p)) {
      if (p.data) this.addGlow(p, p.data, -1);
      this.group.remove(p.group);
      for (const o of p.group.children) (o as THREE.Mesh).geometry.dispose();
      p.group.clear();
      Object.assign(p, { data: null, streaks: null, traffic: [] });
    } else if (p.points) {
      this.group.remove(p.points, p.wet!);
      p.points.geometry.dispose();
      p.wet!.geometry.dispose();
      p.wet = null;
    }
    if (p.pool) {
      this.mapScene.remove(p.pool);
      p.pool.geometry.dispose();
    }
    Object.assign(p, { points: null, pool: null, state: 'idle' });
  }

  /** Forgets places that belong to the frame before. */
  cut(): void {
    this.postsAt.set(NaN, 0, 0);
  }

  dispose(): void {
    for (const p of [...this.parts, ...this.fields]) if (p.state === 'here') this.drop(p);
    for (const p of this.fields) this.strip(p);
    this.posts.geometry.dispose();
    for (const m of this.later) m.dispose();
    this.glow.dispose();
  }
}

const v3 = (v: Vec3): THREE.Vector3 => new THREE.Vector3(v.x, v.y, v.z);

/** A post with its arm and its head; heights of the post are shares, all else is in meters. */
function postShape(): THREE.InstancedBufferGeometry {
  const place: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  const box = (
    a: [number, number, number, number],
    b: [number, number, number, number],
    from: [number, number, number],
    to: [number, number, number],
  ) => {
    // Two rings of four corners: x, y, z and half the width.
    const n = place.length / 3;
    for (const [[x, y, z, r], p] of [
      [a, from],
      [b, to],
    ] as const) {
      for (const [u, w] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        const across = p[0] > 0.5;
        place.push(across ? x : x + u * r, across ? y + u * r : y, z + w * r);
        part.push(...p);
      }
    }
    for (let k = 0; k < 4; k++) {
      const m = (k + 1) % 4;
      index.push(n + k, n + m, n + 4 + m, n + k, n + 4 + m, n + 4 + k);
    }
    index.push(n + 4, n + 5, n + 6, n + 4, n + 6, n + 7);
  };
  box([0, -0.03, 0, 0.1], [0, 1, 0, 0.055], [0, 0, 0], [0, 0, 0]);
  box([0, 0, 0, 0.04], [0, 0.12, 0, 0.035], [1, 0, 0], [1, 1, 0]);
  // The head: a flat box that shines downward.
  const n = place.length / 3;
  for (const [y, s] of [
    [0.06, 1],
    [0.2, 0],
  ] as const) {
    for (const [x, z] of [
      [-0.35, -0.16],
      [0.4, -0.16],
      [0.4, 0.16],
      [-0.35, 0.16],
    ] as const) {
      place.push(x, y, z);
      part.push(1, 1, s);
    }
  }
  index.push(n, n + 1, n + 2, n, n + 2, n + 3, n + 4, n + 6, n + 5, n + 4, n + 7, n + 6);
  for (let k = 0; k < 4; k++) {
    const m = (k + 1) % 4;
    index.push(n + k, n + m, n + 4 + m, n + k, n + 4 + m, n + 4 + k);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(place, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 3));
  g.setIndex(index);
  const own = (size: number) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(MOST_POSTS * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  };
  g.setAttribute('aLamp', own(3));
  g.setAttribute('aLook', own(4));
  g.instanceCount = 0;
  return g;
}
