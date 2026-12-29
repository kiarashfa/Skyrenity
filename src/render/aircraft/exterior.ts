import * as THREE from 'three';
import { SPARK_FRAGMENT } from '../lamps/spark.ts';
import { LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { SunShadow } from '../sun-shadow.ts';
import { type CabinTrim, TrimUniforms } from '../cockpit/trim.ts';
import { FittingPicker, type Fittings } from './fittings.ts';
import type { ExteriorModel } from './load.ts';
import { People } from './people.ts';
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
  SPOTS,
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
  /** Cowl flaps open, 0 to 1. */
  cowlFlaps: number;
  /** Where pilot and co-pilot look, right positive. */
  heads: [number, number];
  /** Brightness of the position lights, of the red beacon and of the white flashes; landing and taxi light, and the panel. */
  lamps: {
    position: number;
    beacon: number;
    strobe: number;
    landing: number;
    taxi: number;
    panel: number;
    /** The moving map is on. */
    map: number;
  };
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
  cowlFlaps: 0,
  heads: [0, 0],
  lamps: { position: 0.6, beacon: 0, strobe: 0, landing: 0, taxi: 0, panel: 0, map: 0 },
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
/** How far the cowl flaps open, rad. */
const COWL = 0.27;

/** Moves the parts of a shape to where a pose has them. */
export function placeParts(model: ExteriorModel, p: AircraftPose, parts: THREE.Matrix4[]): void {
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
  if ('cowlFlapLeft' in model.hinges) {
    turn('cowlFlapLeft', p.cowlFlaps * COWL);
    turn('cowlFlapRight', p.cowlFlaps * COWL);
  }
  turn('spinner', p.propeller.angle);
  turn('blades', p.propeller.angle);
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
}

/** The aircraft as seen from outside. It is drawn with three calls: skin, glass and propeller. */
export class Exterior {
  readonly group = new THREE.Group();
  readonly skin: THREE.Mesh;
  readonly glass: THREE.Mesh;
  readonly disc: THREE.Mesh;
  readonly shadow: SunShadow;
  /** Those who sit in front. */
  readonly people: People;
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
  private readonly more = { value: new THREE.Vector4() };
  private readonly mapLit = { value: 0 };
  private readonly spots = { value: Array.from({ length: SPOTS }, () => new THREE.Vector4()) };
  private readonly trim = new TrimUniforms();
  private readonly fittings: FittingPicker;
  /** Corners of the skin that are drawn from the seat. */
  private near: number;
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
  /** The same points as the skin, all of them, for its shadow and its ghost. */
  readonly shape = new THREE.BufferGeometry();
  private readonly shadowScene = new THREE.Scene();
  private readonly drawnFor = { sun: new THREE.Vector3(9, 9, 9), pose: '' };

  constructor(
    private readonly shared: Shared,
    readonly model: ExteriorModel,
    private readonly lines: SheetLines,
    /** Center of mass, in the axes of the shape. */
    readonly center: THREE.Vector3,
    reversed: boolean,
  ) {
    this.shadow = new SunShadow(1024, 6.2, new THREE.Vector3(0, 0.1, 4.2), reversed);
    const part = { value: this.parts };
    this.fittings = new FittingPicker(model.skin, model.fittings, model.inside);
    this.near = model.inside;
    const lamps = findLamps(model.skin);
    lamps.forEach((at, k) => {
      if (at) this.spots.value[k]!.set(at.x, at.y, at.z, 0);
    });
    // The skin is left out from the seat, but its shadow falls into the cabin.
    const shade = this.shape;
    for (const [name, a] of Object.entries(model.skin.attributes)) shade.setAttribute(name, a);
    shade.setIndex(model.skin.getIndex());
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
    this.people = new People({
      ...light,
      ...pick(shared, 'uLampMap', 'uLampAt', 'uLampSize', 'uLampLayer', 'uLampPower'),
      uSunView: this.shadow.matrix,
      uShadow: { value: this.shadow.depth },
      uOver: this.over,
    });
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
          uCabinSkin: { value: model.parts.indexOf('cabinSkin') },
          uMore: this.more,
          uMapLit: this.mapLit,
          uSpot: this.spots,
          uSpotColor: { value: SPOT_COLORS },
          uTrim: this.trim.uTrim,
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
      lampShape(lamps, bulbs(model.skin)),
      program(
        CRAFT_LAMP_VERTEX,
        SPARK_FRAGMENT,
        { ...pick(shared, 'uSpark'), uShining: this.shining, uMore: this.more },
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
    inner.add(this.skin, this.people.group, this.glass, this.disc, this.glow);
    this.group.add(inner);
    for (const m of [this.skin, this.glass, this.disc]) m.frustumCulled = false;

    const depth = program(DEPTH_VERTEX, 'void main() {}', { uPart: part }, { colorWrite: false });
    this.caster = () => {
      const m = new THREE.Mesh(shade, depth);
      m.frustumCulled = false;
      return m;
    };
    this.shadowScene.add(this.caster());
  }

  /** Covers the cabin as it is seen through the windows, with the same trim as from the seat. */
  retrim(trim: CabinTrim): void {
    this.trim.set(trim, 0);
  }

  /** Changes antennas, wheel fairings and what else can be chosen on the outside. */
  refit(chosen: Fittings): void {
    this.near = this.fittings.choose(chosen);
    this.shape.setIndex(this.model.skin.getIndex());
    this.drawnFor.pose = '';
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
    placeParts(model, p, parts);
    const swept = p.propeller.speed * SHUTTER;
    const blurred = swept > BLUR_FROM;
    if (blurred) parts[model.parts.indexOf('blades')]!.makeScale(0, 0, 0);
    this.disc.visible = blurred;
    // The blades of the shape lie level, a quarter turn from the top.
    this.spin.value.set(p.propeller.angle + Math.PI / 2, Math.max(swept, 1e-3), TIP);
    // In the sun a lamp of an aircraft hardly shows.
    this.seen.value = 0.25 + 0.75 * this.shared.uNight.value;
    this.lamps.value.set(p.lamps.position, p.lamps.beacon);
    this.shining.value.set(p.lamps.position, p.lamps.beacon / 5, p.lamps.strobe, p.lamps.landing);
    this.more.value.set(p.lamps.strobe, p.lamps.landing, p.lamps.taxi, p.lamps.panel);
    const night = this.shared.uNight.value;
    // It is dimmed at night, like the one in the cabin.
    this.mapLit.value = p.lamps.map * (1.3 - 1.0 * night);
    const { position, beacon, strobe } = p.lamps;
    [position, position, position, beacon / 5, strobe, strobe].forEach((v, k) => {
      this.spots.value[k]!.w = v * night * SPOT_POWER[k]!;
    });
    this.people.update(p.heads, p.lamps.panel, inside);
    this.model.skin.setDrawRange(0, inside ? this.near : Infinity);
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
      p.cowlFlaps,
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
    this.people.dispose();
    this.colors.uPaint.value?.dispose();
    this.model.shade.dispose();
    for (const m of [this.skin, this.glass, this.disc]) m.geometry.dispose();
  }
}

/** Colors of the lamps that shine on the skin, and how strongly: tips, tail, beacon, flashes. */
const SPOT_COLORS = [
  new THREE.Color(1, 0.05, 0.02),
  new THREE.Color(0.05, 1, 0.35),
  new THREE.Color(1, 0.94, 0.84),
  new THREE.Color(1, 0.06, 0.03),
  new THREE.Color(1, 1, 1),
  new THREE.Color(1, 1, 1),
];
const SPOT_POWER = [0.03, 0.03, 0.02, 0.12, 0.6, 0.6];

/** Middle of all points of one kind that lie together. */
function places(skin: THREE.BufferGeometry, kind: number): { at: THREE.Vector3; n: number }[] {
  const [place, info] = [skin.getAttribute('position'), skin.getAttribute('aInfo')];
  const found: { at: THREE.Vector3; n: number }[] = [];
  const v = new THREE.Vector3();
  for (let k = 0; k < (info?.count ?? 0); k++) {
    if (Math.round(info.getY(k)) !== kind) continue;
    v.fromBufferAttribute(place, k);
    let f = found.find((o) => o.at.clone().divideScalar(o.n).distanceTo(v) < 0.4);
    if (!f) found.push((f = { at: new THREE.Vector3(), n: 0 }));
    f.at.add(v);
    f.n++;
  }
  for (const f of found) f.at.divideScalar(f.n);
  return found;
}

/** Red and green tip, white tail, beacon, left and right flash. The shape numbers its lamps from 4 on. */
function findLamps(skin: THREE.BufferGeometry): (THREE.Vector3 | null)[] {
  const tip = (kind: number) => places(skin, kind).find((f) => Math.abs(f.at.x) > 4)?.at ?? null;
  const one = (kind: number) => places(skin, kind)[0]?.at ?? null;
  const [red, green, tail, beacon] = [tip(4), tip(5), one(6), one(7)];
  const flashes = places(skin, 11).map((f) => f.at);
  const beside = (at: THREE.Vector3 | null) =>
    at && new THREE.Vector3(at.x + Math.sign(at.x) * 0.05, at.y + 0.02, at.z + 0.12);
  const flash = (side: number) => {
    const at = flashes.find((f) => Math.sign(f.x) === side);
    return at ? new THREE.Vector3(at.x + side * 0.03, at.y, at.z) : beside(side < 0 ? red : green);
  };
  return [
    red && new THREE.Vector3(red.x - 0.03, red.y, red.z - 0.02),
    green && new THREE.Vector3(green.x + 0.03, green.y, green.z - 0.02),
    tail && new THREE.Vector3(tail.x, tail.y, tail.z + 0.06),
    beacon && new THREE.Vector3(beacon.x, beacon.y + 0.05, beacon.z),
    flash(-1),
    flash(1),
  ];
}

/** Landing and taxi light in the nose. */
function bulbs(skin: THREE.BufferGeometry): THREE.Vector3[] {
  const own = [9, 10].map((kind) => places(skin, kind)[0]?.at);
  return own.map((at, k) =>
    at ? new THREE.Vector3(at.x, at.y, at.z - 0.13) : new THREE.Vector3(k * 0.05, -0.3, 0.15),
  );
}

/** A point of light for each lamp: 0 red, 1 green, 2 tail, 3 beacon, 4 flash, 5 landing light, 6 taxi light. */
function lampShape(lamps: (THREE.Vector3 | null)[], nose: THREE.Vector3[]): THREE.BufferGeometry {
  const list = [...lamps, ...nose].flatMap((at, k) =>
    at ? [{ at, kind: k > 4 ? k - 1 : k }] : [],
  );
  const g = new THREE.BufferGeometry();
  const spots = list.flatMap(({ at }) => [at.x, at.y, at.z]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  const kinds = list.map((l) => l.kind);
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  return g;
}
