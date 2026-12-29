import type { CameraPose } from '../camera/shots.ts';
import type { Focus } from '../render/lens-blur.ts';
import { between } from '../camera/replay-shots.ts';
import { attitudeToQuat, quatToAttitude } from '../sim/math/frames.ts';
import { DEG, EARTH_A, type Geo } from '../sim/math/geo.ts';

/** What the photographer sets. */
export interface PhotoState {
  /** Length of the lens for a picture 24 mm high, mm. */
  lens: number;
  /** Leans the picture, degrees. */
  roll: number;
  /** Stops brighter or darker. */
  push: number;
  /** Way to what is sharp, m; null follows the aircraft. */
  focus: number | null;
  /** 0 is sharp everywhere, 1 a wide open lens. */
  blur: number;
}

export const LENSES = { short: 14, long: 400 } as const;
/** Blur of a wide open lens, as a share of the picture's height. */
const OPEN = 0.034;
/** Of the aircraft, m. */
const SPAN = 11;
/** The camera stays this close to the aircraft, m. */
const REACH = 3000;
/** m/s by hand, and how much faster with Shift. */
const WALK = 9;
const RUN = 6;

export const angleOf = (lens: number): number => 2 * Math.atan(12 / lens);
const lensOf = (angle: number): number => 12 / Math.tan(angle / 2);

/** What the hands want: along the view, to the right and up from -1 to 1; turning in rad. */
export interface Walk {
  ahead: number;
  right: number;
  up: number;
  turn: number;
  nod: number;
  /** Clicks of the wheel. */
  wheel: number;
  fast: boolean;
}

/** A camera that goes where one wants while the flight stands still. */
export class PhotoCamera {
  readonly state: PhotoState;
  private readonly eye: Geo;
  private heading: number;
  private pitch: number;

  constructor(from: CameraPose, angle: number) {
    this.eye = { ...from.eye };
    const a = quatToAttitude(from.look);
    this.heading = a.heading;
    this.pitch = a.pitch;
    const lens = Math.max(LENSES.short, Math.min(LENSES.long, lensOf(angle)));
    this.state = { lens, roll: 0, push: 0, focus: null, blur: 0 };
  }

  move(w: Walk, dt: number, craft: Geo, ground: (g: Geo) => number): void {
    const { eye, state } = this;
    state.lens = Math.max(
      LENSES.short,
      Math.min(LENSES.long, state.lens * Math.exp(w.wheel * 0.08)),
    );
    // A long lens turns more slowly, or nothing could be aimed at.
    const slow = Math.min(1, 24 / state.lens);
    this.heading += w.turn * slow;
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch + w.nod * slow));
    const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)];
    const level = Math.cos(this.pitch);
    const step = WALK * (w.fast ? RUN : 1) * dt;
    const x = (sin * level * w.ahead + cos * w.right) * step;
    const z = (-cos * level * w.ahead + sin * w.right) * step;
    const y = (Math.sin(this.pitch) * w.ahead + w.up) * step;
    const next = {
      lat: eye.lat - z / EARTH_A,
      lon: eye.lon + x / (EARTH_A * Math.cos(eye.lat)),
      height: eye.height + y,
    };
    const d = between(craft, next);
    if (Math.hypot(d.x, d.y, d.z) < REACH) Object.assign(eye, next);
    eye.height = Math.max(eye.height, ground(eye) + 0.35);
  }

  pose(): CameraPose & { angle: number } {
    const { heading, pitch, state } = this;
    return {
      eye: { ...this.eye },
      look: attitudeToQuat({ heading, pitch, bank: state.roll * DEG }),
      angle: angleOf(state.lens),
    };
  }

  /** How far the aircraft is, m. */
  way(craft: Geo): number {
    const d = between(this.eye, craft);
    return Math.max(1, Math.hypot(d.x, d.y, d.z));
  }

  /** What the lens does, for a picture with so many points a pixel. */
  sharp(craft: Geo, taps: number): Focus | null {
    const { focus, blur } = this.state;
    if (blur <= 0) return null;
    // The whole aircraft is sharp, from one wing tip to the other.
    const depth = focus === null ? SPAN / 2 : focus * 0.04;
    return { meters: focus ?? this.way(craft), depth, blur: blur * OPEN, taps };
  }
}

const CREDIT = 'Skyrenity · Map: USGS, USDA, © OpenStreetMap contributors';

/** Writes a caption into a finished picture and gives it as a file. */
export async function picture(from: HTMLCanvasElement, caption: string): Promise<Blob> {
  const [w, h] = [from.width, from.height];
  const sheet = new OffscreenCanvas(w, h);
  const pen = sheet.getContext('2d')!;
  // At once: the browser clears the drawing after this moment.
  pen.drawImage(from, 0, 0);
  if (caption) {
    const size = Math.round(h * 0.024);
    pen.font = `600 ${size}px 'Hanken Grotesk', 'Segoe UI', sans-serif`;
    pen.fillStyle = '#fff8ec';
    pen.shadowColor = '#0b1114b0';
    pen.shadowBlur = size * 0.4;
    pen.fillText(caption, size * 1.6, h - size * 1.7);
  }
  // The makers of the map want to be named wherever it is seen.
  const small = Math.round(h * 0.0115);
  pen.font = `500 ${small}px 'Hanken Grotesk', 'Segoe UI', sans-serif`;
  pen.fillStyle = '#fff8ecc0';
  pen.shadowColor = '#0b1114c0';
  pen.shadowBlur = small * 0.5;
  pen.textAlign = 'right';
  pen.fillText(CREDIT, w - small * 1.6, h - small * 1.6);
  return sheet.convertToBlob({ type: 'image/jpeg', quality: 0.94 });
}
