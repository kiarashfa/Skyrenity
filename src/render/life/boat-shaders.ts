import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_BLOCKS } from './shaders.ts';

/** Most blocks that stand for one kind of ship where it casts shadows. */
export const BLOCKS = 12;

export const BOAT_VERTEX = /* glsl */ `
/** Color or measures; the last number is the kind of surface, see scripts/pipeline/ships.py. */
in vec4 aColor;
/** Direction of the surface, and how open the sky is above it; 127 is one. */
in vec4 aShape;
/** Place, and heading in radians. */
in vec4 aSpot;
/** Size against the model, a number by chance, how far it leans over, speed (m/s). */
in vec4 aBoat;
uniform vec3 uOrigin;
uniform float uTime;
uniform float uNear;
uniform float uFar;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vModel;
out vec4 vTurned;
out vec3 vRaw;
flat out int vPart;
flat out int vBay;
flat out vec3 vOut;
flat out float vChance;
flat out vec3 vLit;
flat out vec3 vSun;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
void main() {
  float size = aBoat.x;
  // Small boats dance on the waves, ships hardly move.
  float light = 1.0 / (1.0 + size * size * 0.04 + abs(position.x) * 0.02);
  float t = uTime * (0.9 + 0.4 * fract(aBoat.y * 7.0)) + aBoat.y * 60.0;
  float roll = aBoat.z + sin(t * 1.3) * 0.035 * light;
  float pitch = sin(t) * 0.018 * light;
  vec3 p = position * size;
  p = vec3(p.x, p.y + p.x * pitch, p.z);
  p = vec3(p.x, p.y * cos(roll) - p.z * sin(roll), p.y * sin(roll) + p.z * cos(roll));
  p.y += sin(t * 0.8 + 1.0) * 0.07 * light;
  float s = sin(aSpot.w);
  float c = cos(aSpot.w);
  vec3 at = aSpot.xyz + uOrigin;
  vPos = at + vec3(s * p.x + c * p.z, p.y, -c * p.x + s * p.z);
  float way = length(at);
#ifndef CAST
  vec3 n = aShape.xyz / 127.0;
  n = vec3(n.x, n.y * cos(roll) - n.z * sin(roll), n.y * sin(roll) + n.z * cos(roll));
  vTurned = vec4(s * n.x + c * n.z, n.y, -c * n.x + s * n.z, aShape.w / 127.0);
  vOut = aShape.xyz / 127.0;
  vModel = position;
  vRaw = aColor.rgb;
  vPart = int(aColor.a + 0.5);
  vBay = int(aColor.r + 0.5) >> 1;
  vChance = aBoat.y;
  // The sun as the ship sees it: ahead, up, right.
  vSun = vec3(s * uSunDir.x - c * uSunDir.z, uSunDir.y, c * uSunDir.x + s * uSunDir.z);
  // The map of shadows cannot be asked while it is being drawn.
  vec2 land = landLight(uLandEye + at.xz * uLandMeter);
  // Asked above the cabin, or boats at piers would stand in their own shadow.
  float above = 5.8 * max(size, 1.0);
  vLit = vec3(land.x * cloudShadow(at) * sceneShadow(at + vec3(0.0, above, 0.0), vec3(0.0)), land.y, way);
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  if (way > uFar) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
#ifndef CAST
  // From close by another mesh stands here. Railings are too thin to be seen from afar.
  if (way < uNear || (vPart == 8 && length(vPos) > 2600.0)) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
#endif
}`;

export const BOAT_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vModel;
in vec4 vTurned;
in vec3 vRaw;
flat in int vPart;
flat in int vBay;
flat in vec3 vOut;
flat in float vChance;
flat in vec3 vLit;
flat in vec3 vSun;
out vec4 color;
${GLSL_SKY}
uniform vec3 uSunDir;
uniform sampler2D uNoise;
/** Blocks of the ship that throw shadows on itself: from, to. */
uniform vec3 uOwn[${2 * BLOCKS}];
uniform int uOwnCount;
/** Height of the red bottom above the water, m. */
uniform float uBoot;
uniform vec3 uWindows;
${GLSL_LIGHT}
${GLSL_BLOCKS}
const vec3 PAINT[8] = vec3[8](vec3(0.62), vec3(0.62), vec3(0.58, 0.56, 0.50), vec3(0.62), vec3(0.02, 0.04, 0.13), vec3(0.30, 0.02, 0.02),
  vec3(0.02, 0.10, 0.09), vec3(0.05, 0.055, 0.06));
const vec3 CLOTH[4] = vec3[4](vec3(0.02, 0.05, 0.17), vec3(0.02, 0.05, 0.17), vec3(0.03, 0.12, 0.08), vec3(0.28, 0.25, 0.20));
const vec3 SIDES[7] = vec3[7](vec3(0.018, 0.035, 0.085), vec3(0.024, 0.026, 0.030), vec3(0.025, 0.075, 0.062), vec3(0.055, 0.125, 0.22),
  vec3(0.085, 0.018, 0.018), vec3(0.075, 0.082, 0.090), vec3(0.020, 0.060, 0.120));
const vec3 BANDS[6] = vec3[6](vec3(0.03, 0.10, 0.30), vec3(0.42, 0.05, 0.04), vec3(0.04, 0.20, 0.13), vec3(0.50, 0.26, 0.04), vec3(0.05, 0.22, 0.32),
  vec3(0.36, 0.36, 0.36));
const vec3 STEEL[12] = vec3[12](vec3(0.19, 0.035, 0.025), vec3(0.035, 0.085, 0.19), vec3(0.32, 0.115, 0.025), vec3(0.05, 0.155, 0.095), vec3(0.40, 0.40, 0.385),
  vec3(0.105, 0.03, 0.025), vec3(0.035, 0.042, 0.062), vec3(0.22, 0.24, 0.25), vec3(0.40, 0.27, 0.05), vec3(0.055, 0.19, 0.23), vec3(0.155, 0.075, 0.045),
  vec3(0.12, 0.21, 0.33));
float chance(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1130, 0.1377));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
/** One inside of a stripe around a, half as wide as w, with soft edges. */
float stripe(float x, float a, float w, float soft) { return 1.0 - smoothstep(w - soft, w + soft, abs(x - a)); }

/** A single container of a stack: its color, ribs, doors, and the gaps around it. */
vec3 container(vec3 n) {
  bool side = abs(n.z) > 0.5;
  bool roof = n.y > 0.5;
  // Along the box, across the ship (rows), up (tiers); a little inward, or the edge would belong to two.
  vec3 at = vec3(vRaw.r - 2.0 * float(vBay), vRaw.g, vRaw.b);
  vec3 q = at - vec3(roof || side ? 0.0 : sign(n.x) * 0.02, side ? -sign(n.z) * 0.5 : 0.0, roof ? 0.5 : 0.0);
  vec3 cell = vec3(float(vBay), floor(q.y), floor(q.z));
  float seed = vChance * 61.0;
  // Some are two short ones, and neighbors often belong to the same company.
  bool pair = chance(cell + seed + 7.0) < 0.22;
  float along = pair ? fract(q.x * 2.0) : q.x;
  if (pair) cell.x += q.x > 0.5 ? 40.0 : 80.0;
  float group = chance(vec3(floor((cell.x + cell.z * 0.5) * 0.5), floor(cell.y / 3.0), floor(cell.z / 2.0)) + seed);
  float own = chance(cell + seed);
  int kind = int((own < 0.45 ? group : fract(own * 13.7)) * 11.99);
  vec3 c = STEEL[kind] * (0.72 + 0.5 * fract(own * 91.7));
  float long_ = pair ? 6.06 : 12.19;
  float x = along * long_;
  vec2 in_ = side ? vec2(x, fract(q.z) * 2.6) : roof ? vec2(x, fract(q.y) * 2.44) : vec2(fract(q.y) * 2.44, fract(q.z) * 2.6);
  vec2 size = side ? vec2(long_, 2.6) : roof ? vec2(long_, 2.44) : vec2(2.44, 2.6);
  float px = max(fwidth(side || roof ? vRaw.r * 12.19 : vRaw.g * 2.44), fwidth(roof ? vRaw.g * 2.44 : vRaw.b * 2.6));
  vec2 rim = min(in_, size - in_);
  float near = 1.0 - smoothstep(0.10, 0.45, px);
  if (side || roof) {
    // Folded steel: each rib catches the light on one flank.
    c *= 1.0 + 0.16 * near * (1.0 - smoothstep(0.03, 0.12, px)) * sin(x * 22.4) * step(0.18, rim.y) * (roof ? 0.6 : 1.0);
    // Name of the company as a block of light strokes.
    if (side && own > 0.35) {
      vec2 m = vec2(x - size.x * (own > 0.7 ? 0.5 : 0.28), in_.y - 1.55);
      float wide = pair ? 1.5 : 2.6;
      float letters = step(0.28, fract(m.x * 1.45)) * step(0.3, chance(vec3(floor(m.x * 1.45), kind, floor(m.y * 3.1))) + 0.25);
      float mark = step(abs(m.x), wide) * step(abs(m.y), 0.42) * mix(0.55, letters, near);
      c = mix(c, kind == 4 || kind == 7 ? vec3(0.05, 0.10, 0.22) : vec3(0.50), mark * 0.75 * (1.0 - smoothstep(0.4, 1.2, px)));
    }
  } else {
    // Doors with their bars.
    float bars = 0.0;
    for (int k = 0; k < 4; k++) bars = max(bars, stripe(in_.x, 0.42 + 0.53 * float(k), 0.035, px * 0.6 + 0.005));
    c = mix(c, vec3(0.30), bars * 0.55 * near);
    c *= 1.0 - 0.6 * near * stripe(in_.x, 1.22, 0.02, px * 0.6 + 0.005);
  }
  // Frame, a shade lighter, and the dark gap to the next one.
  float edge = min(rim.x, rim.y);
  c *= 1.0 + 0.22 * near * step(edge, 0.16);
  float gap = side || roof ? 0.05 : 0.04;
  c *= mix(1.0, 0.18, (1.0 - smoothstep(gap, gap + px + 0.02, edge)) * mix(0.45, 1.0, near));
  // Dust, and rust below the upper rail.
  float wear = texture(uNoise, vec2(x * 0.06 + own * 7.0, in_.y * 0.02 + own)).x;
  c = mix(c, vec3(0.16, 0.065, 0.03), smoothstep(0.62, 0.85, wear) * 0.55);
  return c * (0.86 + 0.28 * wear);
}

void main() {
  // The baked direction is smooth; the true face tells which side of it is seen.
  vec3 face = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(face, vPos) > 0.0) face = -face;
  vec3 n = normalize(vTurned.xyz);
  float side = dot(n, face) < 0.0 ? -1.0 : 1.0;
  n *= side;
  vec3 base = pow(vRaw / 255.0, vec3(2.2)) * 0.85;
  float gloss = 0.035;
  /** Light behind windows. */
  float shine = 0.0;
  float through = 0.0;
  vec3 p = vModel;
  // One answer for a whole face, also where it stands at just 45 degrees.
  bool across = abs(vOut.x) > abs(vOut.z) + 0.05;
  float u = across ? p.z : p.x;
  vec4 stain = texture(uNoise, vec2(u * 0.021, p.y * 0.0045) + vChance);
  if (vPart == 1) {
    base = PAINT[int(vChance * 7.99)];
    gloss = 0.07;
  } else if (vPart == 2) {
    base = CLOTH[int(fract(vChance * 5.0) * 3.99)];
    gloss = 0.0;
  } else if (vPart == 3) {
    base = container(vOut);
  } else if (vPart == 4) {
    float foot = vRaw.r / 8.0;
    float floor_ = vRaw.g / 40.0;
    float gap = vRaw.b / 40.0;
    vec2 q = vec2(u / gap + 0.5, (p.y - foot) / floor_);
    float px = max(fwidth(q.x), fwidth(q.y));
    vec2 f = abs(fract(q) - vec2(0.5, 0.56));
    float pane = (1.0 - smoothstep(0.15 - px, 0.15 + px, f.x)) * (1.0 - smoothstep(0.14 - px, 0.14 + px, f.y));
    pane = mix(pane, 0.09, smoothstep(0.35, 0.9, px));
    base = vec3(0.60, 0.60, 0.575) * (0.90 + 0.16 * stain.x);
    base = mix(base, vec3(0.20, 0.09, 0.04), smoothstep(0.66, 0.9, stain.y) * 0.35);
    base = mix(base, vec3(0.014, 0.018, 0.022), pane);
    gloss = mix(0.035, 0.12, pane);
    shine = pane * step(0.35, chance(vec3(floor(q), vChance * 60.0)));
  } else if (vPart == 5) {
    float px = fwidth(u);
    float bar = stripe(fract(u / 1.45), 0.5, 0.045, px * 0.5 + 0.004);
    base = mix(vec3(0.012, 0.017, 0.021), vec3(0.5), bar * (1.0 - smoothstep(0.4, 1.5, px)));
    gloss = 0.13;
    shine = 0.35 * (1.0 - bar);
  } else if (vPart == 6) {
    base = SIDES[int(fract(vChance * 3.0) * 6.99)];
    float px = fwidth(p.y);
    // Plates, with seams that show as fine lines.
    float seams = max(stripe(fract(p.y / 2.7), 0.5, 0.012, px * 0.3), stripe(fract(p.x / 11.5), 0.5, 0.004, fwidth(p.x) * 0.06));
    base *= 1.0 - 0.22 * seams * (1.0 - smoothstep(0.2, 0.9, px));
    base *= 0.85 + 0.4 * texture(uNoise, p.xy * vec2(0.012, 0.03)).x;
    // Rust runs down in streaks.
    float run = smoothstep(0.60, 0.80, stain.x) * (0.35 + 0.65 * stain.z);
    base = mix(base, vec3(0.17, 0.062, 0.025), run * 0.5);
    vec3 red = vec3(0.20, 0.035, 0.026) * (0.75 + 0.45 * stain.y);
    base = mix(base, red, 1.0 - smoothstep(uBoot - px, uBoot + px, p.y));
    // Growth and wet steel at the water.
    base *= mix(vec3(0.35, 0.42, 0.34), vec3(1.0), smoothstep(0.1, 0.9, p.y - stain.w * 0.4));
    gloss = 0.05;
  } else if (vPart == 7) {
    base = BANDS[int(fract(vChance * 9.0) * 5.99)];
  } else if (vPart == 8) {
    float v = vRaw.r / 255.0;
    float cell = vRaw.g / 20.0;
    float tone = vRaw.b;
    if (tone > 7.5) {
      tone -= 8.0;
      u = p.y;
    }
    float px = length(vec2(dFdx(u), dFdy(u)));
    float bars;
    if (cell < 0.05) {
      float post = abs(fract(u / 1.5) - 0.5) * 1.5;
      float line = min(min(abs(v - 0.97), abs(v - 0.66)), abs(v - 0.34)) * 1.1;
      bars = min(post, line) - max(0.025, px * 0.42);
      if (px > 0.35) discard;
    } else {
      float x = fract(u / cell);
      float brace = min(abs(v - x), abs(v - 1.0 + x)) * cell * 0.7;
      bars = min(min(brace, min(x, 1.0 - x) * cell), min(v, 1.0 - v) * cell) - max(0.07, px * 0.42);
      if (px > 1.1) discard;
    }
    if (bars > 0.0) discard;
    base = tone < 0.5 ? vec3(0.58) : tone < 1.5 ? vec3(0.24, 0.25, 0.26) : vec3(0.46, 0.28, 0.05);
  } else if (vPart == 9) {
    vec2 q = abs(vOut.y) > 0.5 ? p.xz : vec2(u, p.y);
    float a = texture(uNoise, q * 0.017).x;
    float b = texture(uNoise, q * 0.071 + 0.3).y;
    base *= 0.72 + 0.32 * a + 0.28 * b;
    base = mix(base, vec3(0.15, 0.06, 0.03), smoothstep(0.60, 0.80, a * 0.6 + b * 0.4) * 0.5);
  } else if (vPart == 10) {
    float px = fwidth(p.y);
    base = vec3(0.66, 0.655, 0.62) * (1.0 - 0.10 * stripe(fract(p.y / 1.35 + p.x * 0.05), 0.5, 0.02, px));
    gloss = 0.0;
    through = 0.42;
  }
  float open = vTurned.w;
  float sun = dot(n, uSunDir);
  float lit = vLit.x;
  if (sun > 0.0 && uOwnCount > 0) {
    // A step away from the surface, toward the sun.
    vec3 from = p + vSun * 0.35;
    for (int k = 0; k < uOwnCount; k++) lit *= 1.0 - blockShade(from, vSun, uOwn[2 * k], uOwn[2 * k + 1], 0.5);
  }
  // Narrow places between things get little sun as well.
  lit *= smoothstep(0.02, 0.30, open);
  vec3 c = base * (uSunColor * (max(sun, 0.0) + through * max(-sun, 0.0)) * lit + ambient(n) * vLit.y * mix(0.12, 1.0, open));
  // Light comes back from the water.
  c += base * uSunColor * vLit.x * max(uSunDir.y, 0.0) * 0.07 * (1.0 - n.y) * open;
  vec3 dir = normalize(vPos);
  vec3 ray = reflect(dir, n);
  float glance = pow(1.0 - max(dot(-dir, n), 0.0), 5.0);
  vec3 sky = skyColor(normalize(vec3(ray.x, abs(ray.y) + 0.03, ray.z)));
  c += sky * gloss * (1.0 + 7.0 * glance) * vLit.y * open;
  c += uSunColor * lit * step(0.06, gloss) * 1.2 * pow(max(dot(ray, uSunDir), 0.0), 90.0);
  // Somebody is on board of every sixth small boat.
  if (uOwnCount == 0) shine *= step(fract(vChance * 13.0), 0.17);
  c += vec3(1.0, 0.78, 0.48) * shine * uWindows.z;
  color = vec4(c, 1.0);
}`;

/** Shadow of a ship on the water: a flat piece that covers it, and the blocks tell where the sun is hidden. */
export const SHADE_VERTEX = /* glsl */ `
in vec4 aSpot;
in vec4 aBoat;
uniform vec3 uOrigin;
/** All blocks together: from, to. */
uniform vec3 uSpan[2];
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vModel;
flat out vec3 vSun;
flat out float vLight;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
void main() {
  float s = sin(aSpot.w);
  float c = cos(aSpot.w);
  vec3 sun = vec3(s * uSunDir.x - c * uSunDir.z, uSunDir.y, c * uSunDir.x + s * uSunDir.z);
  vec2 far = -sun.xz / max(sun.y, 0.09) * uSpan[1].y;
  vec2 low = uSpan[0].xz + min(far, 0.0) - 1.0;
  vec2 high = uSpan[1].xz + max(far, 0.0) + 1.0;
  vec2 q = mix(low, high, position.xy);
  vModel = vec3(q.x, 0.0, q.y);
  vSun = sun;
  q *= aBoat.x;
  vec3 at = aSpot.xyz + uOrigin;
  vLight = landLight(uLandEye + at.xz * uLandMeter).x * cloudShadow(at) * sceneShadow(at + vec3(0.0, 2.0, 0.0), vec3(0.0));
  gl_Position = projectionMatrix * viewMatrix * vec4(at + vec3(s * q.x + c * q.y, 0.1, -c * q.x + s * q.y), 1.0);
  if (sun.y < 0.03 || length(at) > 9000.0) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

export const SHADE_FRAGMENT = /* glsl */ `
in vec3 vModel;
flat in vec3 vSun;
flat in float vLight;
out vec4 color;
uniform vec3 uShade[${2 * BLOCKS}];
uniform int uShadeCount;
${GLSL_BLOCKS}
void main() {
  float light = 1.0;
  for (int k = 0; k < uShadeCount; k++) light *= 1.0 - blockShade(vModel, vSun, uShade[2 * k], uShade[2 * k + 1], 1.0);
  float dark = (1.0 - light) * vLight * smoothstep(0.03, 0.12, vSun.y);
  if (dark < 0.01) discard;
  // Water still mirrors the sky there, but no sun shines into it.
  color = vec4(mix(vec3(1.0), vec3(0.50, 0.56, 0.62), dark), 1.0);
}`;

/** Foam behind a ship, flat on the water. */
export const WAKE_VERTEX = /* glsl */ `
in vec4 aSpot;
/** Half length and half width of the hull, m; speed, m/s; a number by chance. */
in vec4 aWake;
uniform vec3 uOrigin;
uniform vec2 uNoiseOrigin;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec2 vAt;
out vec2 vGround;
flat out vec4 vWake;
flat out float vLight;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
void main() {
  // position: 0 at the bow to 1 at the far end, side.
  float reach = aWake.x * 2.0 + aWake.z * 26.0;
  float back = position.x * reach;
  float wide = aWake.y * 1.6 + back * 0.27 + 1.5;
  float s = sin(aSpot.w);
  float c = cos(aSpot.w);
  vec2 p = vec2(aWake.x - back, position.y * wide);
  vec3 at = aSpot.xyz + uOrigin;
  vec3 q = at + vec3(s * p.x + c * p.y, 0.12, -c * p.x + s * p.y);
  vAt = vec2(back, p.y);
  vGround = q.xz + uNoiseOrigin;
  vWake = vec4(aWake.xyz, reach);
  vLight = landLight(uLandEye + at.xz * uLandMeter).x * cloudShadow(at);
  gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
  if (aWake.z < 0.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

export const WAKE_FRAGMENT = /* glsl */ `
in vec2 vAt;
in vec2 vGround;
flat in vec4 vWake;
flat in float vLight;
out vec4 color;
uniform sampler2D uNoise;
uniform vec3 uSunDir;
uniform float uTime;
${GLSL_LIGHT}
void main() {
  float hull = vWake.x * 2.0;
  float beam = vWake.y;
  float side = abs(vAt.y);
  float back = vAt.x;
  float froth = texture(uNoise, vGround * 0.19 + uTime * 0.004).x * 0.5 + texture(uNoise, vGround * 0.057).y * 0.3 + texture(uNoise, vGround * 0.021).z * 0.2;
  float gone = 1.0 - back / vWake.w;
  // Churned water behind the stern.
  float astern = max(0.0, back - hull);
  float churn = smoothstep(-2.0, 3.0, back - hull) * smoothstep(beam * 0.95 + astern * 0.012, beam * 0.3, side);
  churn *= exp(-astern / (vWake.z * 9.0));
  // Bow waves run off at an angle to both sides.
  float line = beam * smoothstep(0.0, hull * 0.3, back) + max(0.0, back - hull * 0.12) * 0.235;
  float thick = 0.25 + beam * 0.07 + back * 0.011;
  float arm = exp(-pow((side - line) / thick, 2.0)) * exp(-back / (vWake.z * 11.0 + hull * 0.6));
  float strong = clamp(vWake.z / 9.0, 0.25, 1.0);
  float fresh = exp(-astern / (vWake.z * 3.0 + 4.0));
  float foam = churn * mix(0.55, 0.9, fresh) * smoothstep(0.62 - 0.34 * churn * mix(0.55, 1.0, fresh), 0.72, froth);
  foam += arm * strong * 0.62 * smoothstep(0.60 - 0.2 * arm, 0.72, froth);
  float a = clamp(foam, 0.0, 0.92) * smoothstep(0.0, 0.25, gone);
  if (a < 0.01) discard;
  vec3 c = vec3(0.66, 0.69, 0.70) * (uSunColor * max(uSunDir.y, 0.0) * vLight + uAmbientUp);
  color = vec4(c, a);
}`;
