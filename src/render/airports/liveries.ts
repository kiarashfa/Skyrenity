import * as THREE from 'three';

type Rgb = readonly [number, number, number];

/** Ways to lay out the colors on the body of an aircraft. */
export const LAYOUTS = [
  'plain',
  'belly',
  'rear',
  'stripes',
  'whole',
  'wave',
  'halves',
  'nose',
] as const;
/** Ways to lay out the colors on its fin. */
export const FINS = ['one', 'split', 'bands', 'disk', 'steps'] as const;

/** A paint scheme as data. The shader paints it on any kind of aircraft. */
export interface Livery {
  /** Body, first and second color, linear. */
  body: Rgb;
  first: Rgb;
  second: Rgb;
  layout: (typeof LAYOUTS)[number];
  fin: (typeof FINS)[number];
  /** Whether engines or wing tips take the first color. */
  engines: boolean;
}

const WHITE: Rgb = [0.72, 0.72, 0.71];
const SILVER: Rgb = [0.42, 0.44, 0.46];
const CREAM: Rgb = [0.66, 0.58, 0.42];
const NAVY: Rgb = [0.012, 0.03, 0.12];
const BLUE: Rgb = [0.02, 0.1, 0.4];
const SKY: Rgb = [0.09, 0.32, 0.58];
const TEAL: Rgb = [0.01, 0.21, 0.2];
const GREEN: Rgb = [0.02, 0.2, 0.05];
const RED: Rgb = [0.42, 0.018, 0.018];
const WINE: Rgb = [0.16, 0.01, 0.03];
const ORANGE: Rgb = [0.62, 0.17, 0.01];
const GOLD: Rgb = [0.5, 0.29, 0.02];
const YELLOW: Rgb = [0.68, 0.45, 0.02];
const PURPLE: Rgb = [0.12, 0.03, 0.26];
const BLACK: Rgb = [0.02, 0.021, 0.024];
const BROWN: Rgb = [0.09, 0.045, 0.02];

const paint = (
  body: Rgb,
  first: Rgb,
  second: Rgb,
  layout: Livery['layout'],
  fin: Livery['fin'],
  engines = false,
): Livery => ({ body, first, second, layout, fin, engines });

/** Invented airlines: no real one looks quite like these. */
export const AIRLINES: Livery[] = [
  paint(WHITE, NAVY, SKY, 'plain', 'bands'),
  paint(WHITE, RED, WHITE, 'belly', 'disk', true),
  paint(WHITE, TEAL, GOLD, 'rear', 'split'),
  paint(WHITE, BLUE, YELLOW, 'whole', 'steps', true),
  paint(SILVER, WINE, WHITE, 'stripes', 'bands'),
  paint(WHITE, ORANGE, PURPLE, 'wave', 'split', true),
  paint(WHITE, GREEN, YELLOW, 'rear', 'steps'),
  paint(CREAM, BROWN, GOLD, 'stripes', 'disk'),
  paint(WHITE, PURPLE, ORANGE, 'plain', 'split', true),
  paint(WHITE, BLACK, RED, 'halves', 'bands'),
  paint(WHITE, SKY, NAVY, 'wave', 'disk'),
  paint(YELLOW, RED, WHITE, 'plain', 'one'),
];

/** Business jets are quieter. */
export const BUSINESS: Livery[] = [
  paint(WHITE, NAVY, SILVER, 'stripes', 'one'),
  paint(WHITE, WINE, GOLD, 'wave', 'one'),
  paint(BLACK, SILVER, SILVER, 'stripes', 'one'),
  paint(SILVER, BLACK, RED, 'halves', 'one'),
  paint(WHITE, SILVER, GOLD, 'belly', 'bands'),
];

export const PRIVATE: Livery[] = [
  paint(WHITE, RED, NAVY, 'stripes', 'one'),
  paint(WHITE, BLUE, SKY, 'halves', 'split'),
  paint(WHITE, GREEN, GOLD, 'wave', 'bands'),
  paint(CREAM, BROWN, ORANGE, 'stripes', 'one'),
  paint(YELLOW, BLACK, BLACK, 'stripes', 'one'),
  paint(WHITE, NAVY, RED, 'whole', 'bands'),
  paint(RED, WHITE, WHITE, 'stripes', 'bands'),
  paint(WHITE, TEAL, SILVER, 'nose', 'one', true),
  paint(SILVER, BLUE, WHITE, 'nose', 'steps'),
  paint(WHITE, WINE, SILVER, 'halves', 'one'),
  paint(WHITE, ORANGE, BLACK, 'wave', 'split', true),
  paint(SKY, WHITE, NAVY, 'stripes', 'one'),
  paint(WHITE, BLACK, GOLD, 'stripes', 'split'),
  paint(WHITE, SKY, SKY, 'plain', 'one', true),
];

/** Which paint schemes a class of aircraft wears. */
export const liveriesOf = (place: string): Livery[] =>
  place === 'jet' || place === 'heavy' ? AIRLINES : place === 'business' ? BUSINESS : PRIVATE;

/** Room for schemes in the shader. */
export const MOST_LIVERIES = 16;

export function liveryUniforms(liveries: Livery[]) {
  const rows = (f: (l: Livery) => [Rgb, number]) =>
    Array.from({ length: MOST_LIVERIES }, (_, k) => {
      const [c, w] = f(liveries[k % liveries.length]!);
      return new THREE.Vector4(...c, w);
    });
  return {
    uBody: { value: rows((l) => [l.body, LAYOUTS.indexOf(l.layout)]) },
    uFirst: { value: rows((l) => [l.first, FINS.indexOf(l.fin)]) },
    uSecond: { value: rows((l) => [l.second, l.engines ? 1 : 0]) },
  };
}

/** Color of a point on the paint. */
export const GLSL_LIVERY = /* glsl */ `
uniform vec4 uBody[${MOST_LIVERIES}];
uniform vec4 uFirst[${MOST_LIVERIES}];
uniform vec4 uSecond[${MOST_LIVERIES}];
/** Middle height and radius of the body, length of the aircraft. */
uniform vec3 uShape;
/** Box around the fin: back, front, foot, top. */
uniform vec4 uFin;
float edge(float v) { return clamp(v / max(fwidth(v), 1.0e-5) + 0.5, 0.0, 1.0); }
/** part: 1 body, 2 fin and tips, 3 engines, 4 wings. at is ahead and up on the aircraft, m. */
vec3 livery(int which, int part, vec2 at) {
  vec3 body = uBody[which].rgb;
  vec3 first = uFirst[which].rgb;
  vec3 second = uSecond[which].rgb;
  vec3 c = body;
  if (part == 4) c = int(uBody[which].a + 0.5) == 4 ? first : body;
  else if (part == 3) c = uSecond[which].a > 0.5 ? first : body;
  else if (part == 2) {
    vec2 q = (at - uFin.xz) / (uFin.yw - uFin.xz);
    int fin = int(uFirst[which].a + 0.5);
    float w = q.y + (q.x - 0.4) * 0.5;
    c = first;
    // Winglets lie far ahead of the fin and take one color.
    if (at.x > uFin.y + 0.2) fin = 0;
    if (fin == 1) c = mix(first, second, edge(w - 0.52));
    else if (fin == 2) c = mix(first, second, clamp(edge(0.07 - abs(q.y - 0.50)) + edge(0.05 - abs(q.y - 0.72)), 0.0, 1.0));
    else if (fin == 3) {
      vec2 d = (at - vec2(mix(uFin.x, uFin.y, 0.36), mix(uFin.z, uFin.w, 0.60))) / (uFin.w - uFin.z);
      c = mix(first, second, edge(0.155 - length(d)));
    } else if (fin == 4) c = mix(mix(first, second, edge(w - 0.36)), body, edge(w - 0.70));
  } else {
    float u = at.x / uShape.z;
    float v = (at.y - uShape.x) / uShape.y;
    int layout_ = int(uBody[which].a + 0.5);
    if (layout_ == 1) c = mix(body, first, edge(-0.22 - v));
    else if (layout_ == 2) c = mix(mix(body, second, edge(-0.17 - u + v * 0.035)), first, edge(-0.20 - u + v * 0.035));
    else if (layout_ == 3) c = mix(mix(body, first, edge(0.13 - abs(v + 0.08))), second, edge(0.05 - abs(v + 0.32)));
    else if (layout_ == 4) c = mix(mix(first, second, edge(0.05 - abs(v + 0.36))), body, edge(-0.41 - v));
    else if (layout_ == 5) {
      float line = -0.55 + 1.7 * smoothstep(0.05, -0.50, u) + 0.12 * sin(u * 9.0);
      c = mix(mix(body, second, edge(line + 0.13 - v)), first, edge(line - v));
    } else if (layout_ == 6) c = mix(mix(body, second, edge(0.02 - v)), first, edge(-0.06 - v));
    else if (layout_ == 7) c = mix(mix(body, second, edge(u - 0.17 - v * 0.02)), first, edge(u - 0.20 - v * 0.02));
  }
  return c;
}`;
