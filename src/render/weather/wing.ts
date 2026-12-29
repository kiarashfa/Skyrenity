import * as THREE from 'three';
import type { Vec3 } from '../../sim/math/geo.ts';
import { GLSL_DEPTH } from '../glsl.ts';
import { DEPTH_KEYS, pick, type Shared } from '../shared.ts';

type Numbers = ArrayLike<number>;
/** A wing or a tailplane cut into strips, as the flight model has it. Body axes: ahead, right, down. */
export interface StripSet {
  count: number;
  width: number;
  /** Quarter-chord points from the datum, and the way up across chord and span. */
  x: Numbers;
  y: Numbers;
  z: Numbers;
  upY: Numbers;
  upZ: Numbers;
  chord: Numbers;
  /** Speed through the air, m/s. */
  u: Numbers;
  v: Numbers;
  w: Numbers;
  /** Newtons, share of the flow that holds on to the surface, and angle left before it lets go, rad. */
  lift: Numbers;
  attached: Numbers;
  margin: Numbers;
}

/** What the picture needs of the flight. */
export interface WingAir {
  sets: readonly StripSet[];
  cg: Vec3;
  /** Strength of the whirls behind the tips, m2/s, and half of the way between the tips, m. */
  whirl: number;
  half: number;
  /** Mean wind, m/s to the east and south. */
  wind: { x: number; z: number };
}

/** Texels for each strip, and the most strips there are. */
const DATA = 4;
const ROWS = 48;
/** Height of the picture of the lift for a newton on each meter of the span, m, and the most of it. */
const SCALE = 0.00105;
const TALL = 4.2;

/** Whirls: points along the way of each, seconds between two, and how long they last. */
const POINTS = 150;
const EVERY = 0.2;
const LASTS = 26;
/** Threads around each whirl, and pieces along one. */
const THREADS = 5;
const PIECES = 420;

const COLOR = /* glsl */ `
const vec3 GOOD = vec3(0.14, 0.95, 0.52);
const vec3 CLOSE = vec3(1.6, 0.72, 0.05);
const vec3 LOOSE = vec3(1.9, 0.10, 0.04);
vec3 stateOf(float attached, float margin) {
  vec3 c = mix(CLOSE, GOOD, smoothstep(0.02, 0.10, margin));
  return mix(LOOSE, c, smoothstep(0.35, 0.9, attached));
}`;

const VERTEX = /* glsl */ `
/** Kind of piece, its strip or place along the span, and a place along it. */
in vec4 aPiece;
/** First and last strip of its surface. */
in vec2 aRange;
uniform highp sampler2D uStrips;
uniform mat4 uPlace;
uniform float uClock;
uniform float uPixel;
uniform float uShown;
out vec3 vInk;
out float vShown;
out float vAcross;
out float vAway;
${COLOR}
vec4 read(int row, int k) { return texelFetch(uStrips, ivec2(k, row), 0); }
struct Strip { vec3 at; float chord; vec3 up; float attached; vec3 back; float speed; float lift; float margin; float side; };
/** Strips are joined to one surface; beyond the last one the lift goes out. */
Strip strip(float e) {
  float k = clamp(floor(e), aRange.x, aRange.y - 1.0);
  float f = e - k;
  int a = int(k), b = a + 1;
  float g = clamp(f, 0.0, 1.0);
  Strip s;
  vec4 p = mix(read(a, 0), read(b, 0), f);
  vec4 q = mix(read(a, 1), read(b, 1), g);
  vec4 r = mix(read(a, 2), read(b, 2), g);
  vec4 t = mix(read(a, 3), read(b, 3), g);
  s.at = p.xyz; s.chord = p.w;
  s.up = q.xyz; s.attached = q.w;
  s.back = r.xyz; s.speed = r.w;
  s.side = t.x < 0.0 ? -1.0 : 1.0;
  s.lift = t.x * (1.0 - smoothstep(0.0, 0.5, max(aRange.x - e, e - aRange.y)));
  s.margin = t.y;
  return s;
}
float tallOf(float lift) {
  float h = lift * ${SCALE.toFixed(6)};
  return ${TALL.toFixed(1)} * tanh(h / ${TALL.toFixed(1)});
}
vec3 footOf(Strip s) { return s.at + s.up * s.side * 0.09 * s.chord; }
vec3 topOf(Strip s) { return footOf(s) + s.up * tallOf(s.lift); }
/** The way of the air past a strip: over the wing, down behind it, and torn once it lets go. */
vec3 flow(Strip s, float t) {
  float x = t * 4.6 - 1.3;
  float over = 0.17 * exp(-pow((x - 0.12) / 0.55, 2.0)) + 0.03;
  float behind = max(0.0, x - 0.5);
  float turned = s.lift / max(60.0, s.speed * s.speed * 14.0);
  vec3 p = s.at + s.back * x * s.chord + s.up * s.chord * (over - behind * turned);
  float torn = (1.0 - s.attached) * smoothstep(0.0, 0.9, x + 0.1);
  float n = uClock * 9.0 - x * 5.0 + s.at.x * 3.1;
  p += s.up * s.chord * torn * (0.22 + 0.2 * sin(n) + 0.14 * sin(n * 2.3 + 1.0)) * (0.5 + 0.5 * x);
  p.x += s.chord * torn * 0.2 * sin(n * 1.7 + 2.0) * x;
  return p;
}
void main() {
  int kind = int(aPiece.x + 0.5);
  float t = aPiece.z, side = aPiece.w;
  Strip s = strip(aPiece.y);
  vInk = stateOf(s.attached, s.margin);
  vAcross = side;
  vec3 p, way;
  float wide = 1.6;
  if (kind == 0) {
    // The curtain between the wing and the line of the lift.
    p = mix(footOf(s), topOf(s), t);
    vAcross = 0.0;
    vShown = 0.10 + 0.22 * t;
  } else if (kind == 1) {
    p = topOf(s);
    way = topOf(strip(aPiece.y + 0.1)) - topOf(strip(aPiece.y - 0.1));
    vShown = 1.0;
    wide = 2.6;
  } else if (kind == 2) {
    vec3 a = footOf(s), b = topOf(s);
    float head = min(0.24, 0.45 * distance(a, b));
    way = b - a;
    vec3 dir = way / max(1e-4, length(way));
    // The last third of the pieces is the point of the arrow.
    p = t < 0.75 ? mix(a, b - dir * head, t / 0.75) : mix(b - dir * head, b, (t - 0.75) / 0.25);
    wide = 1.5;
    vShown = 0.85;
  } else {
    p = flow(s, t);
    way = flow(s, t + 0.01) - flow(s, t - 0.01);
    // Short pieces run along each line, as fast as they can still be followed.
    float run = fract(t * 2.0 - uClock * s.speed * 0.022 + fract(aPiece.y * 0.618));
    vShown = (0.16 + 0.84 * smoothstep(0.45, 0.95, run) * (1.0 - smoothstep(0.95, 1.0, run)))
      * smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.6, 1.0, t)) * smoothstep(8.0, 20.0, s.speed);
    vInk = mix(vec3(0.75, 0.92, 1.0), vInk, 1.0 - smoothstep(0.6, 0.98, s.attached) * smoothstep(0.02, 0.10, s.margin));
    wide = 1.7;
  }
  vec4 w = uPlace * vec4(p, 1.0);
  if (kind > 0) {
    vec3 across = cross(mat3(uPlace) * way, w.xyz);
    float size = length(across);
    if (size > 1e-7) {
      float away = length(w.xyz);
      float half_ = max(0.008, away * uPixel * wide);
      if (kind == 2 && t >= 0.75) half_ = max(0.05, half_ * 3.2) * (1.0 - t) * 4.0;
      w.xyz += across / size * side * half_;
    }
  }
  vShown *= uShown * smoothstep(0.4, 1.6, length(w.xyz));
  vec4 seen = viewMatrix * w;
  vAway = -seen.z;
  gl_Position = projectionMatrix * seen;
}`;

const FRAGMENT = /* glsl */ `
in vec3 vInk;
in float vShown;
in float vAcross;
in float vAway;
out vec4 color;
uniform sampler2D uDepth;
uniform float uExposure;
uniform float uNight;
${GLSL_DEPTH}
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  // What stands on the wing begins in its skin, so a hand's breadth is forgiven.
  if (isCockpit(d) || (!isSky(d) && worldDepth(d) < vAway - 0.12)) discard;
  float r = abs(vAcross);
  float edge = fwidth(vAcross) + 1e-4;
  float a = clamp(vShown, 0.0, 1.0) * (1.0 - smoothstep(1.0 - edge, 1.0, r));
  color = vec4(vInk * (1.0 + 1.2 * uNight) / uExposure, 1.0) * a;
}`;

const WAKE_VERTEX = /* glsl */ `
/** Place along the whirl from 0 at the wing, side of the ribbon, which tip, and turn of the thread. */
in vec4 aPiece;
uniform highp sampler2D uWake;
uniform vec3 uEye;
uniform float uClock;
uniform float uPixel;
uniform float uShown;
/** Newest point, and how far the time has gone on since it was set, shares of a step. */
uniform vec2 uNewest;
out vec3 vInk;
out float vShown;
out float vAcross;
out float vAway;
vec4 point(float back, int row) {
  int k = int(uNewest.x) - int(back);
  return texelFetch(uWake, ivec2((k + ${2 * POINTS}) % ${POINTS}, row), 0);
}
/** Middle of the whirl, its strength, and its age, some points behind the aircraft. */
void core(float back, int tip, out vec3 at, out float whirl, out float age) {
  float k = floor(back), f = back - k;
  vec4 a = point(k, tip), b = point(k + 1.0, tip);
  vec4 c = point(k, tip + 2), d = point(k + 1.0, tip + 2);
  age = uClock - mix(a.w, b.w, f);
  at = mix(a.xyz + c.xyz * (uClock - a.w), b.xyz + d.xyz * (uClock - b.w), f);
  whirl = a.w < 0.0 || b.w < 0.0 ? 0.0 : mix(c.w, d.w, f);
}
vec3 threadAt(float back, int tip, float turn, out float whirl, out float age, out float rise) {
  vec3 at, ahead;
  float w2, a2;
  core(back, tip, at, whirl, age);
  core(back + 0.5, tip, ahead, w2, a2);
  vec3 way = normalize(at - ahead + vec3(1e-5, 0.0, 0.0));
  vec3 right = normalize(cross(way, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, way);
  // Threads far from the middle go around more slowly, and the whirl grows with its age.
  float r2 = 0.10 + 0.055 * age;
  float angle = turn + abs(whirl) / (6.2832 * 0.055) * log(1.0 + 0.55 * age) * 0.42;
  // Seen from behind the left one turns clockwise, the right one the other way.
  float hand = tip == 0 ? 1.0 : -1.0;
  vec3 out_ = right * cos(angle * hand) - up * sin(angle * hand);
  rise = -hand * cos(angle * hand);
  return at + out_ * sqrt(r2) * smoothstep(0.0, 0.35, age);
}
void main() {
  int tip = int(aPiece.z + 0.5);
  // Close to the aircraft the pieces are short.
  float back = pow(aPiece.x, 1.7) * ${(POINTS - 3).toFixed(1)};
  float whirl, age, rise, a, b, c;
  vec3 p = threadAt(back, tip, aPiece.w, whirl, age, rise) - uEye;
  vec3 q = threadAt(back + 0.05, tip, aPiece.w, a, b, c) - uEye;
  float away = length(p);
  vec3 across = cross(q - p, p);
  float size = length(across);
  gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  float strong = smoothstep(2.0, 14.0, whirl);
  float shown = uShown * strong * (1.0 - smoothstep(${(LASTS * 0.45).toFixed(1)}, ${LASTS.toFixed(1)}, age)) * smoothstep(2.5, 9.0, away);
  if (size < 1e-7 || shown < 0.004) return;
  p += across / size * aPiece.y * max(0.012, away * uPixel * 1.35);
  vAcross = aPiece.y;
  vInk = mix(vec3(0.06, 0.52, 1.7), vec3(1.7, 0.50, 0.03), smoothstep(-0.35, 0.35, rise));
  vShown = 0.8 * shown;
  vec4 seen = viewMatrix * vec4(p, 1.0);
  vAway = -seen.z;
  gl_Position = projectionMatrix * seen;
}`;

const look = {
  ...{ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, transparent: true },
  ...{ depthTest: false, depthWrite: false, blending: THREE.CustomBlending },
  ...{ blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor },
} as const;

/** Joins pairs of points to a band. */
function band(index: number[], first: number, pairs: number): void {
  for (let k = 0; k < pairs - 1; k++) {
    const a = first + 2 * k;
    index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
}

/** Curtain, line, arrows and threads of air for surfaces with these numbers of strips. */
function pieces(counts: readonly number[]): THREE.BufferGeometry {
  const [piece, range, index]: [number[], number[], number[]] = [[], [], []];
  let first = 0;
  for (const count of counts) {
    const last = first + count - 1;
    const add = (kind: number, places: [e: number, t: number][], sides: boolean) => {
      band(index, piece.length / 4, places.length);
      for (const [e, t] of places) {
        for (const s of [-1, 1]) {
          piece.push(kind, e, sides ? t : (s + 1) / 2, s);
          range.push(first, last);
        }
      }
    };
    const along = Array.from({ length: count * 3 + 1 }, (_, k): [number, number] => [
      first - 0.5 + k / 3,
      0,
    ]);
    add(0, along, false);
    add(1, along, true);
    for (let e = first; e <= last; e++) {
      add(
        2,
        [0, 0.75, 0.75, 1].map((t, k): [number, number] => [e, k === 1 ? 0.7499 : t]),
        true,
      );
      // The tail needs fewer lines of air than the wing.
      if (counts.length > 1 && count < 10 && e % 2) continue;
      const line = Array.from({ length: 49 }, (_, k): [number, number] => [e, k / 48]);
      add(3, line, true);
    }
    first = last + 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(new Float32Array(piece.length * 0.75), 3),
  );
  g.setAttribute('aPiece', new THREE.Float32BufferAttribute(piece, 4));
  g.setAttribute('aRange', new THREE.Float32BufferAttribute(range, 2));
  g.setIndex(index);
  return g;
}

function whirls(): THREE.BufferGeometry {
  const [piece, index]: [number[], number[]] = [[], []];
  for (const tip of [0, 1]) {
    for (let n = 0; n < THREADS; n++) {
      band(index, piece.length / 4, PIECES);
      for (let k = 0; k < PIECES; k++) {
        for (const s of [-1, 1]) {
          piece.push(k / (PIECES - 1), s, tip, (n * 2 * Math.PI) / THREADS);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(new Float32Array(piece.length * 0.75), 3),
  );
  g.setAttribute('aPiece', new THREE.Float32BufferAttribute(piece, 4));
  g.setIndex(index);
  return g;
}

/**
 * The air at the aircraft itself: how much each strip of wing and tail lifts, how the air runs over it and
 * lets go in a stall, and the whirls that trail behind the tips. All of it are numbers of the flight model.
 */
export class WingPicture {
  readonly group = new THREE.Group();
  private readonly body: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly wake: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly strips = new Float32Array(ROWS * DATA * 4);
  private readonly stripPicture;
  /** Left and right tip with the time, then the way of the air there with the strength. */
  private readonly path = new Float32Array(POINTS * 4 * 4).fill(-1);
  private readonly pathPicture;
  private readonly u;
  private shape = '';
  private clock = 0;
  private newest = 0;
  private since = 0;

  constructor(shared: Shared, depth: { value: THREE.Texture | null }) {
    const picture = (data: Float32Array<ArrayBuffer>, w: number, h: number) => {
      const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
      t.needsUpdate = true;
      return t;
    };
    this.stripPicture = picture(this.strips, DATA, ROWS);
    this.pathPicture = picture(this.path, POINTS, 4);
    this.u = {
      uStrips: { value: this.stripPicture },
      uWake: { value: this.pathPicture },
      uPlace: { value: new THREE.Matrix4() },
      uEye: { value: new THREE.Vector3() },
      uClock: { value: 0 },
      uPixel: { value: 0.001 },
      uShown: { value: 0 },
      uNewest: { value: new THREE.Vector2() },
      uDepth: depth,
    };
    const uniforms = { ...pick(shared, 'uExposure', 'uNight', ...DEPTH_KEYS), ...this.u };
    const mesh = (g: THREE.BufferGeometry, vertexShader: string) => {
      const paint = new THREE.ShaderMaterial({
        ...{ ...look, uniforms, vertexShader, fragmentShader: FRAGMENT },
      });
      const m = new THREE.Mesh(g, paint);
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    this.wake = mesh(whirls(), WAKE_VERTEX);
    this.body = mesh(new THREE.BufferGeometry(), VERTEX);
    this.group.visible = false;
  }

  /** The origin of the local axes has moved. */
  shift(by: Vec3): void {
    for (let k = 0; k < POINTS * 2; k++) {
      this.path[4 * k]! -= by.x;
      this.path[4 * k + 1]! -= by.y;
      this.path[4 * k + 2]! -= by.z;
    }
    this.pathPicture.needsUpdate = true;
  }

  /** The aircraft is somewhere else: what trailed behind it does not come along. */
  cut(): void {
    for (let k = 0; k < POINTS * 2; k++) this.path[4 * k + 3] = -1;
    this.pathPicture.needsUpdate = true;
  }

  /** `place` puts the axes of the shape into the world around the eye. */
  update(
    air: WingAir | null,
    place: THREE.Matrix4,
    eye: THREE.Vector3,
    dt: number,
    pixel: number,
    shown: number,
  ): void {
    if (!air || shown <= 0) {
      if (this.group.visible) this.cut();
      this.group.visible = false;
      return;
    }
    const { u } = this;
    this.group.visible = true;
    this.clock += dt;
    u.uClock.value = this.clock;
    u.uShown.value = shown;
    u.uPixel.value = pixel;
    u.uEye.value.copy(eye);
    u.uPlace.value.copy(place);
    this.readStrips(air);
    if (dt > 0) this.trail(air, place, eye, dt);
  }

  private readStrips({ sets, cg }: WingAir): void {
    const counts = sets.map((s) => s.count);
    if (counts.join() !== this.shape) {
      this.shape = counts.join();
      this.body.geometry.dispose();
      this.body.geometry = pieces(counts);
    }
    const { strips } = this;
    let k = 0;
    for (const s of sets) {
      for (let i = 0; i < s.count; i++) {
        const speed = Math.hypot(s.u[i]!, s.v[i]!, s.w[i]!);
        const per = speed > 1 ? 1 / speed : 0;
        // From the axes of flight to those of the shapes: right, up, back.
        strips.set([s.y[i]! - cg.y, cg.z - s.z[i]!, cg.x - s.x[i]!, s.chord[i]!], k);
        strips.set([s.upY[i]!, -s.upZ[i]!, 0, s.attached[i]!], k + 4);
        strips.set([-s.v[i]! * per, s.w[i]! * per, per ? s.u[i]! * per : 1, speed], k + 8);
        strips.set([s.lift[i]! / s.width, s.margin[i]!, 0, 0], k + 12);
        k += 4 * DATA;
      }
    }
    this.stripPicture.needsUpdate = true;
  }

  /** Lays the next point of both whirls; the last one moves with the tips until the next is due. */
  private trail(
    { sets, cg, whirl, half, wind }: WingAir,
    place: THREE.Matrix4,
    eye: THREE.Vector3,
    dt: number,
  ): void {
    const { path, u } = this;
    const wing = sets[0]!;
    this.since += dt;
    if (this.since >= EVERY) {
      this.since %= EVERY;
      this.newest = (this.newest + 1) % POINTS;
    }
    // Each whirl pushes the other one down.
    const sink = whirl / (2 * Math.PI * half * 1.57);
    for (const tip of [0, 1]) {
      const i = tip ? wing.count - 1 : 0;
      const p = new THREE.Vector3(
        (wing.y[i]! - cg.y) * 1.02,
        cg.z - wing.z[i]!,
        cg.x - wing.x[i]! + wing.chord[i]! * 0.75,
      )
        .applyMatrix4(place)
        .add(eye);
      path.set([p.x, p.y, p.z, this.clock], 4 * (tip * POINTS + this.newest));
      path.set([wind.x, -sink, wind.z, whirl], 4 * ((tip + 2) * POINTS + this.newest));
    }
    u.uNewest.value.set(this.newest, this.since / EVERY);
    this.pathPicture.needsUpdate = true;
  }

  dispose(): void {
    for (const m of [this.body, this.wake]) {
      m.geometry.dispose();
      m.material.dispose();
    }
    this.stripPicture.dispose();
    this.pathPicture.dispose();
  }
}
