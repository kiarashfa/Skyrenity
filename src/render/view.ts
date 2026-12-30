import * as THREE from 'three';
import type { Quat } from '../sim/math/frames.ts';
import { type Geo, LocalFrame, type Vec3 } from '../sim/math/geo.ts';
import { GroundMap } from '../sim/math/ground-map.ts';
import { latToV } from '../sim/math/mercator.ts';
import type { Land } from '../world/land.ts';
import { City } from './city/city.ts';
import type { CityIndex } from '../world/city.ts';
import type { Listed } from '../world/lists.ts';
import type { RoadIndex } from '../world/roads.ts';
import { Grass } from './trees/grass.ts';
import { type TreeShapes, Trees } from './trees/trees.ts';
import type { TreeIndex } from '../world/trees.ts';
import { GLOW_SPAN, Lamps } from './lamps/lamps.ts';
import { type LampIndex, windowsLit } from '../world/lamps.ts';
import { Landmarks } from './city/landmarks.ts';
import { Roads } from './roads/roads.ts';
import type { GroundScans } from './terrain/ground.ts';
import type { Airport, AirportEntry } from '../world/airports.ts';
import type { Airline } from './aircraft/livery.ts';
import { groundsOf, type HangarField } from '../world/hangars.ts';
import { Airfields, type ParkedShapes } from './airports/airfields.ts';
import type { MovingCraft } from './airports/movers.ts';
import { type LandmarkIndex, type PackIndex, TileTree } from '../world/tiles.ts';
import { Exterior } from './aircraft/exterior.ts';
import { GhostCraft } from './aircraft/ghost.ts';
import { type Ring, Rings } from './rings.ts';
import type { ExteriorModel } from './aircraft/load.ts';
import type { SheetLines } from './aircraft/paint.ts';
import { Clouds } from './clouds/clouds.ts';
import { mistFor } from '../world/atmosphere.ts';
import { fogOfHour } from '../world/fog.ts';
import { type Overhead, windAt } from '../world/air-flow.ts';
import { shut, Soak, waveAt, type Weather } from '../world/weather.ts';
import { Storm, type Thunder } from '../world/storm.ts';
import { Fog } from './clouds/fog.ts';
import { Bolt } from './weather/bolt.ts';
import { Front } from './weather/front.ts';
import { Rain } from './weather/rain.ts';
import { type AirField, Threads } from './weather/threads.ts';
import { type WingAir, WingPicture } from './weather/wing.ts';
import { Splashes } from './weather/splashes.ts';
import { CELL, CloudVolume, WIDE } from './clouds/volume.ts';
import { Cockpit } from './cockpit/cockpit.ts';
import type { PanelFaces } from './cockpit/dials.ts';
import type { Found } from './cockpit/controls.ts';
import type { CockpitModel } from './cockpit/load.ts';
import { FinalPicture, type Lens, type Look } from './final.ts';
import type { Focus } from './lens-blur.ts';
import { DEPTH_SPLIT } from './glsl.ts';
import type { AntiAlias, QualitySettings } from './quality.ts';
import { Boats, type BoatShapes } from './life/boats.ts';
import type { HarborIndex } from '../world/harbors.ts';
import { Cars, type CarShapes } from './life/cars.ts';
import { SceneShadow } from './scene-shadow.ts';
import { createNoise, createShared, LAMP_KEYS, pick, updateDepth } from './shared.ts';
import { type Heavens, Sky } from './sky.ts';
import { Stars } from './stars.ts';
import { AircraftShadow } from './terrain/aircraft-shadow.ts';
import { Terrain, type TerrainView } from './terrain/terrain.ts';
import { GpuTimers } from './timers.ts';

export interface ViewOptions {
  order: 'cockpit' | 'world';
  aa: AntiAlias;
  packed: boolean;
  clouds: number | null;
  steps: number | null;
  pixels: number | null;
  wide: boolean;
  /** The sky to begin with, fair without it. */
  weather: Weather | null;
  /** Parts of the weather that are left out. */
  off: ReadonlySet<string>;
}

export interface Shot {
  eye: Geo;
  look: Quat;
  /** `over` is the height over the ground, m. */
  aircraft: { at: Geo; attitude: Quat; over: number };
  /** Another aircraft that is only light: how clearly it is seen, 0 to 1, and its flaps, rad. */
  ghost?: { at: Geo; attitude: Quat; flaps: number; show: number } | null;
  /** Other aircraft. */
  traffic?: readonly (Omit<MovingCraft, 'x' | 'y' | 'z'> & { at: Geo })[];
  inside: boolean;
  /** Height of the picture as an angle, rad. */
  angle: number;
  dt: number;
  /** The camera jumped: nothing from earlier frames may be reused. */
  cut: boolean;
}

export interface FrameStats {
  draws: number;
  triangles: number;
  pixels: number;
  width: number;
  height: number;
  tiles: number;
  memoryMB: number;
}

const FAR = 900_000;
/** The pattern of the gusts repeats after this way, m: 25 km hold it a whole number of times. */
const GUSTS = 25_000;
const REANCHOR = 4000;
/** Landing light in the nose, from the center of mass, m, and where it points: a little down. */
const NOSE = new THREE.Vector3(0, -0.25, -2.1);
const AHEAD = new THREE.Vector3(0, -0.07, -1).normalize();

export class ContextError extends Error {}

/** Draws the world. Owns the graphics context and every pass. */
export class WorldView {
  readonly renderer: THREE.WebGLRenderer;
  readonly timers: GpuTimers;
  readonly shared = createShared();
  readonly chip: string;
  readonly terrain: Terrain;
  readonly city: City;
  readonly roads: Roads;
  readonly marks: Landmarks;
  readonly trees: Trees;
  readonly grass: Grass;
  readonly airfields: Airfields;
  private readonly shadow: SceneShadow;
  readonly cars: Cars;
  readonly boats: Boats;
  readonly lamps: Lamps;
  readonly stats: FrameStats = {
    draws: 0,
    triangles: 0,
    pixels: 0,
    width: 0,
    height: 0,
    tiles: 0,
    memoryMB: 0,
  };
  frame!: LocalFrame;
  private readonly reversed: boolean;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(52, 1, 0.03, FAR);
  private readonly sky: Sky;
  private readonly stars: Stars | null;
  private readonly volume: CloudVolume;
  private readonly clouds: Clouds;
  private readonly fog: Fog;
  private readonly rain: Rain;
  private readonly threads: Threads;
  /** The air that is shown as threads, or null. */
  air: AirField | null = null;
  private readonly wing: WingPicture;
  /** The air at the aircraft itself, or null while it is not shown. */
  wingAir: WingAir | null = null;
  private wingShown = 0;
  private airShown = 0;
  private wingLast: WingAir | null = null;
  /** The look of the picture. It changes within half a second. */
  private look: Look = 'natural';
  private film = 0;
  /** Settings of the lens as they are wanted; the picture follows within half a second. */
  private lens: Lens | null = null;
  /** How far the world has stepped back for it, 0 to 1. */
  private focus = 0;
  private readonly splashes: Splashes;
  private readonly front = new Front();
  private readonly bolt: Bolt;
  private readonly storm = new Storm();
  /** Thunder that has reached the eye since the last picture. */
  thunder: Thunder[] = [];
  /** Speed of the camera, m/s. */
  private readonly going = new THREE.Vector3();
  /** Wet and white ground. */
  private readonly soak = new Soak();
  /** Strength of the showers, rainbow on or off, rain that falls everywhere. */
  private readonly shower = { value: new THREE.Vector3(0, 1, 0) };
  /** Rain where the eye is: from the closed sky and out of single clouds. */
  private rainHere = 0;
  /** The ground takes on the weather at once when the place or the sky has leaped. */
  private settle = true;
  /** Hour of the local day; fog follows it. */
  private hour = 12;
  readonly cockpit: Cockpit;
  readonly aircraft: Exterior;
  private readonly ghost: GhostCraft;
  private readonly rings: Rings;
  private readonly final: FinalPicture;
  private target: THREE.WebGLRenderTarget | null = null;
  private settings!: QualitySettings;
  private readonly frustum = new THREE.Frustum();
  private readonly lastEye = new THREE.Vector3();
  private readonly previous = new THREE.Matrix4();
  private readonly drift = new THREE.Vector2(0, 0);
  /** The same for the gusts over the ground, which go with the wind down there. */
  private readonly gusts = new THREE.Vector2(0, 0);
  private readonly wind = { x: 0, z: 0 };
  /** The sea takes on another wind at once. */
  private leapt = true;
  private readonly jitter = new THREE.Vector2();
  private count = 0;
  /** Frame that the cars were last placed in. */
  private carsIn: LocalFrame | null = null;
  private inside = false;
  /** Light of towns in the air around the camera. */
  private town = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    pack: { index: PackIndex; address: string },
    airports: Airport[],
    craft: {
      model: ExteriorModel;
      lines: SheetLines;
      cabin: CockpitModel;
      faces: PanelFaces;
      /** Which moving map is in the cabin. */
      unit: string;
      center: Vec3;
      /** Where the pilot looks from. */
      eye: Vec3;
    },
    /** Not kept: most of it lives on the graphics chip afterwards. */
    ground: {
      scans: GroundScans;
      land: Land | null;
      city: Listed<CityIndex> | null;
      roads: Listed<RoadIndex> | null;
      marks: { index: LandmarkIndex; data: ArrayBuffer } | null;
      trees: Listed<TreeIndex> | null;
      leaves: TreeShapes;
      fields: { entries: AirportEntry[]; folder: string };
      parked: ParkedShapes;
      airlines: readonly Airline[];
      /** Hangars that take the place of plain buildings. */
      hangars: readonly HangarField[];
      /** Address of the font for their titles. */
      letters: string;
      harbors: Listed<HarborIndex> | null;
      lamps: Listed<LampIndex> | null;
      hulls: BoatShapes;
      cars: CarShapes;
      /** The night is without stars when their list could not be loaded. */
      stars: ArrayBuffer | null;
    },
    readonly options: ViewOptions,
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new ContextError('WebGL2 is not available');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    this.chip = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      reversedDepthBuffer: true,
      depth: false,
    });
    this.renderer.autoClear = false;
    // The ground reads 16 pictures and one more for its heights. That is allowed: each stage has 16 of its own.
    this.renderer.capabilities.maxTextures = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS);
    this.renderer.info.autoReset = false;
    this.renderer.sortObjects = true;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.reversed = this.renderer.state.buffers.depth.getReversed();
    if (!this.reversed) this.camera.near = 1;
    this.timers = new GpuTimers(gl);
    this.shared.uNoise.value = createNoise();

    this.sky = new Sky(this.shared, this.reversed);
    this.rain = new Rain(this.shared, this.front.depth);
    this.threads = new Threads(this.shared, this.front.depth);
    this.wing = new WingPicture(this.shared, this.front.depth);
    this.splashes = new Splashes(this.shared, this.front.depth);
    this.bolt = new Bolt(this.shared, this.front.depth);
    this.stars = ground.stars && new Stars(this.shared, ground.stars);
    this.volume = new CloudVolume(this.shared);
    if (options.weather) this.volume.setWeather(options.weather, true);
    this.fog = new Fog(ground.land);
    // From the axes of flight to those of the shapes.
    const turned = ({ x, y, z }: Vec3) => new THREE.Vector3(y, -z, -x);
    const center = turned(craft.center);
    this.aircraft = new Exterior(this.shared, craft.model, craft.lines, center, this.reversed);
    this.ghost = new GhostCraft(this.shared, this.aircraft);
    this.rings = new Rings(this.shared);
    this.cockpit = new Cockpit(
      this.shared,
      craft.cabin,
      craft.faces,
      center,
      turned(craft.eye),
      this.aircraft.caster(),
      this.reversed,
      craft.unit,
    );
    this.aircraft.shadow.prepare(this.renderer);
    this.cockpit.shadow.prepare(this.renderer);
    this.final = new FinalPicture(this.shared);
    const packed = options.packed && gl.getExtension('WEBGL_compressed_texture_s3tc_srgb') !== null;
    const tiles = new TileTree(pack.index);
    this.terrain = new Terrain(
      this.renderer,
      this.shared,
      tiles,
      pack.address,
      packed ? 420 : 260,
      packed,
      airports,
      this.aircraft.shadow,
      ground.scans,
      ground.land,
      this.fog,
    );
    const { mesh, land, water } = this.terrain;
    this.clouds = new Clouds(
      this.shared,
      {
        ...this.fog.uniforms,
        uShowerMap: { value: this.volume.showers.map },
        uShower: this.shower,
        uRainLean: this.volume.showers.lean,
        uLandEye: land.uniforms.uLandEye,
        uLandMeter: water.uniforms.uLandMeter,
      },
      options.off,
    );
    this.soak.settle(this.volume.now);
    this.tellClouds();
    this.shadow = new SceneShadow(this.reversed);
    this.shadow.prepare(this.renderer);
    Object.assign(mesh.material.uniforms, this.shadow.uniforms, pick(this.shared, ...LAMP_KEYS));
    Object.assign(
      this.terrain.waterMesh.material.uniforms,
      this.shadow.uniforms,
      pick(this.shared, ...LAMP_KEYS),
    );
    const lit = {
      ...land.uniforms,
      ...this.shadow.uniforms,
      uLandMeter: water.uniforms.uLandMeter,
      ...pick(this.shared, ...LAMP_KEYS),
    };
    this.city = new City(
      this.shared,
      { uPhotoLook: mesh.material.uniforms['uPhotoLook']!, ...lit },
      ground.city?.index ?? null,
      ground.city?.address ?? '',
      ground.hangars.flatMap((h) => h.away),
    );
    this.roads = new Roads(
      this.shared,
      lit,
      ground.roads?.index ?? null,
      ground.roads?.address ?? '',
    );
    Object.assign(mesh.material.uniforms, this.roads.uniforms);
    const { entries, folder } = ground.fields;
    this.lamps = new Lamps(this.shared, lit, this.roads.target, ground.lamps, entries, folder);
    this.cars = new Cars(this.shared, lit, this.terrain.ground, ground.cars, {
      uLit: this.lamps.lit,
      uSpark: this.shared.uSpark,
    });
    this.boats = new Boats(
      this.shared,
      lit,
      mesh.material.uniforms['uNoiseOrigin']!,
      ground.harbors?.index ?? null,
      ground.harbors?.address ?? '',
      ground.hulls,
      { uLit: this.lamps.lit, uAbove: this.lamps.above, uSea: this.lamps.sea },
    );
    this.roads.onWays = (square, ways) => {
      if (ways) this.cars.add(square, ways);
      else this.cars.remove(square);
    };
    this.marks = new Landmarks(this.shared, lit, ground.marks);
    this.trees = new Trees(
      this.renderer,
      this.shared,
      { uPhotoLook: mesh.material.uniforms['uPhotoLook']!, ...lit },
      ground.trees?.index ?? null,
      ground.trees?.address ?? '',
      tiles,
      pack.address,
      ground.leaves,
      groundsOf(ground.hangars),
    );
    this.grass = new Grass(this.shared, lit, this.terrain);
    this.airfields = new Airfields(
      this.shared,
      lit,
      entries,
      folder,
      ground.parked,
      ground.airlines,
      ground.hangars,
      this.renderer,
      packed,
      ground.letters,
    );
    this.compose();
  }

  /** Order of drawing, depth ranges and names for the measurements, in one place. */
  private compose(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const first = this.options.order === 'cockpit';
    const near = (): void => {
      if (this.reversed) gl.depthRange(DEPTH_SPLIT, 1);
      else gl.depthRange(0, 1 - DEPTH_SPLIT);
    };
    const world = (): void => {
      if (this.reversed) gl.depthRange(0, DEPTH_SPLIT);
      else gl.depthRange(1 - DEPTH_SPLIT, 1);
    };
    const add = (name: string, order: number, meshes: THREE.Mesh[], range: () => void) => {
      for (const m of meshes) {
        m.renderOrder = order;
        m.onBeforeRender = () => {
          this.timers.part(name);
          range();
        };
      }
    };
    add('cockpit', first ? 0 : 90, [this.cockpit.solid, this.cockpit.tablet], near);
    add('glass', 100, [this.cockpit.glass], near);
    let order = 10;
    // Near things first: what they hide is not shaded again.
    this.city.onDraw = () => {
      if (this.shadow.drawing) return;
      this.timers.part('city');
      world();
    };
    this.roads.onDraw = this.marks.onDraw = this.city.onDraw;
    this.scene.add(this.city.group, this.roads.group, this.marks.group);
    add('trees', 13, [...this.trees.models, this.trees.mesh], world);
    this.airfields.onLights = (ident, lights) => this.lamps.furnish(ident, lights);
    this.airfields.onDraw = () => {
      if (this.shadow.drawing) return;
      this.timers.part('airport');
      world();
    };
    this.cars.onDraw = () => {
      this.timers.part('cars');
      world();
    };
    this.boats.onDraw = () => {
      if (this.shadow.drawing) return;
      this.timers.part('boats');
      world();
    };
    this.boats.onWake = this.boats.onDraw;
    this.lamps.onDraw = () => {
      this.timers.part('lamps');
      world();
    };
    this.scene.add(
      this.airfields.group,
      this.airfields.movers.group,
      this.cars.group,
      this.boats.group,
      this.lamps.group,
    );
    this.grass.onDraw = () => {
      if (this.shadow.drawing) return;
      this.timers.part('grass');
      world();
    };
    this.scene.add(...this.trees.models, this.trees.mesh, this.grass.group);
    add('aircraft', order++, [this.aircraft.skin], world);
    this.aircraft.people.onShape = (m) => add('aircraft', order, [m], world);
    this.scene.add(this.aircraft.group);
    add('terrain', 20, [this.terrain.mesh], world);
    add('terrain', 21, [this.terrain.apronMesh], world);
    add('water', 21, [this.terrain.waterMesh], world);
    add('sky', 30, [this.sky.mesh], world);
    if (this.stars) {
      const { points } = this.stars;
      points.renderOrder = 31;
      points.onBeforeRender = () => {
        this.timers.part('sky');
        world();
      };
      points.onAfterRender = () => this.timers.part('join samples');
      this.scene.add(points);
    }
    // See-through parts come last: the world behind them is there by then.
    add('aircraft', 40, [this.aircraft.glass], world);
    add('aircraft', 41, [this.aircraft.disc], world);
    add('aircraft', 43, [this.ghost.depth, this.ghost.light], world);
    this.scene.add(this.ghost.group);
    add('aircraft', 44, this.rings.meshes, world);
    this.scene.add(this.rings.group);
    this.aircraft.glow.renderOrder = 42;
    this.aircraft.glow.onBeforeRender = this.aircraft.disc.onBeforeRender;
    this.scene.add(this.cockpit.group, this.terrain.mesh, this.terrain.apronMesh);
    this.scene.add(this.terrain.waterMesh, this.sky.mesh);
    this.front.scene.add(
      this.threads.mesh,
      this.wing.group,
      this.bolt.halo,
      this.splashes.mesh,
      this.rain.mesh,
      this.cockpit.drops,
    );
    add('sky', 32, [this.bolt.mesh], world);
    this.scene.add(this.bolt.mesh);
    // After the last draw the samples of each pixel are joined; that time gets its own name.
    const { glass, disc } = this.aircraft;
    for (const m of [this.sky.mesh, glass, disc, this.cockpit.glass]) {
      m.onAfterRender = () => this.timers.part('join samples');
    }
  }

  setQuality(q: QualitySettings): void {
    this.settings = q;
    this.terrain.texelPx = q.texelPx;
    this.resize();
  }

  /** Turns the sky into another one over the next minute, or at once. */
  setWeather(w: Weather, atOnce = false): void {
    this.volume.setWeather(w, atOnce);
    this.settle ||= atOnce;
    this.leapt ||= atOnce;
    this.tellClouds();
  }

  /** Clouds take light from the ground: the sky has to know them. */
  private tellClouds(): void {
    const { now } = this.volume;
    const box = this.shared.uCloudBox.value;
    const sheets = this.shared.uCloudSheets.value;
    this.sky.setClouds(shut(now), box.y, box.z, now.middle, sheets.y);
    this.fog.set(now.fog, now.fogTopM * fogOfHour(this.hour));
    this.shared.uHaze.value.x = Math.max(this.sky.mist, mistFor(now.seeKm));
    this.shared.uWeather.value.set(this.soak.wet, this.soak.white, this.rainHere, now.snow);
    const { off } = this.options;
    this.shower.value.set(
      off.has('showers') ? 0 : now.showers,
      off.has('rainbow') ? 0 : 1,
      now.rain,
    );
  }

  /** How the picture is developed; light and weather stay the same. */
  setLook(look: Look, lens: Lens, atOnce = false): void {
    this.look = look;
    this.lens = { ...lens };
    if (!atOnce) return;
    this.film = look === 'cinematic' ? 1 : 0;
    this.turnLens(1);
  }

  private turnLens(share: number): void {
    const { lens } = this.final;
    if (!this.lens) return;
    for (const k of Object.keys(lens) as (keyof Lens)[]) {
      const gap = this.lens[k] - lens[k];
      lens[k] = Math.abs(gap) < 0.002 ? this.lens[k] : lens[k] + gap * share;
    }
  }

  /** The weather as it is right now. */
  get weather(): Readonly<Weather> {
    return this.volume.now;
  }

  get sunHeight(): number {
    return this.shared.uTrueSun.value.y;
  }

  /** The sun is down. */
  get isDark(): boolean {
    return this.shared.uTrueSun.value.y < -0.02;
  }

  setHeavens(h: Heavens, hour: number): void {
    this.hour = hour;
    this.sky.set(h);
  }

  /** Width of the drawn picture for a photograph, or null for what the screen and the chip ask for. */
  private across: number | null = null;
  photograph(across: number | null): void {
    const { MAX_TEXTURE_SIZE } = this.renderer.getContext();
    const most = this.renderer.getContext().getParameter(MAX_TEXTURE_SIZE) as number;
    this.across = across && Math.min(across, most);
    this.final.grainSize = this.across ? this.canvas.clientWidth / this.across : 1;
    this.resize();
  }

  /** The last picture once more with a finer blur; without a lens nothing is left to do. */
  finishPhoto(taps: number, next: () => Promise<unknown>): Promise<void> {
    return this.final.sharp ? this.final.blurSlowly(this.renderer, taps, next) : Promise.resolve();
  }

  /** The lens of a photograph: what is sharp, and the exposure in stops. Null is the usual eye. */
  setPhoto(sharp: Focus | null, push = 0, still = false): void {
    this.final.still = still;
    this.final.sharp = sharp;
    this.final.push = push;
  }

  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!this.settings || w < 2 || h < 2) return;
    const wanted =
      this.options.pixels ?? (this.inside ? this.settings.cockpitPixels : this.settings.pixels);
    const screen = w * h * devicePixelRatio ** 2;
    const usual = Math.sqrt(Math.min(wanted * 1e6, screen) / (w * h));
    const output = this.across ? this.across / w : usual;
    // Temporal smoothing draws fewer pixels and rebuilds the rest from earlier frames.
    const inner = this.options.aa === 'temporal' ? 0.77 : 1;
    const [ow, oh] = [Math.round(w * output), Math.round(h * output)];
    const [iw, ih] = [Math.round(ow * inner), Math.round(oh * inner)];
    if (this.canvas.width !== ow || this.canvas.height !== oh) this.renderer.setSize(ow, oh, false);
    if (this.target?.width !== iw || this.target.height !== ih) {
      this.target?.dispose();
      this.target?.depthTexture?.dispose();
      const depth = new THREE.DepthTexture(iw, ih, THREE.FloatType);
      this.target = new THREE.WebGLRenderTarget(iw, ih, {
        ...(this.options.wide
          ? { type: THREE.HalfFloatType }
          : { type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat }),
        depthTexture: depth,
        samples: this.options.aa === 'msaa2' ? 2 : this.options.aa === 'msaa4' ? 4 : 0,
      });
      this.clouds.cut();
      this.final.cut();
    }
    const scale = this.options.clouds ?? this.settings.cloudScale;
    if (scale > 0) this.clouds.resize(ow, oh, scale);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    Object.assign(this.stats, { width: iw, height: ih, pixels: iw * ih });
  }

  private anchorAt(g: Geo): void {
    const old = this.frame as LocalFrame | undefined;
    const next = new LocalFrame({ lat: g.lat, lon: g.lon, height: 0 });
    const shift = old ? old.toLocal(next.anchor) : null;
    this.frame = next;
    this.terrain.setMap(new GroundMap(next), shift);
    if (shift) {
      this.drift.x += shift.x;
      this.drift.y += shift.z;
      this.gusts.x += shift.x;
      this.gusts.y += shift.z;
      this.lastEye.sub(new THREE.Vector3(shift.x, shift.y, shift.z));
      this.threads.shift(shift);
      this.wing.shift(shift);
      this.shadow.cut();
      this.cars.cut();
    }
  }

  /** Directions given at a place, turned into the axes of the anchor. */
  /** Where a direction (local axes) lies in the last picture: 0 to 1 from the top left, or null. */
  project(v: Vec3): { x: number; y: number } | null {
    const p = new THREE.Vector3(v.x, v.y, v.z).applyQuaternion(
      this.camera.quaternion.clone().invert(),
    );
    if (p.z > -0.05) return null;
    const half = Math.tan((this.camera.fov * Math.PI) / 360) * -p.z;
    return { x: 0.5 + p.x / half / this.camera.aspect / 2, y: 0.5 - p.y / half / 2 };
  }

  showRings(list: readonly Ring[]): void {
    this.rings.show(list);
  }

  private showGhost({ ghost: g }: Shot, eye: THREE.Vector3): void {
    const { ghost } = this;
    ghost.show(g?.show ?? 0, g?.flaps ?? 0);
    if (!g) return;
    const at = this.frame.toLocal(g.at);
    ghost.group.position.set(at.x - eye.x, at.y - eye.y, at.z - eye.z);
    ghost.group.quaternion.copy(this.lean(at, g.attitude));
  }

  /** Where a place lies in the last picture: 0 to 1 from the top left, or null. */
  locate(g: Geo): { x: number; y: number } | null {
    const at = this.frame.toLocal(g);
    const { x, y, z } = this.lastEye;
    return this.project({ x: at.x - x, y: at.y - y, z: at.z - z });
  }

  /** What lies in the cockpit at a place of the picture, 0 to 1 from the top left. */
  pick(x: number, y: number): Found | null {
    const { camera } = this;
    const half = Math.tan((camera.fov * Math.PI) / 360);
    const way = new THREE.Vector3((2 * x - 1) * half * camera.aspect, (1 - 2 * y) * half, -1);
    return this.cockpit.pick(camera.position, way.normalize().applyQuaternion(camera.quaternion));
  }

  private lean(p: Vec3, q: Quat): THREE.Quaternion {
    const up = new THREE.Vector3(p.x / 6.371e6, 1, p.z / 6.371e6).normalize();
    const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    return tilt.multiply(new THREE.Quaternion(q.x, q.y, q.z, q.w));
  }

  /** Loads what the first picture needs. Reports progress until everything is there. */
  prepare(shot: Shot): boolean {
    this.place(shot);
    this.sky.update(this.renderer, shot.eye.height);
    this.volumeReady ||= (this.volume.finish(this.renderer), true);
    this.terrain.land.update(this.renderer, this.shared.uSunDir.value, true);
    this.terrain.uploadsPerFrame = 24;
    this.updateTerrain(shot.eye);
    // Without a size there is no way to tell which tiles the first picture needs.
    this.updateCity(this.frame.toLocal(shot.eye), 8);
    this.updateLamps(shot, this.frame.toLocal(shot.eye), true);
    if (!this.planned && this.canvas.clientWidth > 1) {
      const { terrain, city, roads, trees, boats, airfields, lamps } = this;
      this.planned = terrain.plan(this.terrainView(shot.eye));
      for (const p of [city, roads, trees, boats, airfields, lamps]) this.planned += p.planned;
    }
    const done =
      this.canvas.clientWidth > 1 &&
      this.terrain.settled &&
      this.city.settled &&
      this.roads.settled &&
      this.trees.settled &&
      this.boats.settled &&
      this.airfields.settled &&
      this.lamps.settled;
    this.terrain.uploadsPerFrame = 2;
    return done;
  }
  private volumeReady = false;
  /** Bytes of the ground and of all that stands on it which the first picture needs, once known. */
  planned = 0;

  /**
   * Builds the programs of everything that can come into view, also of what is not there yet, so that no
   * flight stops for them. The chip works on them while files still arrive.
   */
  async compile(): Promise<void> {
    const { renderer, camera } = this;
    const later = new THREE.Scene();
    // A program also depends on whether the shape has directions of its own.
    // The buildings name their corners differently.
    const kinds = [['position'], ['position', 'normal'], ['aPlace']];
    const [plain, turned, bare] = kinds.map((names) => {
      const g = new THREE.BufferGeometry();
      for (const n of names) {
        g.setAttribute(n, new THREE.Float32BufferAttribute(new Float32Array(9), 3));
      }
      return g;
    }) as [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
    const { city, roads, boats, airfields, trees, lamps } = this;
    const casts = [this.marks, trees].map((p) => p.later).flat();
    const parts = [city, roads, boats, airfields, lamps];
    for (const m of parts.flatMap((p) => p.later).concat(casts)) {
      const shape = m.userData['normals'] ? turned : city.later.includes(m) ? bare : plain;
      later.add(new THREE.Mesh(shape, m));
    }
    const scenes = [this.scene, this.grass.scene, this.front.scene, later];
    const each = new Map<THREE.Material, THREE.Object3D>();
    for (const s of scenes) {
      s.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m && !each.has(m)) each.set(m, o);
      });
    }
    const compile = <T>(work: () => T): T => {
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(this.shadow.target);
      const out = work();
      renderer.setRenderTarget(before);
      return out;
    };
    // One after the other with a pause between them, so that the page can still move.
    for (const o of each.values()) {
      compile(() => renderer.compile(o, camera, this.scene));
      await new Promise((r) => setTimeout(r));
    }
    await Promise.all(scenes.map((s) => compile(() => renderer.compileAsync(s, camera))));
    plain.dispose();
    turned.dispose();
    bare.dispose();
  }

  /** Waits until the graphics chip has done everything it was given so far. */
  async caughtUp(limitMs = 15_000): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    gl.flush();
    const start = performance.now();
    while (performance.now() - start < limitMs) {
      const state = gl.clientWaitSync(sync, 0, 0);
      if (state !== gl.TIMEOUT_EXPIRED) break;
      await new Promise((r) => setTimeout(r, 16));
    }
    gl.deleteSync(sync);
  }

  private place(shot: Shot): THREE.Vector3 {
    if (!this.frame || Math.hypot(...xz(this.frame.toLocal(shot.aircraft.at))) > REANCHOR) {
      this.anchorAt(shot.aircraft.at);
    }
    if (shot.inside !== this.inside) {
      this.inside = shot.inside;
      this.resize();
      this.clouds.cut();
      this.final.cut();
    }
    const eye = this.frame.toLocal(shot.eye);
    const cam = this.camera;
    cam.position.set(0, 0, 0);
    cam.quaternion.copy(this.lean(eye, shot.look));
    cam.fov = (shot.angle * 180) / Math.PI;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const all = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(all, cam.coordinateSystem, cam.reversedDepth);
    return new THREE.Vector3(eye.x, eye.y, eye.z);
  }

  private updateCity(eye: Vec3, uploads = 1): void {
    this.marks.update(this.frame, eye);
    this.roads.update(this.renderer, this.frame, eye, 2 * uploads);
    this.city.update(this.frame, eye, Math.min(1.4, this.settings.buildingsM / 14_000), uploads);
    const pixels = this.canvas.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.airfields.update(this.frame, eye, pixels);
    this.boats.update(this.frame, eye, this.shared.uTime.value, this.frustum);
    this.trees.update(this.frame, eye, this.frustum, this.settings.treesM, uploads);
  }

  /** Lamps, windows and the landing light, as bright as the hour asks for. */
  private updateLamps(shot: Shot, eye: Vec3, everything = false): void {
    const { shared: s, lamps, renderer, hour } = this;
    const height = this.target?.height ?? this.canvas.height;
    const pixels = height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    const { lat, lon } = shot.eye;
    lamps.over.value = Math.max(1, shot.eye.height - this.terrain.ground.at(lon, latToV(lat)));
    lamps.update(renderer, this.frame, eye, shot.eye.height, pixels, hour, everything);
    lamps.updateGlow(shot.eye);
    s.uApron.value = lamps.apron;
    // The glow in the air grows and fades over a kilometer or two of flight.
    const near = lamps.town * Math.exp(-Math.max(0, shot.eye.height) / 6000);
    const step = everything || shot.cut ? 1 : 1 - Math.exp(-shot.dt / 4);
    this.town += (near - this.town) * step;
    this.sky.setTown(this.town < 0.004 ? 0 : this.town);
    const power = s.uLampPower.value;
    s.uTown.value = lamps.glow;
    s.uTownAt.value.set(lamps.glowAt.x, lamps.glowAt.y, 1 / GLOW_SPAN, power * 0.45);
    const { homes, offices } = windowsLit(hour);
    s.uWindows.value.set(homes, offices, power * 0.7);
    const { group, pose } = this.aircraft;
    const at = NOSE.clone().applyQuaternion(group.quaternion).add(group.position);
    s.uBeamAt.value.set(at.x, at.y, at.z, pose.lamps.landing * power);
    s.uBeamWay.value.copy(AHEAD).applyQuaternion(group.quaternion);
  }

  /** Draws the shadows of everything on the ground anew, where that is due. */
  private castShadows(eye: THREE.Vector3, height: number): void {
    this.timers.part('shadows');
    const { city, roads, trees, airfields, marks, boats, shadow } = this;
    shadow.version =
      city.version + roads.version + trees.version + airfields.version + boats.version;
    const { lon, lat } = this.frame.toGeo(eye);
    const over = Math.max(2, height - this.terrain.ground.at(lon, latToV(lat)));
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const groups = [
      city.group,
      roads.group,
      marks.group,
      airfields.group,
      boats.group,
      trees.caster,
    ];
    shadow.update(
      this.renderer,
      this.shared.uSunDir.value,
      eye,
      over,
      look,
      groups,
      (middle, reach) => trees.aimCaster(eye, middle, reach),
    );
  }

  private updateTerrain(eye: Geo): void {
    this.terrain.land.setEye(eye.lon, latToV(eye.lat));
    this.terrain.update(this.terrainView(eye));
  }

  private terrainView(eye: Geo): TerrainView {
    return {
      u: eye.lon,
      v: latToV(eye.lat),
      height: eye.height,
      position: this.frame.toLocal(eye),
      frustum: this.frustum,
      focal: this.canvas.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360)),
    };
  }

  private showTraffic(shot: Shot, eye: THREE.Vector3): void {
    const all = (shot.traffic ?? []).map((t) => {
      const at = this.frame.toLocal(t.at);
      return { ...t, x: at.x - eye.x, y: at.y - eye.y, z: at.z - eye.z };
    });
    this.airfields.movers.update(all, this.shared.uTime.value, this.shared.uNight.value);
  }

  draw(shot: Shot): void {
    const { renderer, shared, camera } = this;
    const eye = this.place(shot);
    const { target } = this;
    if (!target) return;
    renderer.info.reset();
    this.count++;
    shared.uTime.value = (shared.uTime.value + shot.dt) % 3600;
    if (shot.cut) {
      this.clouds.cut();
      this.final.cut();
      this.lastEye.copy(eye);
    }
    this.updateTerrain(shot.eye);
    this.updateCity(eye);
    updateDepth(shared, camera.near, camera.far, this.reversed);
    const wide = WIDE * CELL;
    this.blow(shot.dt, eye);
    shared.uCloudShift.value.set(
      (eye.x + this.drift.x) % wide,
      shot.eye.height,
      (eye.z + this.drift.y) % wide,
    );
    const attitude = this.lean(this.frame.toLocal(shot.aircraft.at), shot.aircraft.attitude);
    const a = this.frame.toLocal(shot.aircraft.at);
    const { aircraft } = this;
    aircraft.group.position.set(a.x - eye.x, a.y - eye.y, a.z - eye.z);
    aircraft.group.quaternion.copy(attitude);
    aircraft.group.updateMatrixWorld();
    aircraft.update(shot.inside);
    aircraft.over.value = shot.aircraft.over;
    this.showGhost(shot, eye);
    this.showTraffic(shot, eye);
    this.rings.update((g) => {
      const at = this.frame.toLocal(g);
      return new THREE.Vector3(at.x - eye.x, at.y - eye.y, at.z - eye.z);
    });
    const { cockpit } = this;
    cockpit.group.visible = shot.inside;
    if (shot.inside) {
      cockpit.group.position.copy(aircraft.group.position);
      cockpit.group.quaternion.copy(attitude);
      cockpit.group.updateMatrixWorld();
      cockpit.update();
    }

    this.timers.begin();
    this.timers.part('tables');
    this.rainNow(shot);
    this.tellClouds();
    this.sky.update(renderer, shot.eye.height);
    this.updateLamps(shot, eye);
    this.drawWeather(shot, eye);
    this.stars?.update(this.sky.starsToLocal, target.height, this.lamps.rehearsal);
    if (this.options.clouds !== 0) this.volume.update(renderer, shot.dt, 1);
    this.terrain.land.update(renderer, this.shared.uSunDir.value);
    if (shot.inside) {
      this.timers.part('cabin shadow');
      this.cockpit.refresh(renderer);
      this.cockpit.updateShadow(renderer);
    }
    const sunHeight = shared.uSunDir.value.y;
    const { over } = shot.aircraft;
    if (!shot.inside || AircraftShadow.shows(over, sunHeight)) {
      this.timers.part('aircraft shadow');
      aircraft.updateShadow(renderer);
    }
    this.terrain.craft.update(aircraft.group, over, sunHeight);
    this.castShadows(eye, shot.eye.height);
    this.timers.part('grass');
    const [u, v] = [shot.eye.lon, latToV(shot.eye.lat)];
    const above = shot.eye.height - this.terrain.ground.at(u, v);
    this.cars.update(eye, above, shared.uTime.value, this.frame !== this.carsIn);
    this.carsIn = this.frame;
    this.grass.update(renderer, eye, u, v, above, this.frustum);

    // Unshifted, for looking up earlier frames.
    const view = new THREE.Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const temporal = this.options.aa === 'temporal';
    if (temporal) {
      const k = (this.count % 16) + 1;
      this.jitter.set((halton(k, 2) - 0.5) / target.width, (halton(k, 3) - 0.5) / target.height);
      const e = camera.projectionMatrix.elements;
      e[8]! += this.jitter.x * 2;
      e[9]! += this.jitter.y * 2;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    this.setCabinProjection();
    if (shot.inside) this.cockpit.leaveOut(camera);
    const gl = renderer.getContext();
    this.timers.part('clear');
    renderer.setRenderTarget(target);
    gl.depthRange(0, 1);
    renderer.clear(false, true, false);
    renderer.render(this.scene, camera);
    gl.depthRange(0, 1);

    const moved = eye.clone().sub(this.lastEye);
    const cloudsOn = this.options.clouds !== 0;
    if (cloudsOn) {
      this.timers.part('clouds');
      const steps = this.options.steps ?? this.settings.cloudSteps;
      this.clouds.draw(renderer, camera, target.depthTexture!, moved, this.previous, steps);
    }
    this.timers.part('rain');
    // Half a second to come, as long to go.
    const to = this.air || this.wingAir ? 1 : 0;
    this.focus += Math.max(-2 * shot.dt, Math.min(2 * shot.dt, to - this.focus));
    const focus = this.focus * this.focus * (3 - 2 * this.focus);
    this.final.focus = focus;
    this.airShown += Math.max(
      -2 * shot.dt,
      Math.min(2 * shot.dt, (this.air ? 1 : 0) - this.airShown),
    );
    this.threads.update(
      this.air,
      this.frame,
      eye,
      a,
      this.going,
      ({ lat, lon }) => this.terrain.ground.at(lon, latToV(lat)),
      shot.dt,
      (2 * Math.tan((camera.fov * Math.PI) / 360)) / target.height,
      this.airShown * this.airShown * (3 - 2 * this.airShown),
    );
    const step = 2.5 * shot.dt;
    this.wingShown += Math.max(-step, Math.min(step, (this.wingAir ? 1 : 0) - this.wingShown));
    this.wingLast = this.wingAir ?? this.wingLast;
    if (shot.cut) this.wing.cut();
    this.wing.update(
      this.wingLast,
      aircraft.group.matrixWorld,
      eye,
      shot.dt,
      (2 * Math.tan((camera.fov * Math.PI) / 360)) / target.height,
      this.wingShown,
    );
    const front = this.front.draw(renderer, camera, target);
    this.timers.part('final');
    this.final.foggy = this.volume.now.fog > 0;
    const wanted = this.look === 'cinematic' ? 1 : 0;
    this.film += Math.max(-2 * shot.dt, Math.min(2 * shot.dt, wanted - this.film));
    this.final.film = this.film;
    this.turnLens(1 - Math.exp(-shot.dt / 0.12));
    const night = shared.uNight.value;
    const shine = 0.16 * night + this.film * (0.1 + 0.12 * night);
    this.final.shine = this.options.off.has('glow') ? 0 : shine;
    this.final.draw(
      renderer,
      camera,
      target,
      cloudsOn ? this.clouds.texture : null,
      front,
      shot.dt,
      shot.inside ? null : aircraft.group,
      { moved, previous: this.previous },
      temporal
        ? {
            moved,
            previous: this.previous,
            jitter: this.jitter,
            width: this.canvas.width,
            height: this.canvas.height,
          }
        : null,
    );
    this.timers.end();
    this.previous.copy(view);
    this.lastEye.copy(eye);

    const s = this.stats;
    s.draws = renderer.info.render.calls;
    s.triangles = renderer.info.render.triangles;
    s.tiles = this.terrain.stats.drawn;
    s.memoryMB = this.gpuMemory() / 1e6;
  }

  /** The wind moves the clouds, the rain below them, the sea, and all that bends in it. */
  private blow(dt: number, eye: THREE.Vector3): void {
    const { shared, volume, drift, gusts, wind } = this;
    const { now, showers } = volume;
    windAt(now, now.baseM + 300, wind);
    drift.x -= wind.x * dt;
    drift.y -= wind.z * dt;
    // Rain falls behind the cloud that it comes from as far as the wind below is slower.
    const fall = 6.5;
    const [ex, ez] = [wind.x, wind.z];
    windAt(now, now.baseM * 0.35, wind);
    showers.lean.value.set((ex - wind.x) / fall + 0.03 * ex, (ez - wind.z) / fall + 0.03 * ez);
    const { windE, windS } = now;
    const speed = Math.hypot(windE, windS);
    gusts.x -= windE * dt;
    gusts.y -= windS * dt;
    shared.uAirWay.value.set((eye.x + gusts.x) % GUSTS, (eye.z + gusts.y) % GUSTS);
    const one = 1 / Math.max(speed, 0.3);
    shared.uAir.value.set(windE * one, windS * one, speed, speed / 7.5);
    const { goal } = volume;
    // Hard gusts leave a rougher sea than their mean wind would.
    const felt = speed + 0.4 * Math.max(0, now.gust - 2.5);
    this.terrain.water.setWind(goal.windE, goal.windS, felt, this.leapt ? Infinity : dt);
    this.leapt = false;
  }

  /** Clouds and rain over a place, for all that flies there; null while they are not known. */
  overhead(p: Geo): Overhead | null {
    const { showers } = this.volume;
    if (!showers.ready || !this.frame) return null;
    const { x, z } = this.frame.toLocal(p);
    const [a, b] = [x + this.drift.x, z + this.drift.y];
    const rain = this.options.off.has('showers') ? 0 : showers.rain(a, p.height, b);
    return { heap: showers.heap(a, b), rain };
  }

  /** How hard it rains at the eye, and what that does to the ground. */
  private rainNow({ dt }: Shot): void {
    const { volume, soak } = this;
    const { now, showers } = volume;
    const local = this.options.off.has('showers') ? 0 : showers.here() * now.showers;
    const wave = this.options.off.has('waves') ? 1 : waveAt(this.shared.uTime.value);
    const steady = now.rain + (1 - now.rain) * local;
    const rain = Math.min(1, steady * wave);
    if (this.settle && (showers.ready || !now.showers)) {
      this.settle = false;
      this.rainHere = rain;
      soak.settle({ rain: steady, snow: now.snow });
    }
    // One flies into a shower within a second or two, not from one picture to the next.
    this.rainHere += (rain - this.rainHere) * (1 - Math.exp(-dt / 0.8));
    if (this.rainHere < 1e-3) this.rainHere = 0;
    soak.step(dt, { rain: this.rainHere, snow: now.snow });
  }

  /** Rain, snow and lightning around the eye. */
  private drawWeather(shot: Shot, eye: THREE.Vector3): void {
    const { shared, going, volume, storm } = this;
    const { now } = volume;
    const { dt } = shot;
    if (shot.cut || dt <= 0) going.set(0, 0, 0);
    else {
      const speed = eye.clone().sub(this.lastEye).divideScalar(dt);
      going.lerp(speed, 1 - Math.exp(-dt / 0.15));
    }
    // It falls out of the clouds: nothing above them.
    const below = 1 - THREE.MathUtils.smoothstep(shot.eye.height, now.baseM + 50, now.baseM + 500);
    const amount = { rain: this.rainHere * below, snow: now.snow * below };
    const over = this.lamps.over.value;
    windAt(now, over, this.wind);
    const pixel = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / this.target!.height;
    this.rain.update(amount, going, this.wind, dt, pixel, shot.inside ? 2.4 : 0.4, over);
    const ground = (east: number, south: number) => {
      const { lon, lat } = this.frame.toGeo({ x: eye.x + east, y: eye.y, z: eye.z + south });
      return this.terrain.ground.at(lon, latToV(lat)) - shot.eye.height;
    };
    const splash = this.options.off.has('waves') ? 0 : amount.rain;
    const step = shot.cut ? new THREE.Vector3() : eye.clone().sub(this.lastEye);
    this.splashes.update(splash, over, step, ground, pixel);
    this.cockpit.wetPanes(amount.rain, going.length(), dt);

    this.thunder.push(...storm.update(dt, now.storm));
    if (now.storm > 0) this.bolt.grow();
    const { strike, light, grown, glow } = storm;
    // As bright for the eye at noon as at night: it has no time to get used to it.
    const eyes = (1 + 2.2 * shared.uNight.value) / shared.uExposure.value;
    const mist = shared.uHaze.value.x * shared.uHaze.value.z;
    const core = light * eyes * 12;
    this.bolt.update(strike, storm.count, grown, eye, now.baseM, core, pixel, mist);
    const bright = glow * eyes;
    const f = shared.uFlash.value;
    if (strike && glow > 0.002) {
      f.set(strike.x, now.baseM + 500 - shot.eye.height, strike.z, bright * 2.6);
      const way = Math.hypot(strike.x, strike.z);
      this.sky.flash(bright * 0.6 * Math.exp(-way / 7000));
    } else {
      if (f.w > 0) this.sky.flash(0);
      f.w = 0;
    }
  }

  private setCabinProjection(): void {
    const c = this.camera;
    const m = c.projectionMatrix.clone();
    if (!this.reversed) {
      const [n, f] = [0.03, 20];
      m.elements[10] = -(f + n) / (f - n);
      m.elements[14] = (-2 * f * n) / (f - n);
    }
    this.cockpit.setProjection(m);
  }

  /** Bytes in the large textures, as an estimate. */
  private gpuMemory(): number {
    const t = this.target!;
    const samples = Math.max(1, t.samples);
    const bytes = this.options.wide ? 8 : 4;
    const scene = t.width * t.height * (4 + bytes) * (samples > 1 ? 1 + samples : 1);
    const volumes = 2 * 256 * 256 * 64 * 4 + 256 * 256 * 64;
    return this.terrain.poolBytes + scene + volumes + this.clouds.pixels * 48;
  }

  dispose(): void {
    this.terrain.dispose();
    this.volume.dispose();
    this.city.dispose();
    this.roads.dispose();
    this.marks.dispose();
    this.trees.dispose();
    this.grass.dispose();
    this.clouds.dispose();
    this.fog.dispose();
    this.rain.dispose();
    this.threads.dispose();
    this.wing.dispose();
    this.splashes.dispose();
    this.front.dispose();
    this.bolt.dispose();
    this.sky.dispose();
    this.stars?.dispose();
    this.cockpit.dispose();
    this.airfields.dispose();
    this.shadow.dispose();
    this.cars.dispose();
    this.boats.dispose();
    this.lamps.dispose();
    this.aircraft.dispose();
    this.ghost.dispose();
    this.rings.dispose();
    this.final.dispose();
    this.target?.dispose();
    this.renderer.dispose();
  }
}

const xz = (v: Vec3): [number, number] => [v.x, v.z];

function halton(i: number, base: number): number {
  let r = 0;
  for (let f = 1 / base; i > 0; f /= base, i = Math.floor(i / base)) r += (i % base) * f;
  return r;
}
