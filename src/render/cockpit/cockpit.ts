import * as THREE from 'three';
import type { Hinge } from '../aircraft/load.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { SunShadow } from '../sun-shadow.ts';
import { drawPrints, type PanelFaces, pointerAngle, type Prints, printSetting } from './dials.ts';
import { grainTexture } from './grain.ts';
import type { CockpitModel } from './load.ts';
import {
  CABIN_DEPTH,
  CABIN_FRAGMENT,
  CABIN_VERTEX,
  PANE_FRAGMENT,
  PANE_RAIN_FRAGMENT,
  PANE_VERTEX,
  PARTS,
} from './shaders.ts';

/** What the pilot sees move. Angles in rad, right and nose up positive. */
export interface CockpitPose {
  /** The yoke: turned to the right and pulled, -1 to 1. */
  yoke: { roll: number; pitch: number };
  airspeedKt: number;
  altitudeFt: number;
  climbFpm: number;
  heading: number;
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
  /** Where the flaps are, 0 to 1, and the trim, -1 to 1. */
  flaps: number;
  trim: number;
  /** Time of day on the clock, hours. */
  hour: number;
}

export const restingCockpit = (): CockpitPose => ({
  yoke: { roll: 0, pitch: 0 },
  airspeedKt: 0,
  altitudeFt: 0,
  climbFpm: 0,
  heading: 0,
  bank: 0,
  pitch: 0,
  turn: 0,
  slip: 0,
  manifoldInHg: 29.9,
  rpm: 0,
  exhaust: 0,
  throttle: 0,
  propeller: 1,
  cowlFlaps: 1,
  flapSwitch: 0,
  flaps: 0,
  trim: 0,
  hour: 12,
});

const DEG = Math.PI / 180;
/** Full turn of the yoke, and how far it comes out and goes in, m. */
const YOKE = { turn: 72 * DEG, out: 0.085, in: 0.06 };
/** How far each lever moves, m. */
const TRAVEL = { throttle: 0.068, propeller: 0.05, cowlFlaps: 0.08, flaps: 0.071 };
/** Turn of the trim wheel from one end to the other, rad. */
const TRIM_TURN = 5;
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
  for (const side of ['yokeLeft', 'yokeRight']) set(side, -p.yoke.roll * YOKE.turn, pull);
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
  // Pushed in is more power; the axes point out.
  set('throttle', 0, (1 - p.throttle) * TRAVEL.throttle);
  set('propeller', 0, (1 - p.propeller) * TRAVEL.propeller);
  set('cowlLever', 0, -p.cowlFlaps * TRAVEL.cowlFlaps);
  set('flapLever', 0, -p.flapSwitch * TRAVEL.flaps);
  set('flapNeedle', 0, -p.flaps * TRAVEL.flaps);
  set('trimWheel', (p.trim * TRIM_TURN) / 2);
  // The card stays where it is while the aircraft turns around it.
  set('compass', p.heading);
  set('clockHour', (-p.hour / 12) * 2 * Math.PI);
  set('clockMinute', -(p.hour % 1) * 2 * Math.PI);
  set('headingCard', p.heading);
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

/** The cabin around the pilot: one draw for everything solid, one for all glass. */
export class Cockpit {
  readonly group = new THREE.Group();
  readonly solid: THREE.Mesh;
  readonly glass: THREE.Mesh;
  /** Rain on the windows, drawn apart from the cabin. */
  readonly drops: THREE.Mesh;
  readonly pose = restingCockpit();
  readonly shadow: SunShadow;
  private readonly parts = Array.from({ length: PARTS }, () => new THREE.Matrix4());
  private readonly near = { value: new THREE.Matrix4() };
  private readonly around = { value: DIRECTIONS.map(() => new THREE.Vector3()) };
  private readonly sunInside = { value: new THREE.Vector3() };
  private readonly glow = { value: new THREE.Vector3() };
  private readonly pane = { value: new THREE.Vector2() };
  private readonly lamp = { value: 1 };
  private readonly shadowScene = new THREE.Scene();
  private readonly drawnFor = { sun: new THREE.Vector3(9, 9, 9), pose: '' };
  private readonly textures: THREE.Texture[];
  private readonly print: Prints;
  private setting = 29.92;

  constructor(
    private readonly shared: Shared,
    private readonly model: CockpitModel,
    private readonly faces: PanelFaces,
    /** Center of mass, in the axes of the shape. */
    center: THREE.Vector3,
    /** Throws shadows into the cabin as well: roof, wings and doors from outside. */
    skin: THREE.Object3D,
    reversed: boolean,
  ) {
    this.shadow = new SunShadow(1024, 1.15, new THREE.Vector3(-0.05, 0.05, 2.3), reversed);
    const [lightA, lightB, bounceA, bounceB] = model.light;
    const print = drawPrints(model.prints, faces);
    this.print = print;
    const grain = grainTexture(4);
    this.textures = [...model.light, print, grain];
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
      uGlow: this.glow,
      uLamp: this.lamp,
      uTime: shared.uTime,
      uPane: this.pane,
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
    this.solid = new THREE.Mesh(model.cabin, material(CABIN_VERTEX, CABIN_FRAGMENT));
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
    inner.add(this.solid, this.glass);
    this.group.add(inner);
    const caster = new THREE.Mesh(
      model.cabin,
      material(CABIN_DEPTH, 'void main() {}', { colorWrite: false }),
    );
    for (const m of [this.solid, this.glass, caster]) m.frustumCulled = false;
    this.shadowScene.add(caster, skin);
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
    this.drops.visible = this.group.visible && p.x > 0.003;
    if (this.drops.visible) this.drops.matrixWorld.copy(this.glass.matrixWorld);
  }

  /** Pressure in the window of the altimeter, inches of mercury. */
  setPressure(inHg: number): void {
    if (Math.abs(inHg - this.setting) < 0.005) return;
    this.setting = inHg;
    printSetting(this.model.prints, this.print, inHg);
  }

  setProjection(m: THREE.Matrix4): void {
    this.near.value.copy(m);
  }

  /** Moves pointers and yokes, and works out what shines in from each side. */
  update(): void {
    placeParts(this.model, this.faces, this.pose, this.parts);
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
    this.glow.value.set(1, 0.62, 0.36).multiplyScalar(0.16 * dark);
    // Displays are dimmed at night.
    this.lamp.value = 2.6 + (0.3 - 2.6) * dark;
  }

  /** Redraws the shadow when the sun has moved inside the cabin, or the yoke has. */
  updateShadow(renderer: THREE.WebGLRenderer): boolean {
    const sun = this.sunInside.value;
    const { roll, pitch } = this.pose.yoke;
    const pose = `${Math.round(roll * 40)},${Math.round(pitch * 40)}`;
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
    this.glass.geometry.dispose();
  }
}
