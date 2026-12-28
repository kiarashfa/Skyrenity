import * as THREE from 'three';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { SunShadow } from '../sun-shadow.ts';
import type { ExteriorModel } from './load.ts';
import { drawPaint, type PaintScheme, type SheetLines } from './paint.ts';
import {
  DEPTH_VERTEX,
  DISC_FRAGMENT,
  DISC_VERTEX,
  GLASS_FRAGMENT,
  GLASS_VERTEX,
  PARTS,
  SKIN_FRAGMENT,
  SKIN_VERTEX,
} from './shaders.ts';

/** Where the moving parts stand. Angles in rad, rear edge down or right positive. */
export interface AircraftPose {
  aileronLeft: number;
  aileronRight: number;
  flaps: number;
  tailplane: number;
  rudder: number;
  /** Nose wheel, right positive. */
  steer: number;
  /** Turned so far, clockwise for the pilot, and how fast it turns, rad/s. */
  propeller: { angle: number; speed: number };
  /** How far each wheel is pushed up, m, and how far it has rolled, rad: nose, left, right. */
  wheels: { up: number; rolled: number }[];
  /** Brightness of the position lights and the beacon. */
  lamps: { position: number; beacon: number };
}

export const restingPose = (): AircraftPose => ({
  aileronLeft: 0,
  aileronRight: 0,
  flaps: 0,
  tailplane: 0,
  rudder: 0,
  steer: 0,
  propeller: { angle: 0, speed: 0 },
  wheels: [0, 1, 2].map(() => ({ up: 0, rolled: 0 })),
  lamps: { position: 0.6, beacon: 0 },
});

/** The shutter stays open for this long, s. */
const SHUTTER = 1 / 100;
/** From this arc on, rad, the swept disk replaces the blades. */
const BLUR_FROM = 0.3;
/** The tab on the tailplane moves the same way, and further. */
const TAB_SHARE = 0.6;
/** How far the wheel stands out from the hinge of its leg, m. */
const LEG = 0.99;

const TIP = 0.9652;

/** The aircraft as seen from outside. It is drawn with three calls: skin, glass and propeller. */
export class Exterior {
  readonly group = new THREE.Group();
  readonly skin: THREE.Mesh;
  readonly glass: THREE.Mesh;
  readonly disc: THREE.Mesh;
  readonly shadow: SunShadow;
  /** The skin as something that only throws shadows. */
  readonly caster: () => THREE.Mesh;
  readonly pose = restingPose();
  private readonly parts = Array.from({ length: PARTS }, () => new THREE.Matrix4());
  private readonly inside = { value: 0 };
  private readonly spin = { value: new THREE.Vector3(0, 1, TIP) };
  private readonly lamps = { value: new THREE.Vector2() };
  private readonly colors = {
    uBase: { value: new THREE.Color() },
    uSecond: { value: new THREE.Color() },
    uThird: { value: new THREE.Color() },
    uPaint: { value: null as THREE.Texture | null },
  };
  private readonly shadowScene = new THREE.Scene();
  private readonly drawnFor = { sun: new THREE.Vector3(9, 9, 9), pose: '' };

  constructor(
    private readonly shared: Shared,
    private readonly model: ExteriorModel,
    private readonly lines: SheetLines,
    /** Center of mass, in the axes of the shape. */
    center: THREE.Vector3,
    reversed: boolean,
  ) {
    this.shadow = new SunShadow(1024, 6.2, new THREE.Vector3(0, 0.1, 4.2), reversed);
    const part = { value: this.parts };
    const light = {
      ...pick(shared, 'uSky', 'uGray', ...SHADOW_KEYS, ...LIGHT_KEYS),
      uSunColor: shared.uSunHere,
    };
    const program = (
      vertexShader: string,
      fragmentShader: string,
      uniforms: Record<string, THREE.IUniform>,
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
    const blended: THREE.ShaderMaterialParameters = {
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    };
    this.skin = new THREE.Mesh(
      model.skin,
      program(
        SKIN_VERTEX,
        SKIN_FRAGMENT,
        {
          ...light,
          ...this.colors,
          uNoise: shared.uNoise,
          uPart: part,
          uSunView: this.shadow.matrix,
          uShadow: { value: this.shadow.depth },
          uShade: { value: model.shade },
          uInside: this.inside,
          uLamps: this.lamps,
        },
        { side: THREE.FrontSide },
      ),
    );
    this.glass = new THREE.Mesh(model.glass, program(GLASS_VERTEX, GLASS_FRAGMENT, light, blended));
    this.disc = new THREE.Mesh(
      new THREE.CircleGeometry(TIP, 64),
      program(
        DISC_VERTEX,
        DISC_FRAGMENT,
        { ...pick(shared, ...LIGHT_KEYS), uSunColor: shared.uSunHere, uSpin: this.spin },
        blended,
      ),
    );
    this.disc.position.copy(model.hinges['blades']!.at);
    const inner = new THREE.Group();
    inner.position.copy(center).negate();
    inner.add(this.skin, this.glass, this.disc);
    this.group.add(inner);
    for (const m of [this.skin, this.glass, this.disc]) m.frustumCulled = false;

    const depth = program(DEPTH_VERTEX, 'void main() {}', { uPart: part }, { colorWrite: false });
    this.caster = () => {
      const m = new THREE.Mesh(model.skin, depth);
      m.frustumCulled = false;
      return m;
    };
    this.shadowScene.add(this.caster());
  }

  repaint(scheme: PaintScheme): void {
    const { colors } = this;
    // Color turns the usual screen values into linear light.
    colors.uBase.value.set(scheme.colors.base);
    colors.uSecond.value.set(scheme.colors.second);
    colors.uThird.value.set(scheme.colors.third);
    colors.uPaint.value?.dispose();
    colors.uPaint.value = drawPaint(scheme, this.lines);
  }

  /** Moves the parts to their places. */
  update(inside: boolean): void {
    const { pose: p, parts, model } = this;
    const turn = (name: string, angle: number, before?: THREE.Matrix4): THREE.Matrix4 => {
      const k = model.parts.indexOf(name);
      const { at, axis } = model.hinges[name]!;
      const m = parts[k]!.makeRotationAxis(axis, angle);
      // Turning about a point: there and back again.
      const v = at.clone().applyMatrix4(m);
      m.setPosition(at.x - v.x, at.y - v.y, at.z - v.z);
      return before ? m.premultiply(before) : m;
    };
    turn('flapLeft', p.flaps);
    turn('flapRight', p.flaps);
    turn('aileronLeft', p.aileronLeft);
    turn('aileronRight', p.aileronRight);
    turn('tab', p.tailplane * TAB_SHARE, turn('tailplane', p.tailplane));
    turn('rudder', p.rudder);
    turn('spinner', p.propeller.angle);
    const swept = p.propeller.speed * SHUTTER;
    turn('blades', p.propeller.angle);
    const blurred = swept > BLUR_FROM;
    if (blurred) parts[model.parts.indexOf('blades')]!.makeScale(0, 0, 0);
    this.disc.visible = blurred;
    // The blades of the shape lie level, a quarter turn from the top.
    this.spin.value.set(p.propeller.angle + Math.PI / 2, Math.max(swept, 1e-3), TIP);

    const [nose, left, right] = p.wheels as [
      AircraftPose['wheels'][0],
      AircraftPose['wheels'][0],
      AircraftPose['wheels'][0],
    ];
    const strut = turn('noseStrut', -p.steer);
    strut.elements[13]! += nose.up;
    turn('noseWheel', -nose.rolled, strut);
    turn('wheelLeft', -left.rolled, turn('gearLeft', -left.up / LEG));
    turn('wheelRight', -right.rolled, turn('gearRight', right.up / LEG));
    this.lamps.value.set(p.lamps.position, p.lamps.beacon);
    this.inside.value = inside ? 1 : 0;
    this.glass.visible = !inside;
  }

  /** Redraws the shadow when the sun or a part has moved. */
  updateShadow(renderer: THREE.WebGLRenderer): void {
    const back = this.group.quaternion.clone().invert();
    const sun = this.shared.uSunDir.value.clone().applyQuaternion(back);
    const p = this.pose;
    const slow = p.propeller.speed * SHUTTER < BLUR_FROM ? p.propeller.angle : 0;
    const pose = [
      p.aileronRight,
      p.flaps,
      p.tailplane,
      p.rudder,
      slow,
      ...p.wheels.map((w) => w.up),
    ]
      .map((v) => Math.round(v * 200))
      .join();
    if (sun.angleTo(this.drawnFor.sun) < 0.002 && pose === this.drawnFor.pose) return;
    this.drawnFor.sun.copy(sun);
    this.drawnFor.pose = pose;
    this.shadow.draw(renderer, this.shadowScene, sun);
  }

  dispose(): void {
    this.shadow.dispose();
    this.colors.uPaint.value?.dispose();
    this.model.shade.dispose();
    for (const m of [this.skin, this.glass, this.disc]) m.geometry.dispose();
  }
}
