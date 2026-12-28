import { GLSL_CLOUD_SHADOW, GLSL_LIGHT } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_PHOTO } from '../terrain/ground.ts';

/** Squares of the map with trees that can be in memory at a time. */
export const SLOTS = 56;
/** Trees that one entry of the list draws at most. */
export const BUNCH = 16;
/** Places for trees in a layer of the texture. */
export const LAYER = [192, 128] as const;

const OCTAHEDRON = /* glsl */ `
const float FRAMES = 8.0;
const float EXTENT = 1.4284;
/** Direction toward the eye that a picture was taken from. */
vec3 frameSide(vec2 f) {
  vec2 q = f / (FRAMES - 1.0) * 2.0 - 1.0;
  vec2 a = vec2(q.x + q.y, q.x - q.y) * 0.5;
  return normalize(vec3(a.x, max(0.0, 1.0 - abs(a.x) - abs(a.y)), a.y));
}
/** Place on the picture taken from f of a point p that is seen along d. */
vec2 onFrame(vec2 f, vec3 p, vec3 d) {
  vec3 s = frameSide(f);
  p -= d * (dot(p, s) / max(dot(d, s), 0.2));
  vec3 right = normalize(vec3(s.z, 0.0, -s.x));
  vec3 up = cross(s, right);
  return vec2(dot(p, right), -dot(p, up)) / EXTENT * 0.5 + 0.5;
}`;

/** What the texture tells about a tree, and the light where it stands. */
const TREE = /* glsl */ `
precision highp usampler2DArray;
uniform usampler2DArray uTrees;
/** For each slot the middle of the square, seen from the eye, and its edges toward east and south. */
uniform vec3 uSquares[${SLOTS * 3}];
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
/** Own color of each kind. */
uniform vec3 uKindColor[8];
/** Share of the color that comes from the aerial picture, width of the crowns. */
uniform vec2 uTreeLook;
flat out vec3 vColor;
flat out float vKind;
flat out vec3 vLit;
flat out vec3 vLamps;
/** Share of the tree that this way of drawing shows. */
flat out float vShown;
${GLSL_CLOUD_SHADOW}
${GLSL_PHOTO}
${GLSL_LAND}
struct Tree {
  int kind;
  vec3 foot;
  /** Radius and height, m. */
  vec2 size;
  /** Cosine and sine of its turn. */
  vec2 turn;
  /** Two numbers by chance. */
  vec2 chance;
  vec3 photo;
};
Tree readTree(int number, int slot) {
  uvec4 t = texelFetch(uTrees, ivec3(number % ${LAYER[0]}, number / ${LAYER[0]}, slot), 0);
  vec2 at = vec2(float(t.x & 0xffffu), float(t.x >> 16)) / 32768.0 - 0.5;
  Tree r;
  r.kind = int(t.y >> 24);
  r.foot = uSquares[slot * 3] + uSquares[slot * 3 + 1] * at.x + uSquares[slot * 3 + 2] * at.y;
  r.foot.y += float(t.y & 0xffffu) * 0.1 - 100.0;
  float height = float((t.y >> 16) & 255u) * 0.4;
  r.photo = vec3(float(t.z & 255u), float((t.z >> 8) & 255u), float((t.z >> 16) & 255u)) / 255.0;
  r.chance = vec2(float(t.w & 0xffffu), float(t.w >> 16)) / 65536.0;
  float radius = float(t.z >> 24) * 0.05 * uTreeLook.y;
  // Redwoods stand close, and only their tops are told apart from above.
  if (r.kind == 4) radius = max(radius * 1.25, height * (0.115 + 0.05 * r.chance.y));
  radius = min(radius, height * (r.kind == 0 || r.kind == 6 ? 0.9 : 0.6));
  r.size = vec2(radius, height);
  float a = r.chance.x * 6.2832;
  r.turn = vec2(cos(a), sin(a));
  return r;
}
/** From the axes of a tree to those of the map. */
vec3 turned(vec2 cs, vec3 v) { return vec3(cs.x * v.x + cs.y * v.z, v.y, cs.x * v.z - cs.y * v.x); }
void lightTree(Tree t) {
  vKind = float(t.kind);
  // Needles are dark, whatever the picture says.
  bool needles = t.kind == 4 || t.kind == 5 || t.kind == 6;
  vec3 seen = fromPhoto(pow(t.photo, vec3(2.2)));
  // Shadows and grass beside a tree get into its pixel: only a part of the color is believed.
  float light = dot(seen, vec3(0.2126, 0.7152, 0.0722));
  seen *= clamp(light * (needles ? 0.8 : 1.0), 0.022, needles ? 0.05 : 0.08) / max(light, 0.001);
  // Leaves in the shade look blue from above.
  seen.b = min(seen.b, seen.g * 0.6);
  vColor = mix(uKindColor[t.kind], max(seen, 0.0) * vec3(0.96, 1.03, 0.85), uTreeLook.x);
  vColor *= 0.82 + 0.36 * t.chance.y;
  vColor.r *= 0.92 + 0.2 * t.chance.x;
  vec2 land = landLight(uLandEye + t.foot.xz * uLandMeter);
  float back = max(dot(normalize(t.foot + vec3(0.0, t.size.y * 0.5, 0.0)), uSunDir), 0.0);
  // Most of the crown counts, a step toward the sun, so that a tree does not lie in its own shadow.
  vec3 out_ = uSunDir * (t.size.x * 1.3 + 1.0) + vec3(0.0, t.size.y * 0.3, 0.0);
  float shade = sceneShadow(t.foot + out_, vec3(0.0)) * 0.5 + sceneShadow(t.foot + out_ + vec3(0.0, t.size.y * 0.45, 0.0), vec3(0.0)) * 0.5;
  // Crowns side by side never shade each other whole: gaps and thin leaves let some sun through.
  shade = mix(0.45, 1.0, shade);
  vLit = vec3(land.x * cloudShadow(t.foot) * shade, land.y, back * back * back);
  vLamps = lampLight(t.foot, t.size.y * 0.35);
}`;

/** Trees as the sun sees them: flat pictures turned to it. */
export const TREE_CAST_VERTEX = /* glsl */ `
in vec4 aBunch;
uniform float uFar;
out vec2 vUv;
flat out vec2 vFrame;
${TREE}
${OCTAHEDRON}
void main() {
  int corner = gl_VertexID & 3;
  float nth = aBunch.y + float(gl_VertexID >> 2);
  float grow = clamp((aBunch.z - nth) / (1.0 + 0.2 * aBunch.z), 0.0, 1.0);
  gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  int slot = int(aBunch.w);
  if (grow <= 0.0 || float(gl_VertexID >> 2) > (aBunch.w - float(slot)) * 32.0 - 0.5) return;
  Tree t = readTree(int(aBunch.x) + (gl_VertexID >> 2), slot);
  grow *= 1.0 - smoothstep(uFar * 0.86, uFar, length(t.foot));
  if (grow <= 0.0) return;
  t.size.y *= grow;
  vKind = float(t.kind);
  vec3 size = vec3(t.size.x, t.size.y * 0.5, t.size.x);
  vec2 cs = t.turn;
  vec3 d = vec3(cs.x * uSunDir.x - cs.y * uSunDir.z, uSunDir.y, cs.y * uSunDir.x + cs.x * uSunDir.z) / size;
  d = normalize(vec3(d.x + 1.0e-4, max(d.y, 0.0), d.z));
  vec3 right = normalize(vec3(d.z, 0.0, -d.x));
  vec3 up = cross(d, right);
  float tall = min(1.4, up.y + length(up.xz) * 0.96);
  vec2 q = vec2(corner == 0 || corner == 3 ? -1.0 : 1.0, corner < 2 ? -1.0 : 1.0);
  vec3 box = right * q.x * 1.03 + up * q.y * tall;
  vec3 a = d / (abs(d.x) + abs(d.y) + abs(d.z));
  vFrame = floor((vec2(a.x + a.z, a.x - a.z) * 0.5 + 0.5) * (FRAMES - 1.0) + 0.5);
  vUv = onFrame(vFrame, box, d);
  vec3 p = t.foot + vec3(0.0, t.size.y * 0.5 - 0.25, 0.0) + turned(cs, box * size);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

export const TREE_CAST_FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
in vec2 vUv;
flat in vec2 vFrame;
flat in float vKind;
uniform sampler2DArray uTreePictures;
void main() {
  if (texture(uTreePictures, vec3((vFrame + clamp(vUv, 0.012, 0.988)) / 8.0, vKind)).a < 0.42) discard;
}`;

const LEAVES = /* glsl */ `
flat in vec3 vColor;
flat in float vKind;
flat in vec3 vLit;
flat in vec3 vLamps;
flat in float vShown;
/** Light through leaves, depth of the hollows. */
uniform vec2 uLeaves;
uniform vec3 uSunDir;
${GLSL_LIGHT}
/** open tells how much sky a leaf sees, leaf is 0 for wood. */
vec3 leaves(vec3 n, float open, float leaf) {
  float hollow = mix(1.0 - uLeaves.y, 1.0, open);
  float sun = dot(n, uSunDir);
  float direct = max(sun * 0.86 + 0.14, 0.0) * mix(0.35, 1.12, open);
  // Leaves let some light through: trees before a low sun glow at their edges.
  vec3 through = vColor * vec3(1.5, 1.35, 0.5) * uLeaves.x * (0.25 * max(-sun, 0.0) + vLit.z * 1.3) * open;
  vec3 base = mix(vec3(0.115, 0.09, 0.066), vColor * mix(vec3(0.86, 0.92, 0.95), vec3(1.10, 1.06, 0.92), open), leaf);
  base = mix(base, inWeather(base, n.y * 0.6 + 0.35), mix(0.35, 1.0, open));
  // Without the sun, light of the sky wanders from leaf to leaf into the hollows.
  float sky = hollow * mix(1.0 + 0.7 * leaf, 1.0, clamp(vLit.x, 0.0, 1.0));
  vec3 c = base * (uSunColor * direct * vLit.x + ambient(n) * sky * vLit.y + vLamps * hollow * 0.7);
  return c + through * uSunColor * vLit.x * leaf;
}
float grainAt(vec2 at) { return fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715)))); }`;

/** Far trees: a flat picture for each, turned to the eye. */
export const TREE_VERTEX = /* glsl */ `
/** First tree of the bunch, its number within the field, how many of the field are shown, slot and length. */
in vec4 aBunch;
uniform float uFar;
/** Up to here trees are models, m. */
uniform float uNear;
out vec2 vUvA;
out vec2 vUvB;
out vec2 vUvC;
flat out vec2 vFrameA;
flat out vec2 vFrameB;
flat out vec2 vFrameC;
flat out vec3 vShare;
flat out vec4 vTurn;
/** Size of the picture on the tree, m. */
flat out vec2 vLeaf;
${TREE}
${OCTAHEDRON}
void main() {
  int corner = gl_VertexID & 3;
  float nth = aBunch.y + float(gl_VertexID >> 2);
  // The last ones of a field that still show grow out of the ground.
  float grow = clamp((aBunch.z - nth) / (1.0 + 0.2 * aBunch.z), 0.0, 1.0);
  gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  // The last bunch of a field may be shorter; the slot carries that as its fraction.
  int slot = int(aBunch.w);
  float most = (aBunch.w - float(slot)) * 32.0;
  if (grow <= 0.0 || float(gl_VertexID >> 2) > most - 0.5) return;
  Tree t = readTree(int(aBunch.x) + (gl_VertexID >> 2), slot);
  float dist = length(t.foot);
  grow *= 1.0 - smoothstep(uFar * 0.86, uFar, dist);
  vShown = smoothstep(uNear * 0.8, uNear, dist);
  if (grow <= 0.0 || vShown <= 0.0) return;
  t.size.y *= grow;
  // Where only the largest are drawn, they stand for the others too.
  t.size.x = min(t.size.x * (1.0 + 0.22 * smoothstep(900.0, 3000.0, dist)), t.size.y * 0.9);
  float radius = t.size.x;
  float height = t.size.y;
  vec3 size = vec3(radius, height * 0.5, radius);
  vec3 middle = t.foot + vec3(0.0, height * 0.5 - 0.25, 0.0);
  vec2 cs = t.turn;
  // The eye as the tree sees it, in the box from -1 to 1 that all trees are pictured in.
  vec3 d = -middle;
  d = vec3(cs.x * d.x - cs.y * d.z, d.y, cs.y * d.x + cs.x * d.z) / size;
  d.y = max(d.y, 0.0);
  d = normalize(d + vec3(1.0e-4, 0.0, 0.0));
  vec3 right = normalize(vec3(d.z, 0.0, -d.x));
  vec3 up = cross(d, right);
  float tall = min(1.4, up.y + length(up.xz) * 0.96);
  vec2 q = vec2(corner == 0 || corner == 3 ? -1.0 : 1.0, corner < 2 ? -1.0 : 1.0);
  vec3 box = right * q.x * 1.03 + up * q.y * tall;

  vec3 a = d / (abs(d.x) + abs(d.y) + abs(d.z));
  vec2 grid = (vec2(a.x + a.z, a.x - a.z) * 0.5 + 0.5) * (FRAMES - 1.0);
  vec2 cell = min(floor(grid), FRAMES - 2.0);
  vec2 f = grid - cell;
  vFrameA = cell;
  vFrameC = cell + 1.0;
  vFrameB = cell + (f.x > f.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  vShare = vec3(1.0 - max(f.x, f.y), abs(f.x - f.y), min(f.x, f.y));
  // Mostly the nearest picture: three of equal weight would blur the leaves.
  vShare *= vShare * vShare;
  vShare /= vShare.x + vShare.y + vShare.z;
  if (dist > 420.0) {
    // One picture is enough where nobody sees it change; each tree changes at its own time.
    vec3 w = vShare + vec3(t.chance, fract(t.chance.x + t.chance.y)) * 0.25;
    if (w.y >= w.x && w.y >= w.z) vFrameA = vFrameB;
    else if (w.z > w.x) vFrameA = vFrameC;
    vShare = vec3(1.0, 0.0, 0.0);
  }
  vUvA = onFrame(vFrameA, box, d);
  vUvB = onFrame(vFrameB, box, d);
  vUvC = onFrame(vFrameC, box, d);

  vec3 vPos = middle + turned(cs, box * size);
  vLeaf = vec2(radius, mix(radius, height * 0.5, length(right.xz) * up.y)) * 2.857;
  vTurn = vec4(cs, t.chance.y, dist);
  lightTree(t);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

/** Trees near the eye: many small twigs that turn to the eye, on real branches. */
export const MODEL_VERTEX = /* glsl */ `
in vec2 aCorner;
in vec4 aSpot;
in vec4 aNormal;
/** Number of the tree in its layer, and the layer. */
in vec2 aTree;
uniform float uNear;
uniform float uTime;
uniform sampler2D uNoise;
uniform vec4 uAir;
uniform vec2 uAirWay;
/** Radius against the height that this kind was grown with. */
uniform float uWide;
out vec4 vSpot;
out vec3 vSide;
out vec3 vRight;
out vec3 vUp;
${TREE}
void main() {
  Tree t = readTree(int(aTree.x), int(aTree.y));
  float dist = length(t.foot);
  vShown = 1.0 - smoothstep(uNear * 0.8, uNear, dist);
  gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  if (vShown <= 0.0) return;
  vec3 size = vec3(t.size.x, t.size.y * 0.5, t.size.x);
  vec3 p = t.foot + vec3(0.0, t.size.y * 0.5 - 0.25, 0.0) + turned(t.turn, position * size);
  // Wind moves the tops more than the trunk.
  float high = position.y * 0.5 + 0.5;
  float sway = uTime * (0.9 + 0.5 * t.chance.y) + t.chance.x * 40.0;
  float gust = texture(uNoise, (t.foot.xz + uAirWay) * 0.004).x;
  float bend = uAir.w * uAir.w * (0.0015 + 0.0075 * gust);
  p.xz += (uAir.xy * min(bend, 0.03) + vec2(sin(sway), cos(sway * 0.8)) * 0.0022 * min(2.4, uAir.w + 0.15)) * high * high * t.size.y;
  vRight = vec3(1.0, 0.0, 0.0);
  vUp = vec3(0.0, 1.0, 0.0);
  if (aCorner.x != 0.0) {
    vec3 to = normalize(-p);
    vRight = normalize(vec3(to.z, 0.0, -to.x) + vec3(1.0e-4, 0.0, 0.0));
    vUp = cross(to, vRight);
    p.y += sin(sway * 2.3 + position.x * 9.0 + position.z * 7.0) * 0.02;
    p += (vRight * aCorner.x + vUp * aCorner.y) * (t.size.x + t.size.y * uWide) * 0.5;
  }
  vSpot = aSpot;
  vSide = turned(t.turn, aNormal.xyz);
  lightTree(t);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

export const MODEL_FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
in vec4 vSpot;
in vec3 vSide;
in vec3 vRight;
in vec3 vUp;
uniform sampler2DArray uTufts;
out vec4 color;
${LEAVES}
void main() {
  // Pictures and models take turns pixel by pixel where one becomes the other.
  if (grainAt(gl_FragCoord.xy + 37.0) >= vShown) discard;
  vec3 n = normalize(vSide);
  if (vSpot.z > 0.5) {
    color = vec4(leaves(n, vSpot.w, 0.0), 1.0);
    return;
  }
  vec4 t = texture(uTufts, vec3(vSpot.xy, vKind));
  float a = (t.a - 0.45) / max(fwidth(t.a), 0.08) + 0.5;
  if (a < 0.3) discard;
  vec2 lean = t.rg * 2.0 - 1.0;
  n = normalize(n + (vRight * lean.x + vUp * lean.y) * 0.9 + vec3(0.0, 0.12, 0.0));
  float open = clamp(vSpot.w * 0.62 + (t.b - 0.27) / 0.73 * 0.62 - 0.04, 0.0, 1.0);
  color = vec4(leaves(n, open, 1.0), a);
}`;

export const TREE_FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
in vec2 vUvA;
in vec2 vUvB;
in vec2 vUvC;
flat in vec2 vFrameA;
flat in vec2 vFrameB;
flat in vec2 vFrameC;
flat in vec3 vShare;
flat in vec4 vTurn;
flat in vec2 vLeaf;
uniform sampler2DArray uTreePictures;
uniform sampler2D uNoise;
out vec4 color;
${LEAVES}
vec4 frame(vec2 f, vec2 uv) {
  return texture(uTreePictures, vec3((f + clamp(uv, 0.012, 0.988)) / 8.0, vKind));
}
void main() {
  if (vShown < 1.0 && grainAt(gl_FragCoord.xy + 37.0) < 1.0 - vShown) discard;
  vec4 t = frame(vFrameA, vUvA);
  if (vShare.x < 1.0) t = t * vShare.x + frame(vFrameB, vUvB) * vShare.y + frame(vFrameC, vUvC) * vShare.z;
  // Near trees get firm leaves; far ones cover as much as their leaves do on average.
  float grain = grainAt(gl_FragCoord.xy);
  float near = 1.0 - smoothstep(120.0, 500.0, vTurn.w);
  // Leaves finer than the pictures hold: light, dark and gaps at the edge of the crown.
  float fine = 1.0 - smoothstep(60.0, 260.0, vTurn.w);
  if (fine > 0.0) {
    vec2 q = vUvA * vLeaf;
    vec4 l = texture(uNoise, q * 0.11);
    vec4 m = texture(uNoise, q.yx * 0.037 + vTurn.z);
    vec4 s = texture(uNoise, mat2(0.8, 0.6, -0.6, 0.8) * q * 0.21 + vTurn.z * 3.0);
    float spot = l.x * 0.3 + m.y * 0.2 + s.x * 0.5 - 0.5;
    t.b = t.b < 0.2 ? t.b : clamp(t.b + spot * 1.15 * fine, 0.27, 1.0);
    t.rg += (s.yz - 0.5) * 0.9 * fine;
    if (t.b > 0.2) t.a += (l.w * 0.4 + s.w * 0.6 - 0.5) * 1.3 * fine * (1.0 - smoothstep(0.75, 1.0, t.a) * 0.6);
  }
  float a = mix(t.a, clamp((t.a - 0.42) * 2.6 + 0.5, 0.0, 1.0), near);
  a += (grain - 0.5) * 0.45 * step(0.02, a);
  if (a < 0.25) discard;
  vec2 flat2 = t.rg * 2.0 - 1.0;
  vec3 n = vec3(vTurn.x * flat2.x + vTurn.y * flat2.y, 0.0, vTurn.x * flat2.y - vTurn.y * flat2.x);
  n.y = sqrt(max(0.03, 1.0 - dot(flat2, flat2)));
  n = normalize(n);
  float open = clamp((t.b - 0.27) / 0.73, 0.0, 1.0);
  float leaf = smoothstep(0.16, 0.27, t.b);
  color = vec4(leaves(n, open, leaf), a);
}`;
