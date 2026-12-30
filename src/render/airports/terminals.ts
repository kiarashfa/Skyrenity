import * as THREE from 'three';
import { DEG } from '../../sim/math/geo.ts';
import {
  type Corner,
  corners,
  floorsOf,
  type Gate,
  type Hall,
  PARAPET,
  SERVICE,
  signAt,
  type TerminalField,
  type Wall,
  wallsOf,
  wider,
} from '../../world/terminals.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { type Bridge, planBridges } from '../../world/bridges.ts';
import { CORRIDOR as WALKWAY } from './bridges.ts';
import { GLSL_ON_APRON } from './shaders.ts';

/** What the shader draws on a face. */
const PLAIN = 0;
const BAYS = 1;
const GLASS = 2;
const FINS = 3;
const PANELS = 4;
const ROOF = 5;
const CONCRETE = 6;
const SIGN = 7;
const CORRIDOR = 8;

const WHITE = [222, 222, 218] as const;
const STEEL = [122, 126, 130] as const;
const DARK = [34, 37, 41] as const;
const STONE = [
  [182, 173, 158],
  [166, 166, 164],
  [186, 160, 138],
] as const;
/** Colored bands of the metal piers, and thin edges of the glass ones. */
const BANDS = [
  [36, 66, 110],
  [28, 96, 100],
  [142, 62, 38],
] as const;
const EARTH = 6.371e6;

const VERTEX = /* glsl */ `
in vec4 aColor;
/** Along the wall and above the apron, m; height of a floor, m; a number for the wall. */
in vec4 aWall;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vNormal;
out vec3 vOwn;
out vec3 vTurned;
out vec4 vWall;
out vec2 vLand;
out vec2 vUv;
flat out vec4 vColor;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vPos = w.xyz;
  vNormal = mat3(modelMatrix) * normal;
  vOwn = normal;
  vTurned = transpose(mat3(modelMatrix)) * w.xyz;
  vWall = aWall;
  vColor = aColor;
  vUv = uv;
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec3 vOwn;
in vec3 vTurned;
in vec4 vWall;
in vec2 vLand;
in vec2 vUv;
flat in vec4 vColor;
out vec4 color;
uniform sampler2D uNoise;
uniform sampler2D uSigns;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_ON_APRON}
float some(vec2 p) {
  p = fract(p * vec2(0.1231, 0.4567));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
/** Share of the pixel between a and b. */
float span(float x, float a, float b, float w) {
  return clamp((x - a) / w + 0.5, 0.0, 1.0) * clamp((b - x) / w + 0.5, 0.0, 1.0);
}
/** Light of the lamps in a room at night, and what the day leaves there. */
vec3 roomLight(vec3 base, float lamp, float fall, vec3 day, float power) {
  return base * (day * fall + vec3(1.0, 0.86, 0.66) * power * 0.55) + lamp * vec3(1.0, 0.88, 0.68) * (0.16 + 1.5 * power);
}
/**
 * What one sees through a pane: a hall as deep as told, with ceiling lights, seats and people. at is the place
 * on the pane above the floor of the hall, d the way of the eye: along, up and inward.
 */
vec3 hall(vec2 at, vec3 d, float high, float deep, float id, vec3 day, float power, float calm) {
  float back = deep / max(d.z, 0.02);
  float up = d.y > 0.0 ? (high - at.y) / d.y : at.y / max(-d.y, 1.0e-4);
  float t = min(back, up);
  vec3 q = vec3(at, 0.0) + d * t;
  vec3 base;
  float lamp = 0.0;
  if (up < back) {
    if (d.y > 0.0) {
      base = vec3(0.50, 0.48, 0.45);
      vec2 l = abs(fract(vec2(q.x / 3.0, q.z / 3.6)) - 0.5);
      lamp = mix(step(l.x, 0.07) * step(l.y, 0.4), 0.11, calm);
    } else base = mix(vec3(0.24, 0.22, 0.20), vec3(0.15, 0.18, 0.22), mix(step(0.5, fract(q.z / 7.0)), 0.5, calm));
  } else {
    float k = some(vec2(floor(q.x / 6.0), id));
    base = mix(vec3(0.42, 0.39, 0.34), vec3(0.20, 0.24, 0.29), k);
    vec2 b = abs(fract(vec2(q.x / 6.0, q.y / high)) - 0.5);
    if (k > 0.45 && b.x < 0.34 && b.y < 0.2) {
      // Boards and shops at the back.
      base = mix(vec3(0.90, 0.72, 0.44), vec3(0.32, 0.56, 0.80), some(vec2(k * 91.0, 3.0)));
      lamp = 0.35 * (1.0 - calm);
    }
  }
  float far = t * d.z;
  float seats = 3.1 / max(d.z, 0.02);
  if (seats < t && calm < 1.0) {
    vec3 p = vec3(at, 0.0) + d * seats;
    float row = some(vec2(floor(p.x / 0.62), id * 3.0 + 1.0));
    float x = fract(p.x / 0.62);
    float body = step(0.66, row) * step(abs(x - 0.5), 0.27 - 0.12 * step(1.38, p.y)) * step(p.y, 1.1 + 0.62 * row);
    float seat = step(p.y, 0.82) * step(0.28, p.y) * step(0.12, x);
    if (max(body, seat) > 0.5) {
      base = mix(body > 0.5 ? mix(vec3(0.10, 0.13, 0.20), vec3(0.36, 0.22, 0.16), some(vec2(row * 57.0, 9.0))) : vec3(0.05), base, calm);
      lamp *= calm;
      far = 3.1;
    }
  }
  return roomLight(base, lamp, 0.55 * exp(-far * 0.16) + 0.05, day, power);
}

void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  vec3 own = normalize(vOwn);
  if (dot(n, dir) > 0.0) { n = -n; own = -own; }
  int kind = int(vColor.a + 0.5);
  vec3 base = pow(vColor.rgb / 255.0, vec3(2.2));
  float gloss = 0.04;
  float up = vWall.y;
  vec2 w2 = fwidth(vWall.xy) + 1.0e-4;
  float foot = max(w2.x, w2.y);
  float power = uWindows.z * 1.15;
  vec3 glow = vec3(0.0);
  /** Share of the pixel that is glass, and what is behind it. */
  float glass = 0.0;
  vec3 inside = vec3(0.0);
  vec3 day = uAmbientUp * 0.9 + uSunColor * max(uSunDir.y, 0.0) * 0.12;
  vec3 eye = normalize(vTurned);
  vec3 d = vec3(dot(eye, vec3(own.z, 0.0, -own.x)), eye.y, -dot(eye, own));
  float calm = smoothstep(0.12, 0.5, foot);
  float dirt = texture(uNoise, vWall.xy * vec2(0.13, 0.021)).x;

  if (kind == ${BAYS}) {
    float bay = floor(vWall.x / 6.0);
    float x = vWall.x - bay * 6.0;
    float id = some(vec2(bay, vWall.w));
    vec3 wall = base;
    // Piers between the bays and a beam above them.
    float open_ = span(x, 0.35, 5.65, w2.x) * clamp((4.3 - up) / w2.y + 0.5, 0.0, 1.0) * step(-0.6, up);
    vec3 fill = base;
    if (id < 0.36) {
      // Roll door, set back a little: at a flat angle one sees the side of the opening.
      float back = 0.4 / max(d.z, 0.02);
      vec2 q = vec2(x, up) + d.xy * back;
      bool side = q.x < 0.35 || q.x > 5.65 || q.y > 4.3;
      fill = side ? base * 0.55 : (id < 0.18 ? vec3(0.50, 0.51, 0.50) : vec3(0.15, 0.19, 0.22));
      if (!side) fill *= 1.0 - 0.32 * (1.0 - calm) * smoothstep(0.30, 0.5, abs(fract(q.y / 0.36) - 0.5));
      fill *= mix(1.0, 0.45, smoothstep(0.5, 0.0, 4.3 - q.y));
    } else if (id < 0.58) {
      // An open baggage hall.
      float t = min(7.0 / max(d.z, 0.02), min(d.y > 0.0 ? (4.3 - up) / d.y : up / max(-d.y, 1.0e-4), ((d.x > 0.0 ? 5.65 : 0.35) - x) / (abs(d.x) < 1.0e-4 ? 1.0e-4 : d.x)));
      vec3 q = vec3(x, up, 0.0) + d * t;
      vec3 b = vec3(0.17) * (q.y < 0.05 ? 0.8 : 1.0);
      float lamp = step(4.25, q.y) * step(abs(fract(q.z / 2.4) - 0.5), 0.1) * step(abs(q.x - 3.0), 1.6);
      float s = 2.6 / max(d.z, 0.02);
      vec2 c = vec2(x, up) + d.xy * s;
      float cart = floor((c.x - 0.6) / 1.75);
      if (s < t && c.y < 1.9 && c.y > 0.35 && fract((c.x - 0.6) / 1.75) < 0.86 && some(vec2(cart + bay * 4.0, vWall.w)) > 0.3) {
        float tint = some(vec2(cart, bay));
        b = tint < 0.33 ? vec3(0.05, 0.10, 0.25) : tint < 0.66 ? vec3(0.26, 0.07, 0.04) : vec3(0.14, 0.16, 0.17);
        q.z = 2.6;
        lamp = 0.0;
      }
      inside = roomLight(mix(b, vec3(0.12), calm), mix(lamp, 0.03, calm), 0.7 * exp(-q.z * 0.34) + 0.04, day, power * 1.3);
      glass = open_;
      gloss = 0.0;
    } else {
      // An office with a door.
      float pane = span(x, 0.45, 3.8, w2.x) * span(up, 0.95, 3.35, w2.y);
      float post = 1.0 - (1.0 - span(x, 2.09, 2.17, w2.x)) * (1.0 - span(up, 2.55, 2.61, w2.y));
      glass = pane * (1.0 - post * (1.0 - calm));
      if (glass > 0.0) inside = hall(vec2(vWall.x, up), d, 4.0, 5.0, id * 40.0, day, power * step(0.45, fract(id * 17.0)), calm);
      float door = span(x, 4.35, 5.3, w2.x) * clamp((2.2 - up) / w2.y + 0.5, 0.0, 1.0);
      vec3 leaf = fract(id * 31.0) < 0.5 ? vec3(0.05, 0.11, 0.21) : vec3(0.30, 0.10, 0.045);
      wall = mix(wall, leaf * (1.0 - 0.5 * span(up, 1.2, 1.9, w2.y) * span(x, 4.65, 5.0, w2.x)), door);
      wall = mix(wall, vec3(0.10), pane * post);
      open_ = 0.0;
      // A lamp above the door.
      float away = length(vec2(x - 4.82, up - 2.55));
      glow += vec3(1.0, 0.82, 0.55) * uWindows.z * (0.9 * smoothstep(0.24, 0.12, away) + 0.16 * exp(-away * 0.9) * step(up, 2.6));
      fill = wall;
    }
    base = mix(wall, fill, open_);
    // Yellow and black corners, at the height of a bumper.
    float corner = (1.0 - span(x, 0.35, 5.65, w2.x)) * clamp((1.1 - up) / w2.y + 0.5, 0.0, 1.0) * step(id, 0.58);
    base = mix(base, mix(vec3(0.60, 0.36, 0.02), vec3(0.02), mix(step(0.5, fract((up + x) * 1.8)), 0.5, calm)), corner);
    base *= 1.0 - 0.34 * smoothstep(1.6, 0.0, up) * (0.4 + dirt);
  } else if (kind == ${GLASS} || kind == ${FINS} || kind == ${PANELS}) {
    float high = vWall.z;
    float y = up - ${SERVICE.toFixed(1)};
    float level = floor(y / high);
    float f = y - level * high;
    vec3 frame = base;
    if (kind == ${GLASS}) {
      frame = vec3(0.52, 0.54, 0.54);
      float post = 1.0 - abs(fract(vWall.x / 1.5 + 0.5) - 0.5) * 1.5 / 0.045;
      float x = abs(fract(vWall.x / 1.5 + 0.5) - 0.5) * 1.5;
      float bars = clamp((0.04 - x) / w2.x + 0.5, 0.0, 1.0) * min(1.0, 0.08 / w2.x);
      float rail = clamp((0.05 - min(abs(f - high * 0.52), 9.0)) / w2.y + 0.5, 0.0, 1.0) * min(1.0, 0.1 / w2.y);
      float slab = 1.0 - span(f, 0.28, high - 0.12, w2.y);
      glass = 1.0 - max(max(bars, rail), slab);
      frame = mix(frame, vec3(0.16, 0.18, 0.19), slab * (1.0 - max(bars, 0.0)));
    } else if (kind == ${FINS}) {
      float x = fract(vWall.x / 3.0) * 3.0;
      float pane = span(x, 0.55, 2.45, w2.x) * span(f, 0.75, high - 0.75, w2.y);
      float post = clamp((0.035 - abs(x - 1.5)) / w2.x + 0.5, 0.0, 1.0) * min(1.0, 0.07 / w2.x);
      glass = pane * (1.0 - post);
      frame = mix(frame, vec3(0.08, 0.07, 0.06), pane * post);
      frame *= 1.0 - 0.3 * smoothstep(0.45, 0.8, dirt) * smoothstep(0.9, 0.2, f);
    } else {
      float x = fract(vWall.x / 12.0) * 12.0;
      float pane = span(x, 1.5, 10.5, w2.x) * span(f, 0.9, high - 0.7, w2.y);
      float p = abs(fract((x - 1.5) / 1.8 + 0.5) - 0.5) * 1.8;
      float post = clamp((0.05 - p) / w2.x + 0.5, 0.0, 1.0) * min(1.0, 0.1 / w2.x);
      glass = pane * (1.0 - post);
      float rib = abs(fract(vWall.x * 2.4) - 0.5);
      frame *= mix(0.78 + 0.34 * smoothstep(0.06, 0.3, rib), 0.95, calm);
      frame = mix(frame, vec3(0.03), pane * post);
      gloss = 0.05;
    }
    if (glass > 0.0) inside = hall(vec2(vWall.x, max(f - 0.2, 0.01)), d, high - 0.3, 13.0, level + vWall.w * 7.0, day, power, calm);
    base = frame;
  } else if (kind == ${CORRIDOR}) {
    // A fixed walkway to a bridge: a band of windows in ribbed metal. up counts from its floor.
    float rib = abs(fract(vWall.x * 3.2) - 0.5);
    base *= mix(0.80 + 0.30 * smoothstep(0.05, 0.28, rib), 0.95, calm) * (1.0 - 0.22 * smoothstep(0.45, 0.75, dirt));
    float x = abs(fract(vWall.x / 1.6 + 0.5) - 0.5) * 1.6;
    glass = span(up, 0.95, 2.05, w2.y) * (1.0 - clamp((0.05 - x) / w2.x + 0.5, 0.0, 1.0) * min(1.0, 0.1 / w2.x));
    if (glass > 0.0) inside = hall(vec2(vWall.x, up), d, 2.5, 2.3, vWall.w, day, power, 1.0);
  } else if (kind == ${CONCRETE}) {
    base *= (0.86 + 0.24 * dirt) * (1.0 - 0.3 * smoothstep(0.5, 0.8, texture(uNoise, vWall.xy * vec2(0.37, 0.03)).y));
  } else if (kind == ${ROOF}) {
    // Gravel in wide fields.
    vec2 q = abs(fract(vWall.xy / vec2(9.0, 14.0)) - 0.5);
    base *= (0.82 + 0.34 * texture(uNoise, vWall.xy * 0.017).y) * (1.0 - 0.16 * step(0.488, max(q.x, q.y)) * (1.0 - calm));
  } else if (kind == ${SIGN}) {
    base = texture(uSigns, vUv).rgb;
    glow += base * (0.10 * day + uWindows.z * 0.9);
  }
  base = inWeather(base, n.y);
  vec3 c = onApron(base, n, dir, gloss, up, vLand);
  if (glass > 0.0) {
    // Panes mirror the sky and the apron; an open door does not.
    vec3 pane = kind == ${BAYS} && gloss == 0.0 ? vec3(0.0) : onApron(vec3(0.012, 0.016, 0.018), n, dir, 0.07, up, vLand);
    c = mix(c, pane + inside * vec3(0.80, 0.93, 0.92), glass);
  }
  color = vec4(c + glow, 1.0);
}`;

type Color = readonly [number, number, number];
type P3 = readonly [number, number, number];

/** Collects faces. Places are in the space of the airport: x, y and the height above the sea. */
class Builder {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly color: number[] = [];
  readonly wall: number[] = [];
  readonly uv: number[] = [];
  readonly faces: number[] = [];
  private readonly sin: number;
  private readonly cos: number;

  constructor(headingDeg: number) {
    this.sin = Math.sin(headingDeg * DEG);
    this.cos = Math.cos(headingDeg * DEG);
  }

  private turned(x: number, y: number): [number, number] {
    return [x * this.sin - y * this.cos, -(x * this.cos + y * this.sin)];
  }

  corner(p: P3, n: P3, color: Color, kind: number, wall: readonly number[], uv: Corner): number {
    const [east, south] = this.turned(p[0], p[1]);
    // The earth bends away.
    this.position.push(east, p[2] - (p[0] * p[0] + p[1] * p[1]) / (2 * EARTH), south);
    const [ne, ns] = this.turned(n[0], n[1]);
    this.normal.push(ne, n[2], ns);
    this.color.push(...color, kind);
    this.wall.push(...wall);
    this.uv.push(uv[0], uv[1]);
    return this.position.length / 3 - 1;
  }

  /** Four corners; the values of the wall are told for each, or are the same. */
  quad(
    p: readonly P3[],
    n: P3,
    color: Color,
    kind: number,
    wall: readonly number[][],
    uv?: readonly Corner[],
  ): void {
    const plain: Corner[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const k = p.map((q, i) =>
      this.corner(q, n, color, kind, wall[i] ?? wall[0]!, (uv ?? plain)[i]!),
    );
    this.faces.push(k[0]!, k[1]!, k[2]!, k[0]!, k[2]!, k[3]!);
  }

  /** An upright box on a wall: middle at `s` along it and `off` in front of it. */
  box(
    w: Wall,
    s: number,
    off: number,
    wide: number,
    deep: number,
    z0: number,
    z1: number,
    floor: number,
    color: Color,
    kind = PLAIN,
  ): void {
    const at = (u: number, v: number): Corner => [
      w.a[0] + w.along[0] * (s + u) + w.out[0] * (off + v),
      w.a[1] + w.along[1] * (s + u) + w.out[1] * (off + v),
    ];
    const [a, b, c, d] = [
      at(-wide / 2, deep / 2),
      at(wide / 2, deep / 2),
      at(wide / 2, -deep / 2),
      at(-wide / 2, -deep / 2),
    ];
    const back: Corner = [-w.out[0], -w.out[1]];
    const less: Corner = [-w.along[0], -w.along[1]];
    const side = (p: Corner, q: Corner, n: Corner, long: number) =>
      this.quad(
        [
          [...p, z0],
          [...q, z0],
          [...q, z1],
          [...p, z1],
        ],
        [...n, 0],
        color,
        kind,
        [
          [s, z0 - floor, 4, 0],
          [s + long, z0 - floor, 4, 0],
          [s + long, z1 - floor, 4, 0],
          [s, z1 - floor, 4, 0],
        ],
      );
    side(a, b, w.out, wide);
    side(b, c, w.along, deep);
    side(c, d, back, wide);
    side(d, a, less, deep);
    this.quad(
      [
        [...a, z1],
        [...b, z1],
        [...c, z1],
        [...d, z1],
      ],
      [0, 0, 1],
      color,
      kind,
      [[s, z1 - floor, 4, 0]],
    );
    this.quad(
      [
        [...a, z0],
        [...b, z0],
        [...c, z0],
        [...d, z0],
      ],
      [0, 0, -1],
      color,
      kind,
      [[s, z0 - floor, 4, 0]],
    );
  }
}

/** The names of the gates and of the airport, all in one picture: 8 by 14 signs, and two long rows. */
const SIGNS = { size: 2048, across: 8, wide: 256, high: 128, rows: 14 } as const;

function signPicture(gates: readonly string[], title: string): THREE.CanvasTexture {
  const { size, across, wide, high, rows } = SIGNS;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const face = "'Hanken Grotesk', Arial, sans-serif";
  gates.slice(0, across * rows).forEach((name, k) => {
    const [x, y] = [(k % across) * wide, Math.floor(k / across) * high];
    c.fillStyle = '#121416';
    c.fillRect(x, y, wide, high);
    c.fillStyle = '#ffd23c';
    c.font = `700 ${name.length > 3 ? 84 : 102}px ${face}`;
    c.fillText(name, x + wide / 2, y + high / 2 + 5);
  });
  // The title twice: dark on white and white on dark.
  for (const [k, paper, ink] of [
    [0, '#dededa', '#23292e'],
    [1, '#1d2a3a', '#f4f4f0'],
  ] as const) {
    const y = (rows + k) * high;
    c.fillStyle = paper;
    c.fillRect(0, y, size, high);
    c.fillStyle = ink;
    c.font = `600 ${Math.min(100, 2600 / title.length)}px ${face}`;
    c.letterSpacing = '12px';
    c.fillText(title, size / 2, y + high / 2 + 5);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
/** Corners of a part of that picture, from below left around. */
function part(x: number, y: number, w: number, h: number): Corner[] {
  const s = SIGNS.size;
  const [l, r, t, b] = [(x + 1) / s, (x + w - 1) / s, 1 - (y + 1) / s, 1 - (y + h - 1) / s];
  return [
    [l, b],
    [r, b],
    [r, t],
    [l, t],
  ];
}

/** Walls in floors, with all that stands out of them. */
function raise(b: Builder, h: Hall, seed: number): Wall[] {
  const ring = corners(h.ring);
  const walls = wallsOf(ring);
  const { high } = floorsOf(h);
  const { floor, foot, top } = h;
  const [low, roof] = [floor + SERVICE, top - PARAPET];
  const stone = STONE[h.band]!;
  const band = BANDS[h.band]!;
  const skin: Color = h.style === 'fins' ? stone : h.style === 'panels' ? [204, 206, 204] : WHITE;
  const kind = { glass: GLASS, fins: FINS, panels: PANELS }[h.style];
  const step = { glass: 1.5, fins: 3, panels: 12 }[h.style];
  walls.forEach((w, k) => {
    const n: P3 = [...w.out, 0];
    /** Counts along the wall so that whole bays fit. */
    const row = (z0: number, z1: number, color: Color, what: number, bay: number) => {
      const bays = w.length < bay * 0.6 ? 0 : Math.max(1, Math.round(w.length / bay)) * bay;
      const part_ = what === BAYS && !bays ? CONCRETE : what;
      // A wall too short for a window is all frame.
      const [s0, s1] = bays ? [0, bays] : [0, 0.12];
      const number = seed + k * 0.37;
      b.quad(
        [
          [...w.a, z0],
          [...w.b, z0],
          [...w.b, z1],
          [...w.a, z1],
        ],
        n,
        color,
        bays || what === GLASS ? part_ : CONCRETE,
        [
          [s0, z0 - floor, high, number],
          [s1, z0 - floor, high, number],
          [s1, z1 - floor, high, number],
          [s0, z1 - floor, high, number],
        ],
      );
    };
    row(foot, low, stone, BAYS, 6);
    row(low, roof, skin, kind, step);
    row(
      roof,
      top,
      h.style === 'panels' ? band : h.style === 'fins' ? stone : WHITE,
      h.style === 'fins' ? CONCRETE : PLAIN,
      1,
    );
    if (w.length < 4) return;
    if (h.style === 'fins') {
      const fins = Math.max(1, Math.round(w.length / 3));
      for (let i = 0; i <= fins; i++)
        b.box(
          w,
          (i * w.length) / fins,
          0.42,
          0.5,
          0.86,
          low - 0.3,
          roof + 0.05,
          floor,
          [stone[0] + 12, stone[1] + 12, stone[2] + 12],
          CONCRETE,
        );
      b.box(w, w.length / 2, 0.5, w.length + 0.6, 1, low - 0.55, low, floor, stone, CONCRETE);
      b.box(w, w.length / 2, 0.55, w.length + 0.8, 1.1, roof, top + 0.12, floor, stone, CONCRETE);
    } else if (h.style === 'panels') {
      // A roof over the working level, and a colored edge above the windows.
      const posts = Math.max(1, Math.round(w.length / 12));
      b.box(w, w.length / 2, 1.5, w.length, 3, low - 0.35, low - 0.1, floor, STEEL);
      for (let i = 0; i < posts; i++)
        b.box(w, ((i + 0.5) * w.length) / posts, 2.8, 0.22, 0.22, foot, low - 0.35, floor, STEEL);
      b.box(w, w.length / 2, 0.16, w.length + 0.3, 0.34, roof - 0.5, top + 0.1, floor, band);
    } else {
      const posts = Math.max(1, Math.round(w.length / 9));
      for (let i = 0; i < posts; i++) {
        const s = ((i + 0.5) * w.length) / posts;
        b.box(w, s, 1.5, 0.42, 0.42, foot, top - 0.2, floor, WHITE);
        b.box(w, s, 1.2, 0.24, 2.5, top - 0.62, top - 0.05, floor, WHITE);
      }
      b.box(w, w.length / 2, 0.3, w.length, 0.6, low - 0.5, low + 0.05, floor, WHITE);
    }
  });
  // The roof; a thin one of glass halls reaches over the walls.
  const edge = h.style === 'glass' ? wider(ring, 2.7) : ring;
  const lid = (z: number, up: number, color: Color, what: number) => {
    const from = edge.map(([x, y]) =>
      b.corner([x, y, z], [0, 0, up], color, what, [x, y, 4, 0], [0, 0]),
    );
    const flat = edge.map(([x, y]) => new THREE.Vector2(x, y));
    for (const f of THREE.ShapeUtils.triangulateShape(flat, []))
      b.faces.push(...f.map((i) => from[i]!));
  };
  if (h.style === 'glass') {
    lid(top + 0.45, 1, [196, 196, 192], ROOF);
    lid(top, -1, WHITE, PLAIN);
    for (const w of wallsOf(edge))
      b.quad(
        [
          [...w.a, top],
          [...w.b, top],
          [...w.b, top + 0.45],
          [...w.a, top + 0.45],
        ],
        [...w.out, 0],
        WHITE,
        PLAIN,
        [[0, top - floor, 4, 0]],
      );
  } else lid(top - 0.35, 1, [158, 154, 146], ROOF);
  return walls;
}

/** The fixed corridor between a wall and the rotunda of a bridge, on posts. */
function walkway(b: Builder, { corridor, ground }: Bridge): void {
  const [half, floor, high] = [1.45, ground + WALKWAY, 2.75];
  for (let k = 1; k < corridor.length; k++) {
    const [p, q] = [corridor[k - 1]!, corridor[k]!];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (long < 0.4) continue;
    const along: Corner = [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
    // It begins inside of the wall, and its pieces overlap at the bends.
    const more = k === 1 ? 1.2 : 0.9;
    const wall: Wall = {
      ...{ a: [p[0] - along[0] * more, p[1] - along[1] * more], b: q, along },
      ...{ out: [along[1], -along[0]], length: long + more },
    };
    b.box(
      wall,
      wall.length / 2,
      0,
      wall.length,
      2 * half,
      floor - 0.35,
      floor + high,
      floor,
      WHITE,
      CORRIDOR,
    );
    b.box(
      wall,
      wall.length / 2,
      0,
      wall.length + 0.02,
      2 * half + 0.16,
      floor + high,
      floor + high + 0.14,
      floor,
      STEEL,
    );
    const posts = Math.floor(long / 9);
    for (let i = 1; i <= posts; i++)
      b.box(
        wall,
        (wall.length * i) / (posts + 1),
        0,
        0.5,
        0.5,
        ground - 0.5,
        floor - 0.35,
        floor,
        STEEL,
      );
  }
}

/** The terminals of the airports, with signs at their gates. */
export class Terminals {
  readonly material: THREE.ShaderMaterial;
  private readonly fields = new Map<string, { field: TerminalField; gates: readonly Gate[] }>();

  constructor(private readonly uniforms: Record<string, THREE.IUniform>) {
    this.material = this.paint(null);
  }

  /** Each airport has a picture of its own with its signs, all else is shared. */
  private paint(signs: THREE.Texture | null): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { ...this.uniforms, uSigns: { value: signs } },
      side: THREE.DoubleSide,
    });
  }

  use(field: TerminalField, gates: readonly Gate[]): void {
    this.fields.set(field.ident, { field, gates });
  }

  /** All terminals of an airport in one mesh, in the space of what stands there. */
  of(ident: string): THREE.Mesh | null {
    const found = this.fields.get(ident);
    if (!found) return null;
    const { field, gates } = found;
    const b = new Builder(field.at[2]);
    const halls = field.halls.map((h, k) => ({ h, walls: raise(b, h, 11 + 5 * k) }));
    this.hang(
      b,
      halls,
      gates.filter((q) => q.name),
    );
    for (const bridge of planBridges(field.bridges, gates)) walkway(b, bridge);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
    g.setAttribute('aColor', new THREE.Uint8BufferAttribute(b.color, 4));
    g.setAttribute('aWall', new THREE.Float32BufferAttribute(b.wall, 4));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setIndex(b.faces);
    g.computeBoundingSphere();
    const names = gates.flatMap((q) => (q.name ? [q.name] : []));
    return new THREE.Mesh(g, this.paint(signPicture(names, field.title)));
  }

  private hang(b: Builder, halls: { h: Hall; walls: Wall[] }[], gates: readonly Gate[]): void {
    const { across, wide, high, rows, size } = SIGNS;
    const board = (
      at: Corner,
      out: Corner,
      off: number,
      z: number,
      w: number,
      h: number,
      uv: Corner[],
    ) => {
      // Read from outside, left to right.
      const right: Corner = [-out[1], out[0]];
      const p = (u: number, v: number): P3 => [
        at[0] + out[0] * off + right[0] * u,
        at[1] + out[1] * off + right[1] * u,
        z + v,
      ];
      b.quad(
        [p(-w / 2, -h / 2), p(w / 2, -h / 2), p(w / 2, h / 2), p(-w / 2, h / 2)],
        [...out, 0],
        WHITE,
        SIGN,
        [[0, z, 4, 0]],
        uv,
      );
    };
    /** How often a wall has a gate, to find the one that gets the name of the airport. */
    const busy = new Map<Wall, number>();
    gates.slice(0, across * rows).forEach((gate, k) => {
      const sign = signAt(gate, halls);
      if (!sign) return;
      const { h, walls } = halls[sign.hall]!;
      const z = h.floor + Math.min(10.4, h.top - h.floor - PARAPET - 1.1);
      const off = h.style === 'glass' ? 2.1 : h.style === 'fins' ? 1.35 : 0.75;
      const wall = walls.find(
        (w) =>
          Math.abs((sign.at[0] - w.a[0]) * w.out[0] + (sign.at[1] - w.a[1]) * w.out[1]) < 0.01 &&
          w.out[0] === sign.out[0] &&
          w.out[1] === sign.out[1],
      )!;
      busy.set(wall, (busy.get(wall) ?? 0) + 1);
      const s = (sign.at[0] - wall.a[0]) * wall.along[0] + (sign.at[1] - wall.a[1]) * wall.along[1];
      b.box(wall, s, off - 0.2, 3.2, 0.34, z - 0.95, z + 0.95, h.floor, DARK);
      board(
        sign.at,
        sign.out,
        off,
        z,
        3,
        1.5,
        part((k % across) * wide, Math.floor(k / across) * high, wide, high),
      );
    });
    for (const { h, walls } of halls) {
      // The two longest walls with aircraft in front of them.
      const those = walls
        .filter((w) => busy.has(w) && w.length > 42)
        .toSorted((p, q) => q.length - p.length)
        .slice(0, 2);
      for (const w of those) {
        const at: Corner = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
        const glassy = h.style === 'glass';
        const uv = part(0, (rows + (h.style === 'panels' ? 1 : 0)) * high, size, high);
        if (glassy) board(at, w.out, 2.75, h.top + 1.5, 32, 2, uv);
        else board(at, w.out, h.style === 'fins' ? 1.13 : 0.36, h.top - PARAPET / 2, 20, 1.25, uv);
      }
    }
  }

  dispose(): void {
    this.material.dispose();
  }
}
