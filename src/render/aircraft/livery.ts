/**
 * How the aircraft of an airline is painted, as vector shapes. A livery is drawn into one small picture
 * when it is needed, and one shader lays it over every type of airliner.
 *
 * Shapes on the hull are measured in half heights of the hull: along it from the nose (0) to the tail
 * (21), up from its middle (-1.25 to 1.25). On the fin the unit is the height of the fin: along it
 * from the back edge (0) forward (-1.25), up from the foot (0) to the top (1).
 */
export type LiveryShape = {
  ink: string;
  /** Moves the shape to a place, makes it this large and turns it (degrees, counterclockwise). */
  at?: readonly [number, number];
  size?: number;
  turn?: number;
} & (
  | {
      path: string;
      /** Draws a line of this width instead of filling the shape. */
      width?: number;
    }
  | {
      /** Words, or pieces of a word with a color each. They read from left to right on both sides. */
      text: string | readonly (readonly [string, string])[];
      /** 100 to 900. */
      weight?: number;
      serif?: boolean;
      /** Letters lean forward by this share of their height. */
      lean?: number;
      /** Width of the letters against the usual one. */
      wide?: number;
      /** `at` is the middle of the words, not their front end. */
      middle?: boolean;
    }
);

export interface Livery {
  /** Color of the hull, the engines and the turned-up ends of the wings. */
  base: string;
  engines: string;
  tips: string;
  hull: readonly LiveryShape[];
  fin: readonly LiveryShape[];
}

/** An airline, complete in one entry: without it, or with `on` false, nothing of it appears. */
export interface Airline {
  id: string;
  name: string;
  /** Name on the radio. */
  callsign: string;
  /** Its pilots speak British English on the radio. */
  european: boolean;
  on: boolean;
  /** Its aircraft carry freight: no windows along the cabin. */
  cargo?: boolean;
  livery: Livery;
  /** How many of each type it brings, against its others. Names of the types as in the model file. */
  fleet: Readonly<Record<string, number>>;
  /** Share of the airliners at an airport; `other` counts where the airport is not named. */
  at: Readonly<Record<string, number>>;
}

/** Size of the picture, px. The hull fills two strips in the upper half, the fin two squares below. */
export const LIVERY_WIDTH = 2048;
export const LIVERY_HEIGHT = 1024;
/** Levels of detail, down to 128 x 64 pixels. */
export const LIVERY_LEVELS = 5;
const STRIP = 256;
const FIN = 512;
const SWATCH = 128;
export const HULL_LONG = 21;
const HULL_HIGH = 2.5;
const FIN_WIDE = 1.25;
const FIN_FOOT = 0.12;

const n = (v: number) => v.toFixed(6);

/** Finds the paint of a place on the skin. `at` is ahead, up and right on the aircraft, m. */
export const GLSL_AIRLINER_PAINT = /* glsl */ `
uniform highp sampler2DArray uLiveries;
/** Middle height and half height of the hull, its length. */
uniform vec3 uShape;
/** Way from the middle of the wing to the nose, m. */
uniform float uNose;
/** Box around the fin: back, front, foot, top. */
uniform vec4 uFin;
vec3 hullPaint(int which, vec3 at, vec2 dx, vec2 dy) {
  float right = step(0.0, at.z);
  float u = clamp((uNose - at.x) / uShape.z, 0.001, 0.999);
  float v = clamp(0.5 - (at.y - uShape.x) / (uShape.y * ${n(HULL_HIGH)}), 0.01, 0.99);
  vec2 k = vec2(1.0 / uShape.z, ${n(STRIP / LIVERY_HEIGHT / HULL_HIGH)} / uShape.y);
  return textureGrad(uLiveries, vec3(mix(u, 1.0 - u, right), (v + right) * ${n(STRIP / LIVERY_HEIGHT)}, float(which)), dx * k, dy * k).rgb;
}
vec3 finPaint(int which, vec3 at, vec2 dx, vec2 dy) {
  float right = step(0.0, at.z);
  float high = uFin.w - uFin.z;
  float u = clamp(1.0 + (uFin.x - at.x) / (high * ${n(FIN_WIDE)}), 0.005, 0.995);
  float v = clamp((${n(FIN_WIDE - FIN_FOOT)} - (at.y - uFin.z) / high) / ${n(FIN_WIDE)}, 0.005, 0.995);
  vec2 k = vec2(${n(FIN / LIVERY_WIDTH)}, ${n(FIN / LIVERY_HEIGHT)}) / (high * ${n(FIN_WIDE)});
  return textureGrad(uLiveries, vec3((mix(u, 1.0 - u, right) + right) * ${n(FIN / LIVERY_WIDTH)}, ${n((2 * STRIP) / LIVERY_HEIGHT)} + v * ${n(FIN / LIVERY_HEIGHT)}, float(which)), dx * k, dy * k).rgb;
}
/** One color: 0 for the engines, 1 for the ends of the wings. */
vec3 plainPaint(int which, float k) {
  return textureLod(uLiveries, vec3(${n((2 * FIN + SWATCH / 2) / LIVERY_WIDTH)} + k * ${n(SWATCH / LIVERY_WIDTH)}, ${n((2 * STRIP + SWATCH / 2) / LIVERY_HEIGHT)}, float(which)), 0.0).rgb;
}
`;

type Context = OffscreenCanvasRenderingContext2D;
const SANS = "'Hanken Grotesk', 'Segoe UI', Arial, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";

function drawShape(c: Context, s: LiveryShape, mirrored: boolean): void {
  c.save();
  c.fillStyle = c.strokeStyle = s.ink;
  if (s.at) c.translate(...s.at);
  if ('path' in s) {
    if (s.turn) c.rotate((s.turn * Math.PI) / 180);
    const size = s.size ?? 1;
    c.scale(size, size);
    const p = new Path2D(s.path);
    if (s.width) {
      c.lineWidth = s.width / size;
      c.lineJoin = 'round';
      c.stroke(p);
    } else c.fill(p, 'evenodd');
  } else {
    // Up points down in a picture, and on the right side the aircraft is seen the other way round.
    c.scale(mirrored ? -1 : 1, -1);
    if (s.turn) c.rotate(((mirrored ? s.turn : -s.turn) * Math.PI) / 180);
    const k = (s.size ?? 1) / 72;
    c.transform(k * (s.wide ?? 1), 0, -(s.lean ?? 0) * k, k, 0, 0);
    c.font = `${s.weight ?? 700} 100px ${s.serif ? SERIF : SANS}`;
    c.textBaseline = 'alphabetic';
    const pieces = typeof s.text === 'string' ? [[s.text, s.ink] as const] : s.text;
    const long = pieces.reduce((sum, [t]) => sum + c.measureText(t).width, 0);
    let x = s.middle ? -long / 2 : mirrored ? -long : 0;
    for (const [t, ink] of pieces) {
      c.fillStyle = ink;
      c.fillText(t, x, 36);
      x += c.measureText(t).width;
    }
  }
  c.restore();
}

/** Draws a livery. `scale` is 1 for the full size. */
export function drawLivery(c: Context, l: Livery, scale = 1): void {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = l.base;
  c.fillRect(0, 0, LIVERY_WIDTH * scale, LIVERY_HEIGHT * scale);
  const area = (x: number, y: number, w: number, h: number, set: () => void) => {
    c.save();
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.translate(x, y);
    set();
    c.restore();
  };
  for (const right of [false, true]) {
    area(0, right ? STRIP : 0, LIVERY_WIDTH, STRIP, () => {
      if (right) c.transform(-1, 0, 0, 1, LIVERY_WIDTH, 0);
      c.scale(LIVERY_WIDTH / HULL_LONG, -STRIP / HULL_HIGH);
      c.translate(0, -HULL_HIGH / 2);
      for (const s of l.hull) drawShape(c, s, right);
    });
    area(right ? FIN : 0, 2 * STRIP, FIN, FIN, () => {
      if (right) c.transform(-1, 0, 0, 1, FIN, 0);
      c.scale(FIN / FIN_WIDE, -FIN / FIN_WIDE);
      c.translate(FIN_WIDE, FIN_FOOT - FIN_WIDE);
      for (const s of l.fin) drawShape(c, s, right);
    });
  }
  [l.engines, l.tips].forEach((ink, k) =>
    area(2 * FIN + k * SWATCH, 2 * STRIP, SWATCH, SWATCH, () => {
      c.fillStyle = ink;
      c.fillRect(0, 0, SWATCH, SWATCH);
    }),
  );
}
