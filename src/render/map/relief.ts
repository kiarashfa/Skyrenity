import * as THREE from 'three';
import { drawsSlowly } from '../../platform/graphics.ts';
import { forgetPixels } from '../forget.ts';
import { Bows, Breeze, FlownWay, Volumes } from './route.ts';
import {
  CLOUD_FRAGMENT,
  DOME_FRAGMENT,
  FOG_FRAGMENT,
  LAND_FRAGMENT,
  LAND_VERTEX,
  PLAIN_VERTEX,
  RIM_FRAGMENT,
  RIM_VERTEX,
  SEA_FRAGMENT,
  SIZE,
} from './shaders.ts';

const DEG = Math.PI / 180;
const EARTH = 6_378_137;
/** Meters that one step of the heights stands for, see scripts/pipeline/relief.py. */
const STEP = 0.25;
/** The heights are kept as shares of this, m. */
const RISE = 1320;
/** Share of the region that a sharper square covers. */
const SHARE = 0.09;
/** Cells of the land along one side. */
const CELLS = 800;
/** The same when the processor draws. */
const FEW = 220;
/** Height of the clouds in the scene when hills are drawn at their true height. */
const CLOUDS = 0.139;
const FOG_LEVELS = [0.018, 0.03, 0.042, 0.054, 0.064];

export interface Edges {
  west: number;
  east: number;
  south: number;
  north: number;
}

/** A point on the map: shares from the northwest corner, and height in m. */
export interface MapPoint {
  u: number;
  v: number;
  h?: number;
}

/** Where the camera is: what it looks at, distance in m, directions in degrees, shift in pixels. */
export interface MapPose {
  u: number;
  v: number;
  h: number;
  dist: number;
  turn: number;
  tilt: number;
  fov: number;
  sx: number;
  sy: number;
}

/** A volume of air: outline as longitudes and latitudes in turn, floor and ceiling in m. */
export interface MapVolume {
  color: string;
  ring: readonly number[];
  low: number;
  high: number;
  met: boolean;
}

/** A place on the way of a flight, its height in m, and whether it is too close to the ground. */
export interface WayPoint extends MapPoint {
  h: number;
  low: boolean;
}

export interface MapLight {
  /** Direction to the sun: azimuth and height in degrees. */
  azimuth: number;
  height: number;
  /** Share of the sky that clouds cover, and fog on the ocean, 0 to 1. */
  cover: number;
  fog: number;
}

interface Tone {
  height: number;
  sun: string;
  sky: string;
  air: string;
  night: number;
}
/** Colors of the light by the height of the sun. */
const DAY: Tone[] = [
  { height: 5, sun: '#ff9a5e', sky: '#5b6c93', air: '#f0b48c', night: 0.14 },
  { height: 13, sun: '#ffbd86', sky: '#7488b0', air: '#edc6a4', night: 0 },
  { height: 26, sun: '#ffd2a0', sky: '#7f97b8', air: '#cfdbe4', night: 0 },
  { height: 64, sun: '#fff4e2', sky: '#93abc6', air: '#c4d6e6', night: 0 },
];
const NIGHT: Tone = { height: 34, sun: '#7f9ad0', sky: '#141c33', air: '#131c30', night: 1 };
/** Seen from high above, the air is blue and not white. */
const HIGH_AIR = '#4f7fbd';

/** Outline of a small aircraft from above, nose first. */
const CRAFT: [number, number][] = [
  ...([
    [0, 13],
    [2, 8.5],
    [2, 5],
    [14, 2.5],
    [14, -0.5],
    [2, -1],
    [1.5, -8],
    [5.5, -9.8],
    [5.5, -12],
    [0, -11],
  ] as [number, number][]),
  ...([
    [-5.5, -12],
    [-5.5, -9.8],
    [-1.5, -8],
    [-2, -1],
    [-14, -0.5],
    [-14, 2.5],
    [-2, 5],
    [-2, 8.5],
  ] as [number, number][]),
];

const pause = () => new Promise<void>((ok) => setTimeout(ok, 0));

/** The region as a small model of itself, on which flights are planned. */
export class Relief {
  readonly pose: MapPose = {
    ...{ u: 0.44, v: 0.56, h: 0, dist: 97_000 },
    ...{ turn: 14, tilt: 40, fov: 32, sx: 0, sy: 0 },
  };
  /** How much higher the hills are than in truth. */
  tall = 3.3;
  /** The own aircraft on the map: `show` is its opacity. */
  readonly craft = { show: 0, u: 0.3, v: 0.47, h: 0, turn: 0 };
  ready = false;
  /** Share of the files that are here. */
  share = 0;

  private readonly renderer: THREE.WebGLRenderer;
  /** The processor draws: only what has changed is worth a new picture. */
  readonly slow = drawsSlowly();
  /** Grows with everything that is not said by `pose` and `craft`. */
  version = 0;
  private readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1.6, 0.001, 60);
  private readonly uniforms = {
    ...{ uLand: { value: null as THREE.Texture | null }, uHigh: { value: null as unknown } },
    uHollow: { value: null as THREE.Texture | null },
    uNear0: { value: null as THREE.Texture | null },
    uNear1: { value: null as THREE.Texture | null },
    uAt0: { value: new THREE.Vector4(0, 0, 1, 0) },
    uAt1: { value: new THREE.Vector4(0, 0, 1, 0) },
    uSun: { value: new THREE.Vector3(0.6, 0.5, 0.6).normalize() },
    uSunColor: { value: new THREE.Color() },
    uSky: { value: new THREE.Color() },
    uAirColor: { value: new THREE.Color() },
    uFrom: { value: new THREE.Vector2() },
    uTrue: { value: 0 },
    ...{ uNight: { value: 0 }, uCover: { value: 0 }, uFog: { value: 0 } },
    ...{ uTime: { value: 0 }, uFade: { value: 1 }, uTall: { value: 3.3 } },
    ...{ uAir: { value: 0 }, uDim: { value: 0 }, uReveal: { value: 99 } },
  };
  private readonly goal = {
    sun: new THREE.Vector3(0.6, 0.5, 0.6).normalize(),
    color: new THREE.Color(),
    sky: new THREE.Color(),
    air: new THREE.Color(),
    ...{ night: 0, cover: 0, fog: 0 },
  };
  private heights = new Float32Array(1);
  private side = 1;
  private readonly close: [string, string] = ['', ''];
  private clouds!: THREE.Mesh;
  private rim!: THREE.Mesh;
  private fogs: THREE.Mesh[] = [];
  private craftMesh!: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private shade!: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private bow: { group: THREE.Group; way: THREE.CubicBezierCurve3; flyer: THREE.Mesh } | null =
    null;
  private readonly size = { width: 1440, height: 900 };
  private disposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly edges: Edges,
    /** Address of the folder with the pictures. */
    private readonly folder: string,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.slow, alpha: true });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.uniforms.uTrue.value = RISE * this.unit(0.55);
  }

  /** Place on the map of a point given in degrees. */
  at(lat: number, lon: number): { u: number; v: number } {
    const { west, east, south, north } = this.edges;
    return {
      u: (lon * DEG - west) / (east - west),
      v: (north - Math.asinh(Math.tan(lat * DEG))) / (north - south),
    };
  }

  /** The place in degrees of a point on the map. */
  degrees({ u, v }: { u: number; v: number }): { lat: number; lon: number } {
    const { west, east, south, north } = this.edges;
    return {
      lat: Math.atan(Math.sinh(north - v * (north - south))) / DEG,
      lon: (west + u * (east - west)) / DEG,
    };
  }

  /** Length of a meter in the scene; the map stretches toward the pole. */
  unit(v: number): number {
    const { west, east, south, north } = this.edges;
    const lat = Math.atan(Math.sinh(north - v * (north - south)));
    return SIZE / ((east - west) * EARTH * Math.cos(lat));
  }

  private async picture(name: string, plain = false): Promise<ImageBitmap> {
    const reply = await fetch(this.folder + name);
    if (!reply.ok) throw new Error(`${name} did not arrive`);
    const how: ImageBitmapOptions = plain
      ? { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }
      : { imageOrientation: 'flipY' };
    return createImageBitmap(await reply.blob(), how);
  }

  private texture(p: ImageBitmap): THREE.Texture {
    const t = new THREE.Texture(p);
    t.flipY = false;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return forgetPixels(t);
  }

  async load(): Promise<void> {
    const got = <T>(v: T): T => {
      this.share += 1 / 4;
      return v;
    };
    const [land, high, hollow] = await Promise.all([
      this.picture('land.avif').then(got),
      this.picture('heights.webp', true).then(got),
      this.picture('hollow.avif').then(got),
    ]);
    if (this.disposed) return;
    const { uniforms } = this;
    uniforms.uLand.value = this.texture(land);
    uniforms.uHollow.value = this.texture(hollow);
    uniforms.uNear0.value = uniforms.uNear1.value = uniforms.uHollow.value;
    uniforms.uHigh.value = await this.readHeights(high);
    await pause();
    if (this.disposed) return;
    this.build();
    await this.renderer.compileAsync(this.scene, this.camera);
    if (this.disposed) return;
    this.ready = true;
    this.version++;
    got(null);
  }

  private async readHeights(p: ImageBitmap): Promise<THREE.DataTexture> {
    const n = (this.side = p.width);
    const pen = new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true })!;
    pen.drawImage(p, 0, 0);
    p.close();
    this.heights = new Float32Array(n * n);
    const half = new Uint16Array(n * n * 2);
    const { toHalfFloat } = THREE.DataUtils;
    // In strips, so that the page goes on moving meanwhile.
    for (let top = 0; top < n; top += 96) {
      const rows = Math.min(96, n - top);
      const raw = pen.getImageData(0, top, n, rows).data;
      for (let k = 0; k < rows * n; k++) {
        const h = ((raw[k * 4]! * 256 + raw[k * 4 + 1]!) * STEP) / RISE;
        this.heights[top * n + k] = h;
        const row = top + Math.floor(k / n);
        const to = ((n - 1 - row) * n + (k % n)) * 2;
        half[to] = toHalfFloat(h);
        half[to + 1] = toHalfFloat(raw[k * 4 + 2]! / 255);
      }
      await pause();
    }
    const t = new THREE.DataTexture(half, n, n, THREE.RGFormat, THREE.HalfFloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    forgetPixels(t);
    return t;
  }

  private build(): void {
    const uniforms = this.uniforms as unknown as Record<string, THREE.IUniform>;
    const material = (
      vertexShader: string,
      fragmentShader: string,
      more: THREE.ShaderMaterialParameters = {},
    ) => new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, ...more });
    const soft = { transparent: true, depthWrite: false };
    const add = <T extends THREE.Mesh>(m: T, order: number): T => {
      m.renderOrder = order;
      m.frustumCulled = false;
      this.scene.add(m);
      return m;
    };
    const plane = (side: number, cells = 1) =>
      new THREE.PlaneGeometry(side, side, cells, cells).rotateX(-Math.PI / 2);
    const behind = { ...soft, depthTest: false };
    add(
      new THREE.Mesh(
        new THREE.SphereGeometry(40, 32, 24),
        material(PLAIN_VERTEX, DOME_FRAGMENT, { ...behind, side: THREE.BackSide }),
      ),
      -3,
    );
    add(new THREE.Mesh(plane(90), material(PLAIN_VERTEX, SEA_FRAGMENT, behind)), -2);
    // In one row with the sky and the sea behind it, so that these never cover the land.
    const land = plane(SIZE, this.slow ? FEW : CELLS);
    land.deleteAttribute('normal');
    land.boundingSphere = new THREE.Sphere(new THREE.Vector3(), SIZE);
    // Half a million points need no second copy in the page.
    for (const a of [land.index!, ...Object.values(land.attributes)] as THREE.BufferAttribute[]) {
      a.onUpload(() => void (a.array = new Float32Array(0)));
    }
    add(new THREE.Mesh(land, material(LAND_VERTEX, LAND_FRAGMENT, { transparent: true })), 0);
    this.rim = add(
      new THREE.Mesh(
        rimShape(),
        material(RIM_VERTEX, RIM_FRAGMENT, { side: THREE.DoubleSide, transparent: true }),
      ),
      0,
    );
    this.clouds = add(new THREE.Mesh(plane(30), material(PLAIN_VERTEX, CLOUD_FRAGMENT, soft)), 5);
    this.fogs = FOG_LEVELS.map((_, k) =>
      add(new THREE.Mesh(plane(SIZE), material(PLAIN_VERTEX, FOG_FRAGMENT, soft)), 2 + k * 0.1),
    );
    const flat = craftShape().rotateX(-Math.PI / 2);
    const paint = (color: string) =>
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, ...soft });
    this.shade = add(new THREE.Mesh(flat, paint('#000')), 8);
    this.craftMesh = add(new THREE.Mesh(flat, paint('#fff')), 10);
    this.scene.add(this.breeze.mesh);
  }

  /** Height of the ground, m. */
  ground(u: number, v: number): number {
    const n = this.side;
    if (n < 2) return 0;
    const clamp = (x: number) => Math.max(0, Math.min(n - 1.001, x * n - 0.5));
    const [x, y] = [clamp(u), clamp(v)];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [f, g] = [x - i, y - j];
    const h = this.heights;
    const k = j * n + i;
    const top = h[k]! * (1 - f) + h[k + 1]! * f;
    return (top * (1 - g) + (h[k + n]! * (1 - f) + h[k + n + 1]! * f) * g) * RISE;
  }

  private point({ u, v, h }: MapPoint): THREE.Vector3 {
    const high = (h ?? this.ground(u, v)) * this.unit(v) * this.tall;
    return new THREE.Vector3((u - 0.5) * SIZE, high, (v - 0.5) * SIZE);
  }

  /** The light turns into another one over the next second, or `atOnce`. */
  light(l: MapLight, atOnce = false): void {
    this.version++;
    const { goal } = this;
    const dark = l.height < -4;
    const height = dark ? NIGHT.height : Math.max(DAY[0]!.height, l.height);
    const azimuth = (dark ? 210 : l.azimuth) * DEG;
    const level = Math.cos(height * DEG);
    goal.sun.set(Math.sin(azimuth) * level, Math.sin(height * DEG), -Math.cos(azimuth) * level);
    const next = DAY.findIndex((t) => t.height >= height);
    const b = dark ? NIGHT : (DAY[next] ?? DAY.at(-1)!);
    const a = dark ? NIGHT : (DAY[next - 1] ?? b);
    const k = a === b ? 0 : (height - a.height) / (b.height - a.height);
    const other = new THREE.Color();
    goal.color.set(a.sun).lerp(other.set(b.sun), k);
    if (dark) goal.color.multiplyScalar(0.16);
    goal.sky.set(a.sky).lerp(other.set(b.sky), k);
    goal.air.set(a.air).lerp(other.set(b.air), k);
    goal.night = a.night + (b.night - a.night) * k;
    goal.cover = l.cover;
    goal.fog = l.fog;
    this.usual.copy(goal.air);
    if (atOnce) this.ease(1);
  }
  private readonly usual = new THREE.Color();

  /** Air as it looks on the way between the map and the ground. */
  set between(on: boolean) {
    if (!on) this.goal.air.copy(this.usual);
    else if (this.goal.night < 0.9) this.goal.air.set(HIGH_AIR);
  }

  private ease(k: number): void {
    const { goal, uniforms: u } = this;
    u.uSun.value.lerp(goal.sun, k).normalize();
    u.uSunColor.value.lerp(goal.color, k);
    u.uSky.value.lerp(goal.sky, k);
    u.uAirColor.value.lerp(goal.air, k);
    u.uNight.value += (goal.night - u.uNight.value) * k;
    u.uCover.value += (goal.cover - u.uCover.value) * k;
    u.uFog.value += (goal.fog - u.uFog.value) * k;
  }

  private readonly soon = new Map<string, Promise<ImageBitmap>>();
  /** Asks for the picture of a place while the map itself is still on its way. */
  early(name: string): void {
    const p = this.picture(`${name}.avif`);
    p.catch(() => {});
    this.soon.set(name, p);
  }

  /** Brings a sharper picture of a place; two places at a time have one. */
  async near(slot: 0 | 1, name: string, at: MapPoint): Promise<void> {
    if (this.close[slot] === name || !this.ready) return;
    this.close[slot] = name;
    const p = await (this.soon.get(name) ?? this.picture(`${name}.avif`)).catch(() => null);
    this.soon.delete(name);
    if (!p || this.disposed || this.close[slot] !== name) return p?.close();
    const map = this.uniforms[`uNear${slot}`];
    const old = map.value;
    map.value = this.texture(p);
    if (old !== this.uniforms.uHollow.value) old?.dispose();
    this.uniforms[`uAt${slot}`].value.set(at.u, at.v, SHARE, 1);
    this.version++;
  }

  /** Air between the eye and the ground, 0 to 1. */
  get air(): number {
    return this.uniforms.uAir.value;
  }
  set air(v: number) {
    this.uniforms.uAir.value = v;
  }
  get dim(): number {
    return this.uniforms.uDim.value;
  }
  set dim(v: number) {
    this.uniforms.uDim.value = v;
  }
  /** The land is drawn in full up to this way from `from`; beyond it is a plain chart. */
  reveal(way: number, from?: MapPoint): void {
    this.version++;
    this.uniforms.uReveal.value = way;
    if (from) this.uniforms.uFrom.value.set((from.u - 0.5) * SIZE, (from.v - 0.5) * SIZE);
  }

  /** A bow through the air from one place to another, with an aircraft on it. */
  route(from: MapPoint | null, to: MapPoint | null): void {
    this.version++;
    if (this.bow) {
      this.scene.remove(this.bow.group);
      this.bow.group.traverse((m) => {
        if (!(m instanceof THREE.Mesh)) return;
        (m.geometry as THREE.BufferGeometry).dispose();
        (m.material as THREE.Material).dispose();
      });
      this.bow = null;
    }
    if (!from || !to || !this.ready) return;
    const [a, b] = [this.point(from), this.point(to)];
    const way = a.distanceTo(b);
    const up = new THREE.Vector3(0, way * 0.3 + 0.05, 0);
    const lift = (k: number) => a.clone().lerp(b, k).add(up);
    const curve = new THREE.CubicBezierCurve3(a, lift(0.22), lift(0.78), b);
    const part = (g: THREE.BufferGeometry, color: string, depthTest: boolean, order: number) => {
      const m = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({
          ...{ color, transparent: true, opacity: 0, depthWrite: false, depthTest },
          side: THREE.DoubleSide,
        }),
      );
      m.renderOrder = order;
      m.frustumCulled = false;
      return m;
    };
    const meters = way / this.unit(from.v);
    const thick = Math.max(26_000, meters * 2.35) * this.unit(from.v) * 0.0009;
    const group = new THREE.Group();
    const flyer = part(craftShape().rotateX(Math.PI / 2), '#ffffff', false, 10);
    group.add(part(new THREE.TubeGeometry(curve, 120, thick, 8), '#ffcf87', true, 8), flyer);
    this.scene.add(group);
    this.bow = { group, way: curve, flyer };
  }

  private volumes: Volumes | null = null;
  /** Airspace over the map, or none. */
  airspace(list: readonly MapVolume[] | null): void {
    this.version++;
    const before = this.volumes;
    if (before) this.scene.remove(before.group);
    before?.dispose();
    this.volumes = null;
    if (!list?.length || !this.ready) return;
    const scaled = list.map((v) => {
      const ring: number[] = [];
      for (let k = 0; k < v.ring.length; k += 2) {
        const { u, v: down } = this.at(v.ring[k + 1]!, v.ring[k]!);
        ring.push(u, down);
      }
      const m = this.unit(ring[1]!);
      return { ...v, ring, low: v.low * m, high: v.high * m };
    });
    this.volumes = new Volumes(scaled, SIZE);
    // A change of the plan is no reason to fade in again.
    if (before) this.volumes.update(this.tall, 1);
    this.scene.add(this.volumes.group);
  }

  private planned: { points: readonly WayPoint[]; tall: number; way: FlownWay } | null = null;
  /** The way of a planned flight at its true height, or none. */
  plan(points: readonly WayPoint[] | null): void {
    this.version++;
    if (this.planned) {
      this.scene.remove(this.planned.way.group);
      this.planned.way.dispose();
      this.planned = null;
    }
    if (!points || points.length < 2 || !this.ready) return;
    const thick = Math.min(320, Math.max(60, this.pose.dist * 0.0022)) * this.unit(points[0]!.v);
    const way = new FlownWay(
      points.map((p) => this.point(p)),
      points.map(({ u, v }) => this.point({ u, v })),
      points.map((p) => p.low),
      thick,
    );
    this.planned = { points, tall: this.tall, way };
    this.scene.add(way.group);
  }

  private arcs: Bows | null = null;
  /** Many flights as bows; those that are lit stand out. */
  bows(
    ways: readonly { from: MapPoint; to: MapPoint; lit: boolean }[],
    /** How far the camera will be, m: they look as thick from close by as from far away. */
    dist = 100_000,
  ): void {
    this.version++;
    if (this.arcs) this.scene.remove(this.arcs.group);
    this.arcs?.dispose();
    this.arcs = null;
    if (!ways.length || !this.ready) return;
    const ends = ways.map((w) => ({ a: this.point(w.from), b: this.point(w.to), lit: w.lit }));
    this.arcs = new Bows(ends, dist * 0.0026 * this.unit(0.5));
    this.scene.add(this.arcs.group);
  }

  private readonly breeze = new Breeze(SIZE);
  private breezeAt = 0;
  /** Wind in m/s to the east and south at a height in m, or none. */
  wind(way: { x: number; z: number } | null, height = 0): void {
    // A streak that stands still tells nothing.
    this.breeze.blow(this.slow ? null : way, this.unit(0.5));
    if (way) this.breezeAt = height;
  }

  /** A flown way as a line with a curtain down to the ground, and the way it should have been. */
  trail(
    flown: readonly MapPoint[],
    ideal: readonly MapPoint[],
    /** Corners of the runway, one after the other. */
    runway: readonly [MapPoint, MapPoint, MapPoint, MapPoint],
  ): void {
    this.version++;
    this.clearTrail();
    if (flown.length < 4 || !this.ready) return;
    const group = new THREE.Group();
    const part = (g: THREE.BufferGeometry, color: string, opacity: number) => {
      const paint = { color, opacity, transparent: true, depthWrite: false };
      const m = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({ ...paint, side: THREE.DoubleSide }),
      );
      m.renderOrder = 8;
      m.frustumCulled = false;
      group.add(m);
    };
    const line = (points: readonly MapPoint[], thick: number) => {
      const curve = new THREE.CatmullRomCurve3(points.map((p) => this.point(p)));
      return new THREE.TubeGeometry(curve, points.length * 2, thick * this.unit(points[0]!.v), 6);
    };
    const wall: number[] = [];
    flown.forEach((p, k) => {
      if (!k) return;
      const [a, b] = [this.point(flown[k - 1]!), this.point(p)];
      const [c, d] = [flown[k - 1]!, p].map(({ u, v }) => this.point({ u, v })) as [
        THREE.Vector3,
        THREE.Vector3,
      ];
      for (const q of [a, c, b, b, c, d]) wall.push(q.x, q.y, q.z);
    });
    const curtain = new THREE.BufferGeometry();
    curtain.setAttribute('position', new THREE.Float32BufferAttribute(wall, 3));
    const [a, b, c, d] = runway.map((p) => this.point(p)) as THREE.Vector3[];
    const field = new THREE.BufferGeometry().setFromPoints([a!, b!, c!, a!, c!, d!]);
    part(field, '#fff8ec', 0.5);
    part(curtain, '#ffcf87', 0.2);
    part(line(flown, 9), '#ffcf87', 1);
    if (ideal.length > 1) part(line(ideal, 4), '#ffffff', 0.9);
    this.scene.add(group);
    this.flown = group;
  }
  private flown: THREE.Group | null = null;

  private clearTrail(): void {
    if (!this.flown) return;
    this.scene.remove(this.flown);
    this.flown.traverse((m) => {
      if (!(m instanceof THREE.Mesh)) return;
      (m.geometry as THREE.BufferGeometry).dispose();
      (m.material as THREE.Material).dispose();
    });
    this.flown = null;
  }

  /** Middle of the bow on the screen, or null. */
  get top(): { x: number; y: number } | null {
    return this.bow && this.onScreen(this.bow.way.getPoint(0.5));
  }

  resize(width: number, height: number, density: number): void {
    this.size.width = Math.max(1, width);
    this.size.height = Math.max(1, height);
    this.renderer.setPixelRatio(this.slow ? Math.min(0.6, density) : density);
    this.version++;
    this.renderer.setSize(this.size.width, this.size.height, false);
  }

  private look(): void {
    const { pose: p, camera: c, size } = this;
    const m = this.unit(p.v);
    const target = this.point(p);
    const d = p.dist * m;
    const [a, b] = [p.turn * DEG, p.tilt * DEG];
    c.position.set(
      target.x - Math.sin(a) * Math.cos(b) * d,
      target.y + Math.sin(b) * d,
      target.z + Math.cos(a) * Math.cos(b) * d,
    );
    c.up.set(0, 1, 0);
    c.lookAt(target);
    c.fov = p.fov;
    c.aspect = size.width / size.height;
    c.near = Math.max(d * 0.02, 1e-6);
    if (p.sx || p.sy) c.setViewOffset(size.width, size.height, p.sx, p.sy, size.width, size.height);
    else c.clearViewOffset();
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  /** `time` in seconds moves water, clouds and the aircraft on the bow. */
  draw(time: number, dt: number): void {
    if (!this.ready) return;
    const { uniforms: u, camera, craft, tall } = this;
    this.ease(1 - Math.exp(-dt * 2.6));
    u.uTime.value = time;
    u.uTall.value = tall;
    this.clouds.position.y = CLOUDS * tall;
    this.fogs.forEach((f, k) => (f.position.y = (FOG_LEVELS[k]! * tall) / 3.3));
    this.look();
    // On its way through the clouds the camera must not cut them.
    const over = camera.position.y - this.clouds.position.y;
    u.uFade.value = over > 0 ? Math.min(1, over / 0.55) : 0.8;
    this.rim.visible = u.uAir.value < 0.5;

    this.volumes?.update(tall, dt);
    // Heights are drawn larger from far away; the way has to follow.
    if (this.planned && Math.abs(this.planned.tall - tall) > 0.02) this.plan(this.planned.points);
    const m = this.unit(this.pose.v);
    this.breeze.update(time, dt, this.breezeAt * m * tall, this.pose.dist * m);

    const shown = craft.show > 0.01;
    this.craftMesh.visible = this.shade.visible = shown;
    if (shown) {
      const ground = this.ground(craft.u, craft.v);
      this.craftMesh.position.copy(this.point({ ...craft, h: Math.max(ground + 12, craft.h) }));
      this.shade.position.copy(this.point({ u: craft.u, v: craft.v, h: ground }));
      this.shade.position.y += 0.0015;
      const big = camera.position.distanceTo(this.craftMesh.position) * 0.0013 * (camera.fov / 32);
      for (const m of [this.craftMesh, this.shade]) {
        m.scale.setScalar(big);
        m.rotation.y = -craft.turn * DEG;
      }
      this.craftMesh.material.opacity = craft.show;
      this.shade.material.opacity = 0.35 * craft.show;
    }
    if (this.bow) {
      const { group, way, flyer } = this.bow;
      group.traverse((m) => {
        if (!(m instanceof THREE.Mesh)) return;
        const paint = m.material as THREE.MeshBasicMaterial;
        paint.opacity += (1 - paint.opacity) * (1 - Math.exp(-dt * 6));
      });
      const t = (time * 0.09) % 1;
      way.getPoint(t, flyer.position);
      flyer.up.set(0, 1, 0);
      flyer.lookAt(way.getPoint(Math.min(1, t + 0.01)));
      flyer.scale.setScalar(camera.position.distanceTo(flyer.position) * 0.0016);
    }
    this.renderer.render(this.scene, camera);
  }

  private onScreen(p: THREE.Vector3): { x: number; y: number } {
    const q = p.project(this.camera);
    const { width, height } = this.size;
    // What lies behind the camera is nowhere on the screen.
    if (q.z > 1) return { x: -9999, y: -9999 };
    return { x: ((q.x + 1) / 2) * width, y: ((1 - q.y) / 2) * height };
  }

  /** Place on the screen, in pixels of the page. */
  project(p: MapPoint): { x: number; y: number } {
    return this.onScreen(this.point(p));
  }

  /** Point of the map under a place on the screen, at sea level. */
  under(x: number, y: number): { u: number; v: number } | null {
    const { camera, size } = this;
    const d = new THREE.Vector3((x / size.width) * 2 - 1, 1 - (y / size.height) * 2, 0.5)
      .unproject(camera)
      .sub(camera.position);
    const t = -camera.position.y / d.y;
    if (!(t > 0)) return null;
    return {
      u: (camera.position.x + d.x * t) / SIZE + 0.5,
      v: (camera.position.z + d.z * t) / SIZE + 0.5,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.ready = false;
    this.route(null, null);
    this.plan(null);
    this.airspace(null);
    this.bows([]);
    this.clearTrail();
    this.scene.traverse((m) => {
      if (!(m instanceof THREE.Mesh)) return;
      (m.geometry as THREE.BufferGeometry).dispose();
      (m.material as THREE.Material).dispose();
    });
    const { uLand, uHollow, uNear0, uNear1, uHigh } = this.uniforms;
    for (const t of [uLand, uHollow, uNear0, uNear1]) t.value?.dispose();
    (uHigh.value as THREE.Texture | null)?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

function craftShape(): THREE.ShapeGeometry {
  return new THREE.ShapeGeometry(new THREE.Shape(CRAFT.map(([x, y]) => new THREE.Vector2(x, y))));
}

/** Four walls around the region; the lower row of points lies below zero. */
function rimShape(): THREE.BufferGeometry {
  const [parts, low, half] = [400, -0.07, SIZE / 2];
  const out: number[] = [];
  const corners = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ] as const;
  corners.forEach(([x0, z0], k) => {
    const [x1, z1] = corners[(k + 1) % 4]!;
    const at = (t: number) => [(x0 + (x1 - x0) * t) * half, (z0 + (z1 - z0) * t) * half] as const;
    for (let i = 0; i < parts; i++) {
      const [[ax, az], [bx, bz]] = [at(i / parts), at((i + 1) / parts)];
      out.push(ax, 0, az, ax, low, az, bx, 0, bz);
      out.push(bx, 0, bz, ax, low, az, bx, low, bz);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return g;
}
