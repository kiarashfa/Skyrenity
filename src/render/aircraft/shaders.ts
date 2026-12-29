import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAMPS } from '../lamps/light.ts';
import { GLSL_SPARK } from '../lamps/spark.ts';
import { GLSL_TRIM } from '../cockpit/trim.ts';
import { GLSL_PAINT } from './paint.ts';

/** Lamps that light up the skin around them: both tips, tail, beacon, two flashes. */
export const SPOTS = 6;

/** Number of parts that can move on their own. */
export const PARTS = 24;

/** Kinds of surface, as the model files number them. */
const KINDS = /* glsl */ `
const int PLAIN = 0;
const int SIDE = 1;
const int TOP = 2;
const int CABIN = 3;
const int LAMP_RED = 4;
const int LAMP_GREEN = 5;
const int LAMP_WHITE = 6;
const int BEACON = 7;
const int BLADE = 8;
const int LANDING = 9;
const int TAXI = 10;
const int STROBE = 11;
`;

/**
 * Light that arrives from a direction: the sky above, the lit ground below. Mirrors on an aircraft
 * mostly show these two.
 */
export const GLSL_AROUND = /* glsl */ `
vec3 groundLight() {
  return vec3(0.13, 0.14, 0.11) * (uSunColor * max(uSunDir.y, 0.0) + uAmbientUp);
}
vec3 around(vec3 r) {
  vec3 up = normalize(vec3(r.x, max(r.y, 0.015), r.z));
  return mix(groundLight(), skyColor(up), smoothstep(-0.10, 0.06, r.y));
}
float glint(float nh, float rough) {
  float a = rough * rough;
  float d = nh * nh * (a * a - 1.0) + 1.0;
  return a * a / (3.14159 * d * d);
}
`;

export const SKIN_VERTEX = /* glsl */ `
in vec4 aTint;
in vec4 aInfo;
uniform mat4 uPart[${PARTS}];
uniform mat4 uSunView;
uniform int uInside;
/** Number of the part that is the skin around the cabin. */
uniform int uCabinSkin;
${GLSL_CLOUD_SHADOW}
/** Sunlight left after the clouds; the same all over so small a thing. */
flat out float vCloud;
/** Light of lamps on the ground around it. */
flat out vec3 vLamps;
/** Height of its middle above the ground, m. */
uniform float uOver;
${GLSL_LAMPS}
out vec3 vSkin;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vSun;
out vec4 vTint;
out vec2 vUv;
flat out ivec4 vInfo;
void main() {
  vInfo = ivec4(aInfo + 0.5);
  // The upper bits tell which choice a part belongs to.
  vInfo.w &= 7;
  // From the seat the cabin has a model of its own, with the frames of its windows.
  if (uInside == 1 && (vInfo.w == 3 || vInfo.x == uCabinSkin)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  mat4 part = uPart[vInfo.x];
  vec4 p = part * vec4(position, 1.0);
  vec3 n = mat3(part) * normal;
  vSkin = position;
  vTint = aTint;
  vUv = uv;
  vNormal = mat3(modelMatrix) * n;
  vSun = (uSunView * vec4(p.xyz + normalize(n) * 0.018, 1.0)).xyz;
  vec4 w = modelMatrix * p;
  vWorld = w.xyz;
  vCloud = cloudShadow(modelMatrix[3].xyz);
  vLamps = lampLight(modelMatrix[3].xyz, uOver);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const SKIN_FRAGMENT = /* glsl */ `
precision highp sampler2DShadow;
in vec3 vSkin;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vSun;
in vec4 vTint;
in vec2 vUv;
flat in ivec4 vInfo;
flat in float vCloud;
flat in vec3 vLamps;
out vec4 color;
uniform sampler2D uShade;
uniform sampler2D uNoise;
uniform sampler2DShadow uShadow;
uniform mat4 uPart[${PARTS}];
uniform mat4 modelMatrix;
uniform vec3 uBase;
uniform vec3 uSecond;
uniform vec3 uThird;
/** Brightness of the position lights and of the beacon. */
uniform vec2 uLamps;
uniform float uLampSeen;
/** Flash, landing light, taxi light; glow of the panel in the cabin. */
uniform vec4 uMore;
/** Brightness of the screen of the moving map. */
uniform float uMapLit;
/** Places of the lamps on the aircraft, and how strongly each one shines at night. */
uniform vec4 uSpot[${SPOTS}];
uniform vec3 uSpotColor[${SPOTS}];
uniform vec3 uSunDir;
${GLSL_SKY}
${GLSL_LIGHT}
${GLSL_AROUND}
${GLSL_PAINT}
${GLSL_TRIM}
${KINDS}
/** What the lamps of the aircraft throw on its own skin. */
vec3 ownLamps(vec3 n) {
  vec3 sum = vec3(0.0);
  vec3 m = transpose(mat3(modelMatrix)) * n;
  for (int k = 0; k < ${SPOTS}; k++) {
    if (uSpot[k].w <= 0.0) continue;
    vec3 to = uSpot[k].xyz - vSkin;
    float d2 = dot(to, to);
    sum += uSpotColor[k] * uSpot[k].w * max(dot(m, to) / sqrt(d2 + 1e-5) + 0.12, 0.0) / (0.012 + d2);
  }
  return sum;
}
void main() {
  int kind = vInfo.y;
  vec3 dir = normalize(vWorld);
  vec3 n = normalize(gl_FrontFacing ? vNormal : -vNormal);
  if (kind == CABIN) {
    // Behind tinted glass: plain light is enough.
    vec3 base = vTint.rgb;
    int cover = vInfo.z;
    vec3 glow = vec3(0.0);
    // The screen of the moving map: water, land and the bar above, as a blur.
    if (cover == uTrim.length() + 1) glow = mix(vec3(0.03, 0.09, 0.14), vec3(0.12, 0.17, 0.08), smoothstep(-0.13, -0.10, vSkin.x)) * uMapLit;
    if (cover > 0 && cover <= uTrim.length()) {
      // The same colors as from the seat. The middle of a seat is sewn from another piece.
      base *= uTrim[cover - 1];
      if (cover - 1 == T_SEAT) base = mix(base, vTint.rgb * uTrim[T_INSERT], 1.0 - smoothstep(0.106, 0.112, abs(abs(vSkin.x) - 0.25)));
    }
    float lit = texture(uShadow, vSun) * vCloud * 0.35;
    // At night the panel shines on faces and hands.
    vec3 to = vec3(vSkin.x * 0.6, 0.08, 1.98) - vSkin;
    vec3 own = transpose(mat3(modelMatrix)) * n;
    vec3 panel = vec3(1.0, 0.36, 0.17) * 0.05 * uMore.w * max(dot(own, normalize(to)) + 0.1, 0.0) / (0.10 + dot(to, to));
    vec3 soft = (mix(groundLight() * 0.9, uAmbientUp, 0.5 + 0.5 * n.y) + vLamps * 0.7) * 0.45;
    color = vec4(base * (uSunColor * max(dot(n, uSunDir), 0.0) * lit + soft + panel) + glow, 1.0);
    return;
  }
  vec3 shades = texture(uShade, vUv).rgb;
  float open = vInfo.w < 3 ? shades[vInfo.w] : 1.0;
  float metal = float(vInfo.z) / 255.0;
  float rough = vTint.a;
  vec3 base = vTint.rgb;
  float coat = 0.0;

  if (kind == BLADE) {
    // Black, with a light band before the tip, as the turning disk shows it.
    float r = length(vSkin.xy) / 0.9652;
    base = mix(vec3(0.022), vec3(0.62), smoothstep(0.892, 0.896, r) * (1.0 - smoothstep(0.966, 0.970, r)));
    rough = 0.42;
    metal = 0.0;
  }
  bool flat2 = kind == TOP;
  if (kind == SIDE || flat2) {
    vec2 at = flat2 ? vec2(abs(vSkin.x), vSkin.z) : vec2(vSkin.z, vSkin.y);
    vec2 smoothAt = flat2 ? vSkin.xz : vSkin.zy;
    vec2 dx = dFdx(smoothAt) * PAINT_SCALE;
    vec2 dy = dFdy(smoothAt) * PAINT_SCALE;
    vec2 uv = flat2 ? flatPaint(at) : sidePaint(at, vSkin.x < 0.0);
    vec3 paint = textureGrad(uPaint, uv, dx, dy).rgb;
    // Pixels of the picture for each pixel of the screen. Below one, soft edges are cut sharp again.
    float size = max(length(dx), length(dy)) * 2048.0;
    vec2 ink = clamp((paint.rg - 0.5) * clamp(1.0 / size, 1.0, 6.0) + 0.5, 0.0, 1.0);
    base = mix(mix(uBase, uSecond, ink.r), uThird, ink.g);
    float seam = paint.b;
    if (size < 1.6) {
      // Joints and rivets catch the light: their depth bends the normal.
      float e = 1.0 / 2048.0;
      float su = textureGrad(uPaint, uv + vec2(e, 0.0), dx, dy).b - seam;
      float sv = textureGrad(uPaint, uv + vec2(0.0, e), dx, dy).b - seam;
      if (!flat2) sv = -sv;
      vec3 slope = flat2 ? vec3(su * sign(vSkin.x), 0.0, sv) : vec3(0.0, sv, su);
      slope = mat3(modelMatrix) * (mat3(uPart[vInfo.x]) * slope);
      n = normalize(n + (slope - n * dot(slope, n)) * 0.55 * (1.0 - smoothstep(0.8, 1.6, size)));
    }
    base *= 1.0 - 0.55 * seam;
    // Fine dust, drawn back by the air, and soot under the engine.
    vec4 dust = texture(uNoise, vec2(vSkin.z * 0.11, (vSkin.y + vSkin.x) * 0.9));
    float soot = smoothstep(-0.52, -0.80, vSkin.y) * smoothstep(1.0, 1.6, vSkin.z) * smoothstep(6.5, 2.0, vSkin.z);
    if (flat2) soot = 0.0;
    base *= 1.0 - 0.10 * dust.x * dust.x - 0.45 * soot * (0.4 + 0.6 * dust.y);
    rough = 0.34;
    coat = 1.0 - 0.5 * soot;
  }

  float shadow = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(float(k & 1) - 0.5, float(k >> 1) - 0.5) * 0.0016;
    shadow += texture(uShadow, vec3(vSun.xy + o, vSun.z));
  }
  shadow *= 0.25 * vCloud;

  base *= mix(0.45, 1.0, open);
  vec3 h = normalize(uSunDir - dir);
  float nl = max(dot(n, uSunDir), 0.0);
  float nh = max(dot(n, h), 0.0);
  float nv = max(dot(n, -dir), 0.02);
  float edge = pow(1.0 - max(dot(h, -dir), 0.0), 5.0);
  vec3 sun = uSunColor * nl * shadow;
  vec3 soft = (mix(groundLight() * 0.9, uAmbientUp, 0.5 + 0.5 * n.y) + vLamps * (0.55 + 0.35 * n.y)) * open;
  soft += ownLamps(n);
  vec3 first = mix(vec3(0.04), base, metal);
  vec3 c = base * (1.0 - metal) * (sun + soft);
  c += sun * min(glint(nh, max(rough, 0.12)), 20.0) * mix(first, vec3(1.0), edge) * 0.25;
  vec3 r = reflect(dir, n);
  float mirror = pow(1.0 - nv, 5.0);
  if (metal > 0.0) c += around(r) * first * metal * open;
  if (coat > 0.0) {
    c += around(r) * (0.04 + 0.55 * mirror) * coat * open;
    c += sun * min(glint(nh, 0.13), 60.0) * (0.04 + 0.96 * edge) * 0.25 * coat;
  }
  if (kind >= LAMP_RED && kind != BLADE) {
    vec3 lamp = kind == LAMP_GREEN ? vec3(0.05, 1.0, 0.35) : kind == LAMP_WHITE ? vec3(1.0, 0.95, 0.85) : vec3(1.0, 0.06, 0.03);
    float shines = kind == BEACON ? uLamps.y : uLamps.x * uLampSeen;
    if (kind >= LANDING) {
      lamp = vec3(1.0, 0.95, 0.86);
      shines = kind == STROBE ? uMore.x * 9.0 : kind == LANDING ? uMore.y * 9.0 : uMore.z * 7.0;
    }
    c = c * 0.5 + lamp * (0.06 + shines);
  }
  color = vec4(c, 1.0);
}`;

/** Only the depth, seen from the sun. The cabin throws no shadow of its own. */
export const DEPTH_VERTEX = /* glsl */ `
in vec4 aInfo;
uniform mat4 uPart[${PARTS}];
void main() {
  ivec4 info = ivec4(aInfo + 0.5);
  info.w &= 7;
  gl_Position = info.w == 3
    ? vec4(2.0, 2.0, 2.0, 1.0)
    : projectionMatrix * viewMatrix * (uPart[info.x] * vec4(position, 1.0));
}`;

export const GLASS_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormal = mat3(modelMatrix) * normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const GLASS_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
out vec4 color;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_AROUND}
void main() {
  vec3 dir = normalize(vWorld);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  float nv = max(dot(n, -dir), 0.0);
  float mirror = 0.05 + 0.95 * pow(1.0 - nv, 5.0);
  vec3 h = normalize(uSunDir - dir);
  float sun = cloudShadow(vWorld);
  vec3 c = around(reflect(dir, n)) * mirror;
  c += uSunColor * sun * min(glint(max(dot(n, h), 0.0), 0.10), 90.0) * 0.012;
  // Lightly tinted: what lies behind gets darker.
  color = vec4(c, mix(0.30, 1.0, mirror));
}`;

export const DISC_VERTEX = /* glsl */ `
out vec2 vDisc;
void main() {
  vDisc = position.xy;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

/**
 * The turning propeller as a camera sees it: while the shutter is open each blade sweeps an arc, and
 * every point of the disk is covered for the share of that time in which a blade stands there.
 */
export const DISC_FRAGMENT = /* glsl */ `
in vec2 vDisc;
out vec4 color;
/** Angle of the first blade, the arc it sweeps while the shutter is open, tip radius. */
uniform vec3 uSpin;
${GLSL_LIGHT}
void main() {
  float r = length(vDisc);
  float share = r / uSpin.z;
  if (share > 1.0) discard;
  float chord = mix(0.10, 0.15, smoothstep(0.12, 0.45, share)) * mix(1.0, 0.62, smoothstep(0.6, 1.0, share));
  float half2 = 0.5 * chord * 0.93 / max(r, 0.05);
  // Clockwise from above for the pilot, measured from the blade.
  float at = atan(vDisc.x, vDisc.y) - uSpin.x;
  float cover = 0.0;
  at = mod(at, 3.14159265);
  for (int k = -1; k <= 1; k++) {
    float t = at + float(k) * 3.14159265;
    float low = max(t - half2, -uSpin.y);
    float high = min(t + half2, 0.0);
    cover += max(high - low, 0.0);
  }
  cover = min(cover / uSpin.y, 1.0);
  cover *= smoothstep(0.10, 0.16, r) * (1.0 - smoothstep(0.985, 1.0, share));
  vec3 paint = mix(vec3(0.02), vec3(0.62), smoothstep(0.895, 0.90, share) * (1.0 - smoothstep(0.965, 0.97, share)));
  vec3 light = uSunColor * 0.35 + ambient(vec3(0.0, 0.3, 0.0));
  color = vec4(paint * light * cover, cover);
}`;

/** Glow of the lamps of an aircraft, each with the part of the sky that it shines into. */
export const CRAFT_LAMP_VERTEX = /* glsl */ `
/** 0 red, 1 green, 2 white at the tail, 3 beacon, 4 flash, 5 landing light, 6 taxi light. */
in float aKind;
/** Position lights, beacon, flashes, landing light. */
uniform vec4 uShining;
uniform vec4 uMore;
out vec3 vColor;
${GLSL_SPARK}
void main() {
  vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
  float way = length(p);
  // Toward the eye in the axes of the aircraft: x right, y up, z back.
  vec3 to = normalize(transpose(mat3(modelMatrix)) * -p);
  int kind = int(aKind + 0.5);
  float back = atan(to.x, -to.z);
  vec3 tint = vec3(1.0, 0.92, 0.80);
  float light = 0.0;
  if (kind == 0) { tint = vec3(1.0, 0.04, 0.02); light = 0.30 * uShining.x * smoothstep(0.10, -0.03, back) * smoothstep(-2.0, -1.85, back); }
  else if (kind == 1) { tint = vec3(0.05, 1.0, 0.35); light = 0.30 * uShining.x * smoothstep(-0.10, 0.03, back) * smoothstep(2.0, 1.85, back); }
  else if (kind == 2) light = 0.28 * uShining.x * smoothstep(0.2, 0.45, to.z);
  else if (kind == 3) { tint = vec3(1.0, 0.05, 0.02); light = 0.35 * uShining.y; }
  else if (kind == 4) light = 3.2 * uShining.z;
  else light = (kind == 5 ? uShining.w : uMore.z * 0.6) * (0.4 * smoothstep(0.2, 0.9, -to.z) + 7.0 * smoothstep(0.90, 0.995, -to.z));
  vec2 s = spark(way, 0.04, max(light, 0.0001));
  s.y *= 0.4 + 0.6 * smoothstep(20.0, 200.0, way);
  vColor = tint * s.y;
  gl_Position = light > 0.004 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0, 0.0, -2.0, 1.0);
  gl_PointSize = s.x;
}`;
