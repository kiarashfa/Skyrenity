import * as THREE from 'three';
import type { Hinge } from '../aircraft/load.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { SunShadow } from '../sun-shadow.ts';
import {
  drawPrints,
  drawSetting,
  type PanelFaces,
  pointerAngle,
  type Prints,
  type Scale,
} from './dials.ts';
import {
  type ControlPart,
  type Found,
  GPS_KEYS,
  type MovedPart,
  moveOf,
  MOVES,
  Picker,
} from './controls.ts';
import { drawFrames } from './frames.ts';
import { grainTexture } from './grain.ts';
import { Blocks } from './blocks.ts';
import type { CockpitModel } from './load.ts';
import { drawRadio, type RadioState } from './radios.ts';
import { drawPanelLight, type PanelLamps } from './panel-light.ts';
import {
  CABIN_DEPTH,
  CABIN_FRAGMENT,
  CABIN_VERTEX,
  PANE_FRAGMENT,
  PANE_RAIN_FRAGMENT,
  PANE_VERTEX,
  PARTS,
} from './shaders.ts';
import { TABLET_FACE, tabletPlace, tabletShape } from './tablet.ts';
import { type CabinTrim, TrimUniforms } from './trim.ts';

/** What the pilot sees move. Angles in rad, right and nose up positive. */
export interface CockpitPose {
  /** The yoke: turned to the right and pulled, -1 to 1. */
  yoke: { roll: number; pitch: number };
  airspeedKt: number;
  altitudeFt: number;
  climbFpm: number;
  heading: number;
  compass: number;
  bank: number;
  pitch: number;
  turn: number;
  slip: number;
  manifoldInHg: number;
  rpm: number;
  exhaust: number;
  /** Levers, 0 to 1: throttle and propeller pushed in, cowl flaps open, flap switch down. */
  throttle: number;
  propeller: number;
  cowlFlaps: number;
  flapSwitch: number;
  suctionInHg: number;
  fuelPsi: number;
  oilPsi: number;
  /** Warmth of the oil and of the hottest cylinder, degrees Fahrenheit. */
  oilF: number;
  headF: number;
  /** Fuel in each wing, 0 to 1, and the current into the battery, A. */
  fuelLeft: number;
  fuelRight: number;
  amps: number;
  /** Where the flaps are, 0 to 1, and the trim, -1 to 1. */
  flaps: number;
  trim: number;
  /** Time of day on the clock, hours. */
  hour: number;
  /** Course indicators: the course on top, needles from -1 to 1, the way to or from, and trust. */
  courses: CoursePose[];
  /** The mark that the autopilot steers for, and the needle to a station against the nose, rad. */
  mark: number;
  bearing: number;
  /** Switches, knobs and valves; what the values mean is said in `MOVES`. */
  controls: Partial<Record<MovedPart, number>>;
}

export interface CoursePose {
  course: number;
  needle: number;
  glide: number;
  to: number;
  good: boolean;
  glideGood: boolean;
}

export const restingCockpit = (): CockpitPose => ({
  yoke: { roll: 0, pitch: 0 },
  airspeedKt: 0,
  altitudeFt: 0,
  climbFpm: 0,
  heading: 0,
  compass: 0,
  bank: 0,
  pitch: 0,
  turn: 0,
  slip: 0,
  manifoldInHg: 29.9,
  rpm: 0,
  exhaust: 0,
  suctionInHg: 0,
  fuelPsi: 0,
  oilPsi: 0,
  oilF: 60,
  headF: 60,
  fuelLeft: 0,
  fuelRight: 0,
  amps: 0,
  throttle: 0,
  propeller: 1,
  cowlFlaps: 1,
  flapSwitch: 0,
  flaps: 0,
  trim: 0,
  hour: 12,
  courses: [],
  mark: 0,
  bearing: Math.PI / 2,
  controls: {},
});

const DEG = Math.PI / 180;
/** Full turn of the yoke, and how far it comes out and goes in, m. */
const YOKE = { turn: 72 * DEG, out: 0.085, in: 0.06 };
/** How far each lever moves, m. */
const TRAVEL = { throttle: 0.068, propeller: 0.05, cowlFlaps: 0.08, flaps: 0.071 };
/** Turn of the trim wheel from one end to the other, rad. */
const TRIM_TURN = 5;
/**
 * Pointers that slide along a short scale: values and marks from its middle, -4 to 4. Between the
 * marks at -2 and 2 the scale is green.
 */
const SLIDES = {
  oilPressure: [
    [0, -4],
    [60, -2],
    [90, 2],
    [115, 4],
  ],
  oilWarmth: [
    [40, -4],
    [100, -2],
    [245, 2],
    [290, 4],
  ],
  headWarmth: [
    [60, -4],
    [200, -2],
    [500, 2],
    [560, 4],
  ],
  fuelLeft: [
    [0, -4],
    [1, 4],
  ],
  fuelRight: [
    [0, -4],
    [1, 4],
  ],
  ampere: [
    [-60, -4],
    [60, 4],
  ],
} satisfies Record<string, Scale>;
const SLIDE_OF = {
  oilPressure: 'oilPsi',
  oilWarmth: 'oilF',
  headWarmth: 'headF',
  fuelLeft: 'fuelLeft',
  fuelRight: 'fuelRight',
  ampere: 'amps',
} as const;
/** Way of a course needle from the middle to its last dot, and how far a flag sinks, m. */
const DOTS = 0.01206;
const FLAG = -0.0014;
/** Distance between two marks, m. */
const SLIDE = 0.0036;
/** The small aircraft leans 20 degrees in a turn of three degrees a second. */
const TURN_GAIN = 20 / 3;

const DIRECTIONS = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [-1, 0, 0],
  [0, -1, 0],
  [0, 0, -1],
] as const;

/** Turns about an axis through a point, then moves. */
function turned(h: Hinge, angle: number, out = 0, target = new THREE.Matrix4()): THREE.Matrix4 {
  target.makeRotationAxis(h.axis, angle);
  const v = h.at.clone().applyMatrix4(target);
  return target.setPosition(
    h.at.x - v.x + h.axis.x * out,
    h.at.y - v.y + h.axis.y * out,
    h.at.z - v.z + h.axis.z * out,
  );
}

/** Places of all moving parts for what the instruments show. */
export function placeParts(
  model: Pick<CockpitModel, 'parts' | 'pivots'>,
  faces: PanelFaces,
  p: CockpitPose,
  parts: THREE.Matrix4[],
): void {
  const set = (name: string, angle: number, out = 0): THREE.Matrix4 | null => {
    const [k, h] = [model.parts.indexOf(name), model.pivots[name]];
    return k < 0 || !h ? null : turned(h, angle, out, parts[k]!);
  };
  // The axes point at the pilot, so clockwise is negative.
  const pull = p.yoke.pitch > 0 ? p.yoke.pitch * YOKE.out : p.yoke.pitch * YOKE.in;
  for (const side of ['yokeLeft', 'yokeRight', 'gpsYoke', 'gpsCord']) {
    set(side, -p.yoke.roll * YOKE.turn, pull);
  }
  set('airspeed', -pointerAngle(faces.airspeed.scale, p.airspeedKt));
  set('climb', -pointerAngle(faces.climb.scale, p.climbFpm));
  set('manifold', -pointerAngle(faces.manifold.scale, p.manifoldInHg));
  set('rpm', -pointerAngle(faces.rpm.scale, p.rpm));
  set('mixture', -pointerAngle(faces.mixture.scale, p.exhaust));
  for (const feet of [100, 1000, 10000]) {
    const angle = (-p.altitudeFt / (feet * 10)) * 2 * Math.PI;
    set(`altitude${feet}`, angle);
    set(`altitudeB${feet}`, angle);
  }
  set('suction', -pointerAngle(faces.suction.scale, p.suctionInHg));
  set('fuelPressure', -pointerAngle(faces.fuelPressure.scale, p.fuelPsi));
  for (const [name, scale] of Object.entries(SLIDES)) {
    set(name, 0, (pointerAngle(scale, p[SLIDE_OF[name as keyof typeof SLIDE_OF]]) / DEG) * SLIDE);
  }
  // Pushed in is more power; the axes point out.
  set('throttle', 0, (1 - p.throttle) * TRAVEL.throttle);
  set('propeller', 0, (1 - p.propeller) * TRAVEL.propeller);
  set('cowlLever', 0, -p.cowlFlaps * TRAVEL.cowlFlaps);
  set('flapLever', 0, -p.flapSwitch * TRAVEL.flaps);
  set('flapNeedle', 0, -p.flaps * TRAVEL.flaps);
  set('trimWheel', (p.trim * TRIM_TURN) / 2);
  for (const name of Object.keys(MOVES) as MovedPart[]) {
    const { angle, out } = moveOf(name, p.controls[name] ?? 0);
    set(name, angle, out);
  }
  // Its keys go along with the map on the yoke.
  const yoke = parts[model.parts.indexOf('yokeLeft')];
  for (const name of GPS_KEYS) {
    const k = model.parts.indexOf(name);
    if (k >= 0 && yoke) parts[k]!.premultiply(yoke);
  }
  // The card stays where it is while the aircraft turns around it.
  set('compass', p.compass);
  set('clockHour', (-p.hour / 12) * 2 * Math.PI);
  set('clockMinute', -(p.hour % 1) * 2 * Math.PI);
  set('headingCard', p.heading);
  // Marks on a card go around with it.
  set('headingMark', p.heading - p.mark);
  set('bearingCard', p.heading);
  set('bearing', -p.bearing);
  p.courses.forEach((c, k) => {
    const n = k + 1;
    set(`courseCard${n}`, c.course);
    set(`course${n}`, 0, c.needle * DOTS);
    set(`glide${n}`, 0, c.glide * DOTS);
    set(`navFlag${n}`, 0, c.good ? FLAG : 0);
    set(`glideFlag${n}`, 0, c.glideGood ? FLAG : 0);
    set(`toFrom${n}`, c.to < 0 ? Math.PI : 0, c.to === 0 ? FLAG * 1.3 : 0);
  });
  set('turn', -Math.max(-40 * DEG, Math.min(40 * DEG, p.turn * TURN_GAIN)));
  set('slip', p.slip);
  set('horizonRing', p.bank);
  const ball = set('horizonBall', p.bank);
  const h = model.pivots['horizonBall'];
  if (ball && h) {
    // First the nose, about the wings, then the bank.
    ball.multiply(turned({ at: h.at, axis: new THREE.Vector3(1, 0, 0) }, p.pitch));
  }
}

/** Takes the triangles of all units but one out of the cabin. */
function leaveOutParts(model: CockpitModel, unit: string): void {
  const away = new Set<number>();
  for (const [name, parts] of Object.entries(model.units)) {
    if (name !== unit) for (const p of parts) away.add(model.parts.indexOf(p));
  }
  const { cabin } = model;
  const index = cabin.getIndex();
  if (!away.size || !index) return;
  const info = cabin.getAttribute('aInfo');
  const kept: number[] = [];
  for (let k = 0; k < index.count; k += 3) {
    const a = index.getX(k);
    if (!away.has(info.getX(a))) kept.push(a, index.getX(k + 1), index.getX(k + 2));
  }
  cabin.setIndex(kept);
}

/** The cabin around the pilot: one draw for everything solid, one for all glass. */
export class Cockpit {
  readonly group = new THREE.Group();
  readonly solid: THREE.Mesh;
  readonly glass: THREE.Mesh;
  /** Rain on the windows, drawn apart from the cabin. */
  readonly drops: THREE.Mesh;
  readonly pose = restingCockpit();
  readonly shadow: SunShadow;
  private readonly trim = new TrimUniforms();
  private readonly blocks: Blocks;
  private readonly parts = Array.from({ length: PARTS }, () => new THREE.Matrix4());
  private readonly near = { value: new THREE.Matrix4() };
  private readonly around = { value: DIRECTIONS.map(() => new THREE.Vector3()) };
  private readonly sunInside = { value: new THREE.Vector3() };
  /** Lamps of the panel. They only shine when it is dark. */
  readonly lamps: PanelLamps = { flood: 0.5, posts: 0.6, inside: 0.8 };
  private readonly lit = { value: new THREE.Vector3() };
  /** Shares left of the panel lamps, the lamps inside and the displays. */
  private readonly dimmed = { panel: 1, inside: 1, displays: 1 };
  private readonly pane = { value: new THREE.Vector2() };
  /** Frost on the windows, 0 to 1. */
  readonly frost = { value: 0 };
  private readonly lamp = { value: new THREE.Vector2(1, 1) };
  /** The picture of the moving map. */
  readonly screen = { value: null as THREE.Texture | null };
  /** The picture of the tablet, and the tablet itself. */
  readonly tabletScreen = { value: null as THREE.Texture | null };
  readonly tablet: THREE.Mesh;
  private readonly tabletAt;
  private readonly tabletShade: THREE.Mesh;
  /** The moving map goes away together with the yokes. */
  private readonly onYoke: boolean;
  private readonly shadowScene = new THREE.Scene();
  private readonly picker: Picker;
  /** Yokes out of the way, so that the switches behind them can be seen. */
  yokesHidden = false;
  /** Parts that are lit up, 0 to 1, and the warning lamp. */
  readonly glow = new Map<ControlPart, number>();
  highVoltage = 0;
  /** The small lamp of the transponder. */
  answers = 0;
  private readonly drawnFor = { sun: new THREE.Vector3(9, 9, 9), pose: '' };
  private readonly textures: THREE.Texture[];
  private readonly print: Prints;
  private setting = 29.92;
  /** What the radios show, and pieces of the printed picture that wait to be sent. */
  private readonly shown = new Map<string, string>();
  private readonly patches: { picture: Prints; at: THREE.Vector2 }[] = [];

  constructor(
    private readonly shared: Shared,
    private readonly model: CockpitModel,
    private readonly faces: PanelFaces,
    /** Center of mass, and the eye of the pilot, in the axes of the shape. */
    center: THREE.Vector3,
    eye: THREE.Vector3,
    /** Throws shadows into the cabin as well: roof, wings and doors from outside. */
    skin: THREE.Object3D,
    reversed: boolean,
    /** Which moving map is in the cabin. */
    private readonly unit: string,
  ) {
    this.onYoke = model.screens[unit]?.part === 'gpsYoke';
    leaveOutParts(model, unit);
    this.shadow = new SunShadow(2048, 1.15, new THREE.Vector3(-0.05, 0.05, 2.3), reversed);
    const [lightA, lightB, bounceA, bounceB] = model.light;
    const print = drawPrints(model.prints, faces);
    this.print = print;
    const grain = grainTexture(4);
    const panel = drawPanelLight(model.places);
    const frames = drawFrames(model.glass);
    this.textures = [...model.light, print, grain, panel, frames];
    const part = { value: this.parts };
    const uniforms = {
      ...pick(shared, 'uSky', 'uGray', 'uNoise', ...SHADOW_KEYS, ...LIGHT_KEYS),
      uSunColor: shared.uSunHere,
      uNear: this.near,
      uPart: part,
      uSunView: this.shadow.matrix,
      uShadow: { value: this.shadow.depth },
      uLightA: { value: lightA },
      uLightB: { value: lightB },
      uBounceA: { value: bounceA },
      uBounceB: { value: bounceB },
      uPrint: { value: print },
      uGrain: { value: grain },
      uAround: this.around,
      uSunInside: this.sunInside,
      uPanelLight: { value: panel },
      uLamps: this.lit,
      uLamp: this.lamp,
      uScreen: this.screen,
      uTime: shared.uTime,
      uPane: this.pane,
      uFrost: this.frost,
      uFrames: { value: frames },
      uTrim: this.trim.uTrim,
      uUse: this.trim.uUse,
    };
    const material = (
      vertexShader: string,
      fragmentShader: string,
      more: THREE.ShaderMaterialParameters = {},
    ) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader,
        fragmentShader,
        uniforms,
        side: THREE.DoubleSide,
        ...more,
      });
    const info = model.cabin.getAttribute('aInfo');
    // The first number of a point is its part; part 0 stands still.
    this.picker = new Picker(model.cabin, model.parts, model.pivots, model.places, {
      ...(model.screens[unit] && { gps: model.screens[unit] }),
      tablet: (this.tabletAt = tabletPlace(model.parts[0]!)),
    });
    this.blocks = new Blocks(model.cabin, eye, (k) => info.getX(k) > 0);
    // Only a list of materials makes the blocks of a shape count.
    this.solid = new THREE.Mesh(model.cabin, [material(CABIN_VERTEX, CABIN_FRAGMENT)]);
    this.tablet = new THREE.Mesh(
      tabletShape(model.cabin),
      material(CABIN_VERTEX, CABIN_FRAGMENT, {
        uniforms: { ...uniforms, uScreen: this.tabletScreen },
      }),
    );
    this.glass = new THREE.Mesh(
      model.glass,
      material(PANE_VERTEX, PANE_FRAGMENT, {
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.drops = new THREE.Mesh(
      model.glass,
      material(PANE_VERTEX, PANE_RAIN_FRAGMENT, {
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.drops.frustumCulled = false;
    this.drops.matrixAutoUpdate = false;
    const inner = new THREE.Group();
    inner.position.copy(center).negate();
    inner.add(this.solid, this.tablet, this.glass);
    this.group.add(inner);
    const caster = new THREE.Mesh(
      model.cabin,
      material(CABIN_DEPTH, 'void main() {}', { colorWrite: false }),
    );
    this.tabletShade = new THREE.Mesh(this.tablet.geometry, caster.material);
    for (const m of [this.solid, this.glass, caster, this.tabletShade]) m.frustumCulled = false;
    this.shadowScene.add(caster, this.tabletShade, skin);
  }

  /** The cabin uses its own near plane when depth is not reversed. */
  /** Rain on the windows. `rain` is how hard it falls, `speed` that of the air, m/s. */
  wetPanes(rain: number, speed: number, dt: number): void {
    const p = this.pane.value;
    const wet = Math.min(1, rain * 1.3);
    p.x += (wet - p.x) * (1 - Math.exp(-dt / (wet > p.x ? 4 : 25)));
    if (p.x < 0.002) p.x = 0;
    // Standing still the drops run down; from about 15 m/s the air pushes them up and back.
    p.y = (p.y + dt * Math.min(0.55, -0.03 + 0.00016 * speed ** 2 + 0.002 * speed)) % 500;
    this.drops.visible = this.group.visible && (p.x > 0.003 || this.frost.value > 0.002);
    if (this.drops.visible) this.drops.matrixWorld.copy(this.glass.matrixWorld);
  }

  /** Changes the covering of the cabin. `wear` is how much it has been used, 0 to 1. */
  retrim(trim: CabinTrim, wear: number): void {
    this.trim.set(trim, wear);
  }

  /** Knobs for the lamps of the panel and of the radios, and the current that is left, 0 to 1. */
  dim(panel: number, inside: number, power: number): void {
    Object.assign(this.dimmed, { panel: panel * power, inside: inside * power, displays: power });
  }

  /** Pressure in the window of the altimeter, inches of mercury. */
  setPressure(inHg: number): void {
    if (Math.abs(inHg - this.setting) < 0.005) return;
    this.setting = inHg;
    this.patch('altitude', (c, cells) => drawSetting(c, cells, inHg));
  }

  /** Digits and lamps of a radio. Only what has changed is drawn again. */
  showRadio(name: string, state: RadioState): void {
    const text = JSON.stringify(state);
    if (this.shown.get(name) === text) return;
    this.shown.set(name, text);
    const face = this.model.prints.radios[name];
    if (face) this.patch(name, (c, cells) => drawRadio(c, cells[name]!, face, state));
  }

  /** Draws one cell of the printed picture anew. Sending all of it would take too long. */
  private patch(
    name: string,
    draw: (
      c: OffscreenCanvasRenderingContext2D,
      cells: Record<string, [number, number, number, number]>,
    ) => void,
  ): void {
    const cell = this.model.prints.cells[name];
    if (!cell) return;
    const [x, y, w, h] = cell;
    const canvas = new OffscreenCanvas(w, h);
    // Drawn by the processor, so that the chip does not have to stop for it.
    draw(canvas.getContext('2d', { willReadFrequently: true })!, { [name]: [0, 0, w, h] });
    const picture = new THREE.CanvasTexture(canvas);
    picture.flipY = false;
    picture.colorSpace = THREE.SRGBColorSpace;
    picture.generateMipmaps = false;
    this.patches.push({ picture, at: new THREE.Vector2(x, y) });
  }

  /** Sends what has been drawn since the last picture. */
  refresh(renderer: THREE.WebGLRenderer): void {
    for (const { picture, at } of this.patches.splice(0)) {
      renderer.copyTextureToTexture(picture, this.print, null, at);
      picture.dispose();
    }
  }

  setProjection(m: THREE.Matrix4): void {
    this.near.value.copy(m);
  }

  /** Moves pointers and yokes, and works out what shines in from each side. */
  update(): void {
    placeParts(this.model, this.faces, this.pose, this.parts);
    this.light();
    const { uAmbientUp, uAmbientDown, uSunColor, uSunDir } = this.shared;
    const q = this.group.quaternion;
    const sun = uSunDir.value;
    const ground = uSunColor.value.clone().multiplyScalar(Math.max(0, sun.y)).add(uAmbientUp.value);
    ground.multiply(new THREE.Vector3(0.13, 0.14, 0.11));
    ground.lerp(uAmbientDown.value, 0.4);
    // Eyes get used to the blue of the sky, inside more than out.
    const sky = uAmbientUp.value.clone();
    sky.lerp(new THREE.Vector3().setScalar((sky.x + sky.y + sky.z) / 3), 0.55);
    DIRECTIONS.forEach((d, k) => {
      const up = new THREE.Vector3(...d).applyQuaternion(q).y;
      // Half of the ground and half of the sky are seen straight ahead.
      const t = Math.max(0, Math.min(1, 0.5 + 0.8 * up));
      this.around.value[k]!.copy(ground).lerp(sky, t);
    });
    this.sunInside.value.copy(sun).applyQuaternion(q.clone().invert());
    const dark = Math.max(0, Math.min(1, (0.12 - this.shared.uTrueSun.value.y) / 0.16));
    const { flood, posts, inside } = this.lamps;
    const { dimmed } = this;
    this.lit.value
      .set(flood * dimmed.panel, posts * dimmed.panel, inside * dimmed.inside)
      .multiplyScalar(0.3 * dark);
    // Displays are dimmed at night.
    this.lamp.value.set((2.6 + (0.3 - 2.6) * dark) * dimmed.displays, 1.9 + (0.25 - 1.9) * dark);
  }

  /** Leaves out the parts of the cabin that the camera does not see. */
  leaveOut(camera: THREE.Camera): void {
    const m = new THREE.Matrix4().multiplyMatrices(this.near.value, camera.matrixWorldInverse);
    this.blocks.choose(m.multiply(this.solid.matrixWorld));
  }

  private light(): void {
    const { parts } = this.model;
    const mark = (name: string, v: number) => {
      const k = parts.indexOf(name);
      if (k >= 0) this.parts[k]!.elements[3] = v;
    };
    for (const m of this.parts) m.elements[3] = 0;
    for (const [part, v] of this.glow) mark(part, v);
    if (this.highVoltage > 0) mark('highVoltage', -this.highVoltage);
    if (this.answers > 0) mark('codeLamp', -this.answers);
    if (!this.yokesHidden) return;
    const units = this.onYoke ? (this.model.units[this.unit] ?? []) : [];
    for (const name of ['yokeLeft', 'yokeRight', ...units]) {
      const k = parts.indexOf(name);
      if (k >= 0) this.parts[k]!.elements.fill(0);
    }
  }

  /** Whether the cabin has a moving map. */
  get hasScreen(): boolean {
    return this.unit in this.model.screens;
  }

  /** Middle of the moving map and half of its height, or null while it is away. */
  screenPlace(): { at: THREE.Vector3; size: number } | null {
    const s = this.model.screens[this.unit];
    const place = s && this.parts[this.model.parts.indexOf(s.part)];
    if (!s || !place || place.elements[15] === 0) return null;
    const m = place.clone();
    m.elements[3] = 0;
    return { at: new THREE.Vector3(...s.at).applyMatrix4(m), size: s.size[1]! / 2 };
  }

  /** Middle of the tablet, half of its height, and how it is turned. */
  get tabletFace(): { at: THREE.Vector3; size: number; turn: number; steep: number } {
    const { at, size } = this.tabletAt;
    return { at: new THREE.Vector3(...at), size: size[1]! / 2, ...TABLET_FACE };
  }

  /** What lies in a direction from the eye; both in the axes of the world around the camera. */
  pick(eye: THREE.Vector3, way: THREE.Vector3): Found | null {
    const m = this.solid.matrixWorld.clone().invert();
    const from = eye.clone().applyMatrix4(m);
    const places = this.parts.map((p) => {
      const q = p.clone();
      q.elements[3] = 0;
      return q;
    });
    return this.picker.find(from, way.clone().transformDirection(m), places, !this.yokesHidden);
  }

  /** Whether the shape has this control; older files do not have all of them. */
  has(part: ControlPart): boolean {
    return this.picker.has(part);
  }

  /** Middle of a control, in the axes of the shape. */
  middle(part: ControlPart): THREE.Vector3 | null {
    return this.picker.middle(part);
  }

  /** Redraws the shadow when the sun has moved inside the cabin, or the yoke has. */
  updateShadow(renderer: THREE.WebGLRenderer): boolean {
    const sun = this.sunInside.value;
    const { roll, pitch } = this.pose.yoke;
    const pose = `${Math.round(roll * 40)},${Math.round(pitch * 40)},${this.yokesHidden}`;
    if (sun.angleTo(this.drawnFor.sun) < 0.006 && pose === this.drawnFor.pose) return false;
    this.drawnFor.sun.copy(sun);
    this.drawnFor.pose = pose;
    this.shadow.draw(renderer, this.shadowScene, sun);
    return true;
  }

  dispose(): void {
    this.shadow.dispose();
    for (const t of this.textures) t.dispose();
    this.solid.geometry.dispose();
    this.tablet.geometry.dispose();
    this.glass.geometry.dispose();
  }
}
