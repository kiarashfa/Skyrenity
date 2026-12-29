import * as THREE from 'three';
import { drawCompass, drawRadios, type Radios } from './radios.ts';

/** A scale: pairs of value and angle in degrees, clockwise from the top. Between them it is straight. */
export type Scale = [number, number][];

export interface Arc {
  from: number;
  to: number;
  color: string;
  /** Distance from the edge and width, in shares of the radius. */
  inset?: number;
  width?: number;
}

/** A round face with a pointer. */
export interface Dial {
  scale: Scale;
  /** Distance between long and short marks. */
  major: number;
  minor: number;
  numbers: number[];
  /** What is written for a number. */
  text?: (v: number) => string;
  size?: number;
  arcs: Arc[];
  /** Single marks across the edge, such as the highest speed. */
  limits: number[];
  /** Lines of text: words, place from the middle (right, down) in shares of the radius, size. */
  words: [string, number, number, number][];
}

/** The faces of one aircraft's panel. */
export type PanelFaces = Record<(typeof DIALS)[number], Dial>;
const DIALS = [
  ...(['airspeed', 'climb', 'manifold', 'rpm', 'mixture'] as const),
  ...(['suction', 'fuelPressure'] as const),
];

const RAD = Math.PI / 180;

/** Angle of a pointer for a value, rad, clockwise from the top. It stops at the ends of the scale. */
export function pointerAngle(scale: Scale, value: number): number {
  let k = 0;
  while (k < scale.length - 2 && value > scale[k + 1]![0]) k++;
  const [a, b] = [scale[k]!, scale[k + 1]!];
  const t = Math.max(k === 0 ? 0 : -1, Math.min(1, (value - a[0]) / (b[0] - a[0])));
  return (a[1] + (b[1] - a[1]) * t) * RAD;
}

/** Places in the printed picture: left, top, width and height in pixels. */
export type Cells = Record<string, [number, number, number, number]>;

/** Everything that is printed in the cockpit, and where. */
export interface PrintSheet {
  size: [number, number];
  cells: Cells;
  /** Text of each label. */
  labels: Record<string, string>;
  radios: Radios;
}

const FONT = "'Helvetica Neue', Arial, sans-serif";
const INK = '#e9e7dc';
const FACE = '#0a0a0b';

type Pen = OffscreenCanvasRenderingContext2D;

const at = (deg: number, r: number): [number, number] => [
  Math.sin(deg * RAD) * r,
  -Math.cos(deg * RAD) * r,
];

function write(c: Pen, text: string, x: number, y: number, px: number, bold = true): void {
  c.font = `${bold ? 'bold ' : ''}${px}px ${FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y + px * 0.06);
}

function tick(c: Pen, deg: number, r0: number, r1: number, width: number): void {
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(...at(deg, r0));
  c.lineTo(...at(deg, r1));
  c.stroke();
}

/** Runs a drawing with the middle of a cell as the origin. `r` is the edge of the visible face. */
function inCell(c: Pen, cells: Cells, name: string, draw: (r: number) => void): void {
  const cell = cells[name];
  if (!cell) return;
  const [x, y, w, h] = cell;
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.fillStyle = FACE;
  c.fillRect(x, y, w, h);
  c.translate(x + w / 2, y + h / 2);
  c.fillStyle = c.strokeStyle = INK;
  draw(w * 0.48);
  c.restore();
}

function drawDial(c: Pen, r: number, d: Dial): void {
  const angle = (v: number) => pointerAngle(d.scale, v) / RAD;
  for (const a of d.arcs) {
    const wide = (a.width ?? 0.055) * r;
    c.strokeStyle = a.color;
    c.lineWidth = wide;
    c.beginPath();
    const from = (angle(a.from) - 90) * RAD;
    c.arc(0, 0, r * (0.97 - (a.inset ?? 0)) - wide / 2, from, (angle(a.to) - 90) * RAD);
    c.stroke();
  }
  c.strokeStyle = c.fillStyle = INK;
  const [low, high] = [d.scale[0]![0], d.scale.at(-1)![0]];
  const first = Math.ceil(low / d.minor - 1e-6);
  for (let k = first; k * d.minor <= high + 1e-6; k++) {
    const v = k * d.minor;
    const long = Math.abs(v / d.major - Math.round(v / d.major)) < 1e-6;
    tick(c, angle(v), r * 0.955, r * (long ? 0.81 : 0.87), long ? r * 0.02 : r * 0.011);
  }
  for (const v of d.numbers) {
    write(c, d.text ? d.text(v) : String(v), ...at(angle(v), r * 0.655), r * (d.size ?? 0.165));
  }
  for (const v of d.limits) {
    c.strokeStyle = '#d3281c';
    tick(c, angle(v), r * 0.975, r * 0.76, r * 0.028);
  }
  for (const [text, x, y, s] of d.words) write(c, text, x * r, y * r, s * r);
}

function altitude(c: Pen, r: number, setting = '29.92'): void {
  for (let k = 0; k < 50; k++) {
    tick(c, k * 7.2, r * 0.955, r * (k % 5 ? 0.88 : 0.81), k % 5 ? r * 0.011 : r * 0.022);
  }
  for (let k = 0; k < 10; k++) write(c, String(k), ...at(k * 36, r * 0.665), r * 0.2);
  write(c, 'ALTITUDE', 0, -r * 0.33, r * 0.075);
  write(c, '100 FEET', -r * 0.36, -r * 0.16, r * 0.052);
  // The window for the pressure, and the stripes that show below 10,000 feet.
  c.fillStyle = '#1b1b1d';
  c.fillRect(r * 0.3, -r * 0.075, r * 0.36, r * 0.15);
  c.fillStyle = INK;
  write(c, setting, r * 0.48, 0, r * 0.105);
  c.save();
  c.beginPath();
  c.arc(0, 0, r * 0.5, 0.3 * Math.PI, 0.7 * Math.PI);
  c.arc(0, 0, r * 0.3, 0.7 * Math.PI, 0.3 * Math.PI, true);
  c.clip();
  c.lineWidth = r * 0.055;
  for (let k = -9; k < 10; k++) {
    c.beginPath();
    c.moveTo(k * r * 0.11, 0);
    c.lineTo(k * r * 0.11 + r * 0.6, r * 0.6);
    c.stroke();
  }
  c.restore();
}

function heading(c: Pen, r: number): void {
  for (let k = 0; k < 72; k++) {
    tick(c, k * 5, r * 0.88, r * (k % 2 ? 0.8 : 0.73), k % 2 ? r * 0.011 : r * 0.016);
  }
  for (let k = 0; k < 12; k++) {
    c.save();
    c.rotate(k * 30 * RAD);
    write(
      c,
      ['N', '3', '6', 'E', '12', '15', 'S', '21', '24', 'W', '30', '33'][k]!,
      0,
      -r * 0.59,
      r * (k % 3 ? 0.16 : 0.21),
    );
    c.restore();
  }
}

function course(c: Pen, r: number): void {
  heading(c, r);
  c.fillStyle = FACE;
  c.beginPath();
  c.arc(0, 0, r * 0.47, 0, 7);
  c.fill();
  c.fillStyle = INK;
  for (let k = -5; k <= 5; k++) {
    if (!k) continue;
    for (const [x, y] of [
      [k, 0],
      [0, k],
    ] as const) {
      c.beginPath();
      c.arc(x * r * 0.08, y * r * 0.08, r * 0.014, 0, 7);
      c.fill();
    }
  }
  c.lineWidth = r * 0.012;
  c.beginPath();
  c.arc(0, 0, r * 0.08, 0, 7);
  c.stroke();
  // No radio is tuned: the flags are out.
  c.fillStyle = '#c23a1e';
  c.fillRect(r * 0.12, -r * 0.4, r * 0.24, r * 0.11);
  c.fillRect(-r * 0.38, r * 0.14, r * 0.2, r * 0.1);
  c.fillStyle = '#f4efe2';
  write(c, 'NAV', r * 0.24, -r * 0.345, r * 0.085);
  write(c, 'GS', -r * 0.28, r * 0.19, r * 0.08);
}

/** The disc behind the needles of a course indicator, which has its own card and flags. */
function courseDisc(c: Pen, r: number): void {
  const dot = r * 0.1385;
  for (let k = -5; k <= 5; k++) {
    if (!k) continue;
    for (const [x, y] of [
      [k, 0],
      [0, k],
    ] as const) {
      c.beginPath();
      c.arc(x * dot, y * dot, r * 0.026, 0, 7);
      c.fill();
    }
  }
  c.lineWidth = r * 0.022;
  c.beginPath();
  c.arc(0, 0, dot, 0, 7);
  c.stroke();
  // Around the arrow that says whether the course leads to the station or away from it.
  write(c, 'TO', r * 0.52, -r * 0.65, r * 0.115);
  write(c, 'FR', r * 0.52, -r * 0.13, r * 0.115);
}

function turnFace(c: Pen, r: number): void {
  for (const s of [-1, 1]) {
    // Level wings, and a turn of three degrees a second.
    for (const deg of [90, 110]) tick(c, s * deg, r * 0.97, r * 0.83, r * 0.045);
  }
  write(c, 'L', -r * 0.8, r * 0.52, r * 0.15);
  write(c, 'R', r * 0.8, r * 0.52, r * 0.15);
  write(c, 'TURN COORDINATOR', 0, -r * 0.62, r * 0.082);
  write(c, 'D.C. ELEC.', 0, -r * 0.8, r * 0.062);
  write(c, '2 MIN.', 0, r * 0.74, r * 0.085);
  write(c, 'NO PITCH INFORMATION', 0, r * 0.87, r * 0.05);
  // The curved glass in which the ball rolls.
  const bow = r * 2.1;
  const middle = r * 0.52 - bow;
  for (const [color, wide] of [
    ['#3b3a35', 0.235],
    ['#cfcbb4', 0.205],
  ] as const) {
    c.strokeStyle = color;
    c.lineWidth = r * wide;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(0, middle, bow, (90 - 11.5) * RAD, (90 + 11.5) * RAD);
    c.stroke();
  }
}

function clock(c: Pen, r: number): void {
  for (let k = 0; k < 60; k++) {
    tick(c, k * 6, r * 0.95, r * (k % 5 ? 0.87 : 0.8), k % 5 ? r * 0.012 : r * 0.03);
  }
  for (let k = 1; k <= 12; k++) write(c, String(k), ...at(k * 30, r * 0.64), r * 0.2);
}

/** The plate around the fuel selector, seen from the seats: forward is up. */
function fuelSelector(c: Pen, r: number): void {
  write(c, 'BOTH ON', 0, -r * 0.8, r * 0.2);
  for (const [text, x] of [
    ['LEFT', -0.68],
    ['RIGHT', 0.68],
  ] as const) {
    write(c, text, x * r, 0, r * 0.2);
    write(c, '24.5 GAL', x * r, r * 0.2, r * 0.11);
  }
  write(c, 'FUEL', 0, r * 0.62, r * 0.2);
  write(c, 'TAKEOFF AND LANDING ON BOTH', 0, r * 0.82, r * 0.07);
}

/** Sky and ground on the ball of the horizon. The picture covers 77 degrees each way. */
function horizonBall(c: Pen, r: number): void {
  const half = r / 0.48 / 2;
  const deg = (half * 0.98) / (1.35 / RAD);
  c.fillStyle = '#2f6fa6';
  c.fillRect(-half, -half, 2 * half, half);
  c.fillStyle = '#5b3a1f';
  c.fillRect(-half, 0, 2 * half, half);
  c.fillStyle = c.strokeStyle = '#f2efe4';
  c.fillRect(-half, -deg * 0.35, 2 * half, deg * 0.7);
  for (let p = -30; p <= 30; p += 5) {
    if (!p) continue;
    const wide = p % 10 ? 4.5 : 10;
    c.fillRect(-wide * deg, -p * deg - deg * 0.2, 2 * wide * deg, deg * 0.4);
    if (p % 10 === 0) {
      for (const s of [-1, 1]) write(c, String(Math.abs(p)), s * 14 * deg, -p * deg, deg * 4.6);
    }
  }
}

function horizonRing(c: Pen, r: number): void {
  c.fillStyle = '#2f6fa6';
  c.fillRect(-r * 1.1, -r * 1.1, r * 2.2, r * 1.1);
  c.fillStyle = '#5b3a1f';
  c.fillRect(-r * 1.1, 0, r * 2.2, r * 1.1);
  c.strokeStyle = '#f2efe4';
  tick(c, 90, r * 1.1, r * 0.7, r * 0.02);
  tick(c, -90, r * 1.1, r * 0.7, r * 0.02);
  for (const s of [-1, 1]) {
    for (const deg of [0, 10, 20, 30, 60]) {
      tick(c, s * deg, r * (deg % 30 ? 0.93 : 0.985), r * 0.8, deg % 30 ? r * 0.018 : r * 0.032);
    }
  }
}

/** White letters on a strip of black plastic. */
function placard(c: Pen, cells: Cells, name: string, text: string): void {
  const cell = cells[name];
  if (!cell) return;
  const [x, y, w, h] = cell;
  c.fillStyle = name.startsWith('flag') ? '#c23a1e' : '#0d0d0e';
  c.fillRect(x, y, w, h);
  c.fillStyle = INK;
  let px = Math.round(h * 0.72);
  do c.font = `bold ${px--}px ${FONT}`;
  while (c.measureText(text).width > w * 0.94);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x + w / 2, y + h / 2 + px * 0.05);
}

/** The altimeter with a pressure in its window. */
export function drawSetting(c: Pen, cells: Cells, inHg: number): void {
  inCell(c, cells, 'altitude', (r) => altitude(c, r, inHg.toFixed(2)));
}

export type Prints = THREE.CanvasTexture<OffscreenCanvas>;

/** Prints every face and label of the panel once, sharp enough to lean in. */
export function drawPrints(sheet: PrintSheet, faces: PanelFaces): Prints {
  const { cells } = sheet;
  const canvas = new OffscreenCanvas(...sheet.size);
  const c = canvas.getContext('2d')!;
  c.fillStyle = FACE;
  c.fillRect(0, 0, ...sheet.size);
  for (const name of DIALS) {
    inCell(c, cells, name, (r) => drawDial(c, r, faces[name]));
  }
  inCell(c, cells, 'altitude', (r) => altitude(c, r));
  inCell(c, cells, 'heading', (r) => heading(c, r));
  if (cells['courseDisc']) inCell(c, cells, 'courseDisc', (r) => courseDisc(c, r));
  else inCell(c, cells, 'course', (r) => course(c, r));
  inCell(c, cells, 'turn', (r) => turnFace(c, r));
  inCell(c, cells, 'clock', (r) => clock(c, r));
  inCell(c, cells, 'fuelSelector', (r) => fuelSelector(c, r));
  inCell(c, cells, 'horizonBall', (r) => horizonBall(c, r));
  inCell(c, cells, 'horizonRing', (r) => horizonRing(c, r));
  for (const [name, text] of Object.entries(sheet.labels)) placard(c, cells, name, text);
  drawRadios(c, cells, sheet.radios);
  drawCompass(c, cells);
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t;
}
