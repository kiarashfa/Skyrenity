import * as THREE from 'three';
import type { Hinge } from '../aircraft/load.ts';
import type { ScreenPlace } from './load.ts';
import type { PanelPlaces } from './panel-light.ts';

const DEG = Math.PI / 180;

/** How a part moves with its value: an angle, clockwise for the pilot, and a way out of the panel. */
interface Move {
  turn?: (v: number) => number;
  out?: (v: number) => number;
}
const rocker: Move = { turn: (v) => (v - 0.5) * 0.38 };
const pull = (way: number): Move => ({ out: (v) => v * way });
const dial: Move = { turn: (v) => (v - 0.5) * 270 * DEG };
const free: Move = { turn: (v) => v };
/** A knob with a few places that lie around it like those printed on its face. */
const places = (count: number): Move => ({ turn: (v) => (v / (count - 1) - 0.5) * 150 * DEG });
const key = pull(-0.0014);
const popper: Move = { out: (v) => (1 - v) * 0.0052 };
/** Places of the key: off, right, left, both, start. */
export const KEY_TURNS = [-60, -30, 0, 30, 58];

/** Everything that a hand can move besides throttle, propeller, flaps, cowl flaps and trim. */
export const MOVES = {
  alternator: rocker,
  battery: rocker,
  fuelPump: rocker,
  pitotHeat: rocker,
  navLights: rocker,
  beacon: rocker,
  strobes: rocker,
  taxiLight: rocker,
  landingLight: rocker,
  ignition: { turn: (v) => between(KEY_TURNS, v) * DEG },
  primer: pull(0.034),
  panelLights: dial,
  radioLights: dial,
  alternateStatic: pull(0.012),
  carbHeat: pull(0.042),
  // Pushed in is rich.
  mixtureLever: { out: (v) => (1 - v) * 0.05 },
  defrost: pull(0.03),
  cabinHeat: pull(0.03),
  fuelShutoff: pull(0.026),
  parkingBrake: pull(0.055),
  altimeterKnob: free,
  headingKnob: free,
  rudderTrim: free,
  // Forward is both, seen from above.
  fuelSelector: { turn: (v) => v * 90 * DEG },
  courseKnob1: free,
  courseKnob2: free,
  markKnob: free,
  com1Mhz: free,
  com1Khz: free,
  nav1Mhz: free,
  nav1Khz: free,
  com2Mhz: free,
  com2Khz: free,
  nav2Mhz: free,
  nav2Khz: free,
  dmeSwitch: places(3),
  codeMode: places(4),
  code1: free,
  code2: free,
  code3: free,
  code4: free,
  codeIdent: key,
  pilotOn: { turn: (v) => (v - 0.5) * 0.64 },
  pilotHeading: key,
  pilotNav: key,
  pilotApproach: key,
  pilotBack: key,
  pilotAltitude: key,
  pilotTurn: { turn: (v) => v * 70 * DEG },
  pilotNose: free,
  gpsKeyNear: key,
  gpsKeyDirect: key,
  gpsKeyPlan: key,
  gpsKeyIn: key,
  gpsKeyOut: key,
  // Pushed in they feed their circuit.
  breakerAlternator: popper,
  breakerField: popper,
  breakerFuelPump: popper,
  breakerFlaps: popper,
  breakerBeacon: popper,
  breakerInstruments: popper,
  breakerNavLights: popper,
  breakerLanding: popper,
  breakerStrobes: popper,
  breakerTurn: popper,
  breakerPitotHeat: popper,
  breakerLighter: popper,
  breakerAudio: popper,
  breakerAutopilot: popper,
  breakerRadio1: popper,
  breakerRadio2: popper,
  breakerRadio3: popper,
  breakerRadio4: popper,
  breakerRadio5: popper,
} satisfies Record<string, Move>;

export type MovedPart = keyof typeof MOVES;
/** Parts that a hand can take. */
export type ControlPart =
  MovedPart | 'throttle' | 'propeller' | 'cowlLever' | 'flapLever' | 'trimWheel';
export const LEVERS = ['throttle', 'propeller', 'cowlLever', 'flapLever', 'trimWheel'] as const;
export const CONTROL_PARTS = [...(Object.keys(MOVES) as MovedPart[]), ...LEVERS];

function between(steps: readonly number[], v: number): number {
  const k = Math.max(0, Math.min(steps.length - 2, Math.floor(v)));
  return steps[k]! + (steps[k + 1]! - steps[k]!) * (v - k);
}

/** Angle and way of a part for its value. The axes point at the pilot, so clockwise is negative. */
export function moveOf(part: MovedPart, value: number): { angle: number; out: number } {
  const move: Move = MOVES[part];
  return { angle: -(move.turn?.(value) ?? 0), out: move.out?.(value) ?? 0 };
}

export type Found =
  | { kind: 'control'; part: ControlPart }
  | { kind: 'yoke' }
  /** A map: shares from its upper left corner, its middle and half of its height. */
  | { kind: 'screen'; unit: ScreenUnit; x: number; y: number; at: THREE.Vector3; size: number }
  /** A gauge or a radio: its middle and half of its height. */
  | { kind: 'gauge'; name: string; at: THREE.Vector3; size: number };

/** The GPS and the tablet. */
export type ScreenUnit = 'gps' | 'tablet';

/** Lowest height and distance at which something counts as part of the panel, m. */
const PANEL_Z = 1.915;
const YOKES = ['yokeLeft', 'yokeRight'];
/** Keys beside the screen of the portable map. */
export const GPS_KEYS = CONTROL_PARTS.filter((p) => p.startsWith('gpsKey'));

/** Finds what lies under the mouse. Boxes around the parts are enough, and forgiving for the hand. */
export class Picker {
  private readonly boxes = new Map<string, THREE.Box3>();
  private readonly ray = new THREE.Ray();
  private readonly turned = new THREE.Matrix4();
  private readonly spot = new THREE.Vector3();

  constructor(
    shape: THREE.BufferGeometry,
    private readonly names: readonly string[],
    private readonly hinges: Record<string, Hinge>,
    private readonly places: PanelPlaces,
    private readonly screens: Partial<Record<ScreenUnit, ScreenPlace>> = {},
  ) {
    const [place, info] = [shape.getAttribute('position'), shape.getAttribute('aInfo')];
    const v = new THREE.Vector3();
    for (let i = 0; i < place.count; i++) {
      const name = names[info.getX(i)];
      if (!name || !(YOKES.includes(name) || name in MOVES || LEVERS.includes(name as never)))
        continue;
      let box = this.boxes.get(name);
      if (!box) this.boxes.set(name, (box = new THREE.Box3()));
      box.expandByPoint(v.fromBufferAttribute(place, i));
    }
    for (const [name, box] of this.boxes) {
      // Rods go on behind the panel, where no hand reaches.
      if (box.max.z > PANEL_Z) box.min.z = Math.max(box.min.z, PANEL_Z);
      // Breakers stand close together, and a click between them looks closer.
      const tight = name === 'trimWheel' || YOKES.includes(name);
      box.expandByScalar(tight ? 0.001 : name.startsWith('breaker') ? 0.0024 : 0.0035);
    }
  }

  /** Middle of a control, in the axes of the shape. */
  middle(part: string): THREE.Vector3 | null {
    return this.boxes.get(part)?.getCenter(new THREE.Vector3()) ?? null;
  }

  has(part: string): boolean {
    return this.boxes.has(part) && part in this.hinges;
  }

  /** `from` and `way` in the axes of the shape; `parts` are the places of the parts now. */
  find(
    from: THREE.Vector3,
    way: THREE.Vector3,
    parts: readonly THREE.Matrix4[],
    yokes: boolean,
  ): Found | null {
    // The GPS on the yoke may stand before the tablet.
    const map = this.onScreen('gps', from, way, parts) ?? this.onScreen('tablet', from, way, parts);
    let best = Infinity;
    let found: ControlPart | null = null;
    // What lies behind the map cannot be reached through it.
    const keys = map ? (map.unit === 'gps' ? GPS_KEYS : []) : CONTROL_PARTS;
    for (const part of keys) {
      const off = this.miss(part, from, way, parts);
      if (off < best) [best, found] = [off, part];
    }
    if (found) return { kind: 'control', part: found };
    if (map) return map;
    if (yokes && YOKES.some((y) => this.miss(y, from, way, parts) < Infinity)) {
      return { kind: 'yoke' };
    }
    return this.gauge(from, way);
  }

  /** Whether the ray meets the case of a map, and where on its screen. */
  private onScreen(
    unit: ScreenUnit,
    from: THREE.Vector3,
    way: THREE.Vector3,
    parts: readonly THREE.Matrix4[],
  ): Extract<Found, { kind: 'screen' }> | null {
    const screen = this.screens[unit];
    const place = screen && parts[this.names.indexOf(screen.part)];
    if (!screen || !place || place.elements[15] === 0) return null;
    const turned = (v: number[]) => new THREE.Vector3(...v).transformDirection(place);
    const [right, up] = [turned(screen.right), turned(screen.up)];
    const at = new THREE.Vector3(...screen.at).applyMatrix4(place);
    const out = right.clone().cross(up);
    const toward = way.dot(out);
    if (toward > -0.05) return null;
    const t = at.clone().sub(from).dot(out) / toward;
    const spot = from.clone().addScaledVector(way, t).sub(at);
    const [x, y] = [spot.dot(right), spot.dot(up)];
    const [w, h] = screen.size as [number, number];
    // The case of the portable one reaches farther to the right, where its keys are.
    const [wide, high] = screen.body as [number, number];
    if (x < -w / 2 - 0.006 || x > wide - w / 2 || Math.abs(y) > high / 2) return null;
    return { kind: 'screen', unit, x: x / w + 0.5, y: 0.5 - y / h, at, size: h / 2 };
  }

  /** How far the ray passes from the middle of a part, against its size; endless when it misses. */
  private miss(
    part: string,
    from: THREE.Vector3,
    way: THREE.Vector3,
    parts: readonly THREE.Matrix4[],
  ): number {
    const box = this.boxes.get(part);
    const place = parts[this.names.indexOf(part)];
    if (!box || !place || place.elements[15] === 0) return Infinity;
    const { ray, turned, spot } = this;
    turned.copy(place).invert();
    ray.origin.copy(from).applyMatrix4(turned);
    ray.direction.copy(way).transformDirection(turned);
    if (!ray.intersectBox(box, spot)) return Infinity;
    const size = box.max.distanceTo(box.min) / 2;
    return ray.distanceToPoint(box.getCenter(spot)) / size;
  }

  private gauge(from: THREE.Vector3, way: THREE.Vector3): Found | null {
    if (way.z > -0.05) return null;
    const t = (1.925 - from.z) / way.z;
    const [x, y] = [from.x + way.x * t, from.y + way.y * t];
    const at = (a: number, b: number) => new THREE.Vector3(a, b, 1.924 - b * 0.031);
    for (const [name, [gx, gy, r]] of Object.entries(this.places.gauges)) {
      if (Math.hypot(x - gx, y - gy) < r * 1.15)
        return { kind: 'gauge', name, at: at(gx, gy), size: r };
    }
    for (const [name, [bx, by, w, h]] of Object.entries(this.places.boxes)) {
      // Too wide to look at as a whole.
      if (name === 'switches' || name === 'compass') continue;
      if (Math.abs(x - bx) < w / 2 && Math.abs(y - by) < h / 2) {
        return { kind: 'gauge', name, at: at(bx, by), size: Math.max(h / 2, w / 3.4) };
      }
    }
    return null;
  }
}
