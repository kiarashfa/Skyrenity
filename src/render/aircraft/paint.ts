import * as THREE from 'three';

/** Which color a shape is filled with: the first one covers everything that has no shape. */
export type Ink = 'base' | 'second' | 'third';

/**
 * A painted shape. Paths use SVG letters and meters: along the aircraft from the front, then up.
 * On the wings and the tailplane it is outward from the middle, then back.
 */
export type PaintShape = { ink: Ink } & (
  | { path: string; width?: number }
  | { text: string; at: [number, number]; height: number; lean?: number }
);

/** How one aircraft is painted. It is drawn when the flight begins, so it stays small and sharp. */
export interface PaintScheme {
  id: string;
  name: string;
  colors: Record<Ink, string>;
  side: PaintShape[];
  wing: PaintShape[];
  tail: PaintShape[];
}

/** Where the metal sheets meet and where they are riveted, in the same axes as the paint. */
export interface SheetLines {
  side: SeamLine[];
  wing: SeamLine[];
  tail: SeamLine[];
}
export interface SeamLine {
  path: string;
  /** Distance between rivets, m. Without it the line is only a joint. */
  rivets?: number;
  /** The sheets end here: a fine dark gap. */
  gap?: boolean;
}

const SIZE = 2048;
/** Pixels for each meter. */
const SCALE = 234;
/** Place of each area in the picture, px, and the point in meters that lies in its corner. */
const AREAS = {
  left: { x: 0, y: 0, w: SIZE, h: 644, from: [0, 1.4], up: 1 },
  right: { x: 0, y: 644, w: SIZE, h: 644, from: [0, 1.4], up: 1 },
  wing: { x: 0, y: 1292, w: 1290, h: 470, from: [0, 2.4], up: -1 },
  tail: { x: 1300, y: 1292, w: 440, h: 230, from: [0, 7.08], up: -1 },
} as const;

const f = (v: number) => v.toFixed(6);
const place = (a: (typeof AREAS)[keyof typeof AREAS]) =>
  `vec2(${f(a.x / SIZE)}, ${f(a.y / SIZE)}) + vec2(p.x - ${f(a.from[0])}, ${a.up > 0 ? `${f(a.from[1])} - p.y` : `p.y - ${f(a.from[1])}`}) * ${f(SCALE / SIZE)}`;

/** Finds the paint for a place on the skin, given in the axes of the aircraft. */
export const GLSL_PAINT = /* glsl */ `
uniform sampler2D uPaint;
const float PAINT_SCALE = ${f(SCALE / SIZE)};
const float PAINT_TEXELS = ${SCALE.toFixed(1)};
vec2 sidePaint(vec2 p, bool left) { return left ? ${place(AREAS.left)} : ${place(AREAS.right)}; }
vec2 flatPaint(vec2 p) { return p.y < 5.5 ? ${place(AREAS.wing)} : ${place(AREAS.tail)}; }
`;

const INKS: Record<Ink, string> = { base: '#000', second: '#f00', third: '#0f0' };

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function drawShape(c: Context, s: PaintShape, mirrored: boolean, up: number): void {
  c.fillStyle = c.strokeStyle = INKS[s.ink];
  if ('path' in s) {
    const p = new Path2D(s.path);
    if (s.width) {
      c.lineWidth = s.width;
      c.stroke(p);
    } else c.fill(p);
    return;
  }
  c.save();
  c.translate(...s.at);
  // Letters read from left to right on both sides of the aircraft.
  c.transform(mirrored ? -1 : 1, 0, 0, -up, 0, 0);
  const k = s.height / 72;
  c.transform(k, 0, -(s.lean ?? 0) * k, k, 0, 0);
  c.font = "bold 100px 'Arial Narrow', Arial, sans-serif";
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillText(s.text, 0, 36);
  c.restore();
}

function drawSeam(c: Context, s: SeamLine): void {
  const p = new Path2D(s.path);
  if (s.gap) {
    c.setLineDash([]);
    c.lineCap = 'butt';
    c.lineWidth = 0.005;
    c.strokeStyle = 'rgb(0,0,150)';
    c.stroke(p);
  }
  if (s.rivets) {
    // Round line ends without a line between them: one dot each.
    c.lineCap = 'round';
    c.lineWidth = 0.0075;
    c.setLineDash([0, s.rivets]);
    c.strokeStyle = 'rgb(0,0,120)';
    c.stroke(p);
  }
}

/** Paints both sides, the wing and the tail into one picture: red and green for the colors, blue for the joints. */
export function drawPaint(
  scheme: PaintScheme,
  lines: SheetLines,
): THREE.CanvasTexture<OffscreenCanvas> {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, SIZE, SIZE);
  const area = (name: keyof typeof AREAS, shapes: PaintShape[], seams: SeamLine[]) => {
    const a = AREAS[name];
    c.save();
    c.beginPath();
    c.rect(a.x, a.y, a.w, a.h);
    c.clip();
    c.translate(a.x, a.y);
    c.scale(SCALE, -a.up * SCALE);
    c.translate(-a.from[0], -a.from[1]);
    for (const s of shapes) drawShape(c, s, name === 'right', a.up);
    c.globalCompositeOperation = 'lighter';
    for (const s of seams) drawSeam(c, s);
    c.restore();
  };
  area('left', scheme.side, lines.side);
  area('right', scheme.side, lines.side);
  area('wing', scheme.wing, lines.wing);
  area('tail', scheme.tail, lines.tail);
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t;
}
