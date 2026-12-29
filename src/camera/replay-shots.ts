import { attitudeToQuat, bodyToLocal, type Quat } from '../sim/math/frames.ts';
import { EARTH_A, type Geo, type Vec3 } from '../sim/math/geo.ts';
import { type CameraPose, shifted } from './shots.ts';

/** `director` changes between the others by itself. */
export const REPLAY_CAMERAS = [
  { id: 'director', name: 'Director' },
  { id: 'behind', name: 'Behind' },
  { id: 'cockpit', name: 'Cockpit' },
  { id: 'flyby', name: 'Passing by' },
  { id: 'wing', name: 'Wing' },
  { id: 'ground', name: 'From the ground' },
] as const;
export type ReplayCamera = (typeof REPLAY_CAMERAS)[number]['id'];
export type Shown = Exclude<ReplayCamera, 'director'>;

const DEG = Math.PI / 180;
/** Seconds that the director stays with one camera. */
const STAY = 9;
const ORDER: readonly Shown[] = ['behind', 'flyby', 'wing', 'flyby', 'cockpit', 'ground'];

export const directed = (camera: ReplayCamera, t: number): Shown =>
  camera === 'director' ? ORDER[Math.floor(Math.max(0, t) / STAY) % ORDER.length]! : camera;

/** Meters from one place to another in local axes: x east, y up, z south. */
export function between(a: Geo, b: Geo): Vec3 {
  return {
    x: (b.lon - a.lon) * EARTH_A * Math.cos(a.lat),
    y: b.height - a.height,
    z: -(b.lat - a.lat) * EARTH_A,
  };
}

/** Looks from a place to another one. `sway` turns the camera a little, rad. */
export function lookAt(eye: Geo, at: Geo, sway = { turn: 0, nod: 0, tilt: 0 }): Quat {
  const d = between(eye, at);
  return attitudeToQuat({
    heading: Math.atan2(d.x, -d.z) + sway.turn,
    pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) + sway.nod,
    bank: sway.tilt,
  });
}

/** Slow drift of a camera in somebody's hands, rad. */
export function handheld(t: number, amount = 1): { turn: number; nod: number; tilt: number } {
  const k = 0.0042 * amount;
  return {
    turn: k * (Math.sin(t * 0.83) + 0.6 * Math.sin(t * 1.97 + 1)),
    nod: k * 0.8 * (Math.sin(t * 0.71 + 2) + 0.5 * Math.sin(t * 2.3)),
    tilt: k * 0.7 * Math.sin(t * 0.47 + 0.5),
  };
}

export interface Path {
  /** Where the aircraft is at a time. */
  at: (t: number) => Geo;
  ground: (g: Geo) => number;
  /** Direction to the sun in local axes; without it the camera changes sides. */
  sun?: Vec3;
  from: number;
  to: number;
}

/** A place beside the way where a camera stands, and for how long. */
export interface Stand {
  eye: Geo;
  from: number;
  to: number;
}

/** Seconds that one passes a camera, before and after the closest point. */
const BEFORE = 5;
const AFTER = 4;

/**
 * Where to stand to see the aircraft pass at time `t`. The same times always give the same place, so
 * going back shows the same picture.
 */
export function standFor(t: number, kind: 'flyby' | 'ground', path: Path): Stand {
  const long = kind === 'flyby' ? BEFORE + AFTER : 24;
  const n = Math.floor((t - path.from) / long);
  const from = path.from + n * long;
  const middle = Math.max(path.from, Math.min(path.to, from + long * (BEFORE / (BEFORE + AFTER))));
  const [a, b] = [
    path.at(Math.max(path.from, middle - 0.5)),
    path.at(Math.min(path.to, middle + 0.5)),
  ];
  const way = between(a, b);
  const length = Math.hypot(way.x, way.z);
  // To the right and to the left by turns; standing still, simply to the side.
  const across = length > 0.5 ? { x: -way.z / length, z: way.x / length } : { x: 0.8, z: 0.6 };
  // On the side of the sun, where the aircraft is lit. Every fourth time against it.
  const lit = path.sun ? Math.sign(across.x * path.sun.x + across.z * path.sun.z) || 1 : 0;
  const side = lit ? (n % 4 === 3 ? -lit : lit) : n % 2 ? -1 : 1;
  const there = path.at(middle);
  // From the ground the aircraft is seen at a slant, not from straight below: the higher, the farther.
  const far =
    kind === 'flyby'
      ? 17 + 3 * ((n * 7) % 4)
      : Math.max(130, Math.min(900, (there.height - path.ground(there)) * 1.6));
  const eye = shifted(there, {
    x: across.x * far * side,
    y: kind === 'flyby' ? -2.5 + 2.2 * ((n * 5) % 3) : 0,
    z: across.z * far * side,
  });
  const land = path.ground(eye);
  eye.height = kind === 'ground' ? land + 2 : Math.max(eye.height, land + 1.7);
  return { eye, from, to: from + long };
}

/** The aircraft fills about this share of the picture. */
const FILLS = { flyby: 0.42, ground: 0.24 };
const SPAN = 10.8;

/** The picture from a stand. The lens follows how far the aircraft is, within what lenses can do. */
export function fromStand(
  stand: Stand,
  at: Geo,
  t: number,
  kind: 'flyby' | 'ground',
): CameraPose & { angle: number } {
  const d = between(stand.eye, at);
  const far = Math.max(3, Math.hypot(d.x, d.y, d.z));
  const wanted = 2 * Math.atan(SPAN / FILLS[kind] / 2 / far);
  const angle = Math.max(kind === 'flyby' ? 16 * DEG : 2.5 * DEG, Math.min(62 * DEG, wanted));
  // A long lens shows every tremble of the hand; it is held more firmly.
  const look = lookAt(stand.eye, at, handheld(t, angle / (40 * DEG)));
  return { eye: stand.eye, look, angle };
}

/** On the left wing near its tip, looking along the wing at the cabin and past it. */
export function fromWing(at: Geo, body: Quat): CameraPose & { angle: number } {
  const place = { x: -1.1, y: -4.5, z: -1.6 };
  const goal = { x: 1.4, y: 0, z: -0.1 };
  const eye = shifted(at, bodyToLocal(body, place));
  const seen = shifted(at, bodyToLocal(body, goal));
  // The horizon leans with the wing, but not all the way: the turn is seen without making one dizzy.
  const up = bodyToLocal(body, { x: 0, y: 0, z: -1 });
  const d = between(eye, seen);
  const heading = Math.atan2(d.x, -d.z);
  const right = { x: Math.cos(heading), z: Math.sin(heading) };
  const lean = Math.atan2(up.x * right.x + up.z * right.z, up.y);
  return {
    eye,
    look: attitudeToQuat({
      heading,
      pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)),
      bank: lean * 0.8,
    }),
    angle: 62 * DEG,
  };
}
