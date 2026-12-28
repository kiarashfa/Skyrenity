import * as THREE from 'three';
import { SPARK_FRAGMENT } from '../lamps/spark.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { SunShadow } from '../sun-shadow.ts';
import type { ExteriorModel } from './load.ts';
import { drawPaint, type PaintScheme, type SheetLines } from './paint.ts';
import {
  CRAFT_LAMP_VERTEX,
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
  /** Brightness of the position lights, of the red beacon and of the white flashes; landing light on or off. */
  lamps: { position: number; beacon: number; strobe: number; landing: number };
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
  lamps: { position: 0.6, beacon: 0, strobe: 0, landing: 0 },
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
  /** Position lights, beacon, flashes and landing light, as they shine around. */
  private readonly seen = { value: 1 };
  private readonly shining = { value: new THREE.Vector4() };
  /** The glow around its lamps, seen from outside. */
  readonly glow: THREE.Points;
  /** Height above the ground, m. */
  readonly over = { value: 100 };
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
          uLampSeen: this.seen,
          uOver: this.over,
          ...pick(shared, 'uLampMap', 'uLampAt', 'uLampSize', 'uLampLayer', 'uLampPower'),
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
    this.glow = new THREE.Points(
      lampShape(model.skin),
      program(
        CRAFT_LAMP_VERTEX,
        SPARK_FRAGMENT,
        { ...pick(shared, 'uSpark'), uShining: this.shining },
        {
          ...blended,
          blendDst: THREE.OneFactor,
        },
      ),
    );
    this.glow.frustumCulled = false;
    this.disc.position.copy(model.hinges['blades']!.at);
    const inner = new THREE.Group();
    inner.position.copy(center).negate();
    inner.add(this.skin, this.glass, this.disc, this.glow);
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
    // In the sun a lamp of an aircraft hardly shows.
    this.seen.value = 0.25 + 0.75 * this.shared.uNight.value;
    this.lamps.value.set(p.lamps.position, p.lamps.beacon);
    this.shining.value.set(p.lamps.position, p.lamps.beacon / 5, p.lamps.strobe, p.lamps.landing);
    this.glow.visible = !inside;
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

/** Finds the lamps in the shape and puts a point of light just outside of each; white flashes sit at the tips. */
function lampShape(skin: THREE.BufferGeometry): THREE.BufferGeometry {
  const [place, info] = [skin.getAttribute('position'), skin.getAttribute('aInfo')];
  const found: { kind: number; at: THREE.Vector3; n: number }[] = [];
  const v = new THREE.Vector3();
  for (let k = 0; k < (info?.count ?? 0); k++) {
    // As the shape numbers them: 4 red, 5 green, 6 white, 7 beacon.
    const kind = Math.round(info.getY(k)) - 4;
    if (kind < 0 || kind > 3) continue;
    v.fromBufferAttribute(place, k);
    let f = found.find(
      (o) => o.kind === kind && o.at.clone().divideScalar(o.n).distanceTo(v) < 0.4,
    );
    if (!f) found.push((f = { kind, at: new THREE.Vector3(), n: 0 }));
    f.at.add(v);
    f.n++;
  }
  const [places, kinds]: [number[], number[]] = [[], []];
  const add = (kind: number, x: number, y: number, z: number) => {
    places.push(x, y, z);
    kinds.push(kind);
  };
  for (const { kind, at, n } of found) {
    at.divideScalar(n);
    const side = Math.sign(at.x);
    if (kind < 2) {
      // Only those at the tips of the wings.
      if (Math.abs(at.x) < 4 || kinds.includes(kind)) continue;
      add(kind, at.x + side * 0.06, at.y, at.z - 0.04);
      add(4, at.x + side * 0.05, at.y + 0.02, at.z + 0.12);
    } else if (kind === 2) add(2, at.x, at.y, at.z + 0.08);
    else add(3, at.x, at.y + 0.08, at.z);
  }
  add(5, 0, -0.3, 0.15);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  return g;
}
