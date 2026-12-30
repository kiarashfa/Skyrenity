import * as THREE from 'three';
import { Fullscreen } from './fullscreen.ts';
import { GLSL_DEPTH, GLSL_HAZE, GLSL_SKY } from './glsl.ts';
import { Glow } from './glow.ts';
import { type Focus, lensBlur } from './lens-blur.ts';
import { DEPTH_KEYS, HAZE_KEYS, pick, type Shared } from './shared.ts';

const BLEND = /* glsl */ `
uniform sampler2D uScene;
uniform sampler2D uDepth;
uniform sampler2D uClouds;
uniform vec4 uRay;
uniform vec2 uRayShift;
uniform mat3 uToWorld;
uniform vec2 uPixel;
uniform float uHasClouds;
uniform sampler2D uFront;
uniform float uHasFront;
/** Place and size of the own aircraft in the picture; no size while there are no clouds around it. */
uniform vec3 uCraft;
${GLSL_DEPTH}
${GLSL_SKY}
${GLSL_HAZE}
/** Distance of far land beside a pixel of the sky, or 0. */
float ridge(vec2 uv, vec2 o) {
  float d = textureLod(uDepth, uv + o, 0.0).r;
  return isSky(d) || isCockpit(d) ? 0.0 : worldDepth(d);
}
bool atHand(float d) { return !isSky(d) && !isCockpit(d) && worldDepth(d) < 80.0; }
/** The small cloud picture, without mixing what lies before the own aircraft with what lies behind it. */
vec4 besideCraft(vec2 uv, float d) {
  vec2 size = vec2(textureSize(uClouds, 0));
  vec2 at = uv * size - 0.5;
  vec2 f = fract(at);
  bool here = atHand(d);
  vec4 sum = vec4(0.0);
  float count = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(float(k & 1), float(k >> 1));
    vec2 q = (floor(at) + o + 0.5) / size;
    if (atHand(textureLod(uDepth, q, 0.0).r) != here) continue;
    float w = mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y) + 1e-4;
    sum += textureLod(uClouds, q, 0.0) * w;
    count += w;
  }
  if (count > 0.0) return sum / count;
  if (here) return vec4(0.0, 0.0, 0.0, 1.0);
  // Right beside a thin part all four belong to the aircraft: the next ones know the cloud behind it.
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.7854;
    vec2 q = uv + vec2(cos(a), sin(a)) * 2.3 / size;
    if (!atHand(textureLod(uDepth, q, 0.0).r)) {
      sum += textureLod(uClouds, (floor(q * size) + 0.5) / size, 0.0);
      count += 1.0;
    }
  }
  return count > 0.0 ? sum / count : textureLod(uClouds, uv, 0.0);
}
/** While the air is shown the world steps back: dark and almost gray, a little less so at night. */
uniform float uFocus;
uniform float uFocusNight;
/** Set at the start by passes that show the picture. The eye does not open for a world that only looks dark. */
float focus = 0.0;
vec3 blend(vec2 uv, vec3 c, float d) {
  if (isCockpit(d)) return c;
  vec3 view = vec3((uv * 2.0 - 1.0) * uRay.xy + uRayShift, -1.0);
  float stretch = length(view);
  vec3 dir = uToWorld * (view / stretch);
  if (isSky(d)) {
    // A pixel on a far ridge holds some dark land that no haze is laid over: a line along the horizon.
    float far = max(ridge(uv, vec2(0.0, -uPixel.y)), max(ridge(uv, vec2(uPixel.x, 0.0)), ridge(uv, vec2(-uPixel.x, 0.0))));
    if (far > 6000.0) c = mix(c, skyColor(dir), smoothstep(6000.0, 14000.0, far));
  } else {
    vec3 clear = hazeThrough(dir, worldDepth(d) * stretch);
    c = c * clear + hazeColor(dir) * (1.0 - clear);
  }
  if (uHasClouds > 0.5) {
    vec4 k = length((uv - uCraft.xy) * vec2(uRay.x / uRay.y, 1.0)) < uCraft.z ? besideCraft(uv, d) : textureLod(uClouds, uv, 0.0);
    c = c * k.a + k.rgb;
  }
  if (focus > 0.0) {
    vec3 gray = dot(c, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.86, 0.98, 1.16);
    c = mix(c, mix(gray, c, 0.22) * mix(0.25, 0.75, uFocusNight), focus);
  }
  if (uHasFront > 0.5) {
    vec4 f = textureLod(uFront, uv, 0.0);
    c = c * (1.0 - f.a) + f.rgb;
  }
  return c;
}
`;

const TONE = /* glsl */ `
uniform float uExposure;
uniform float uNight;
uniform vec3 uTrueSun;
uniform sampler2D uAdapted;
/** What the photographer adds to the exposure. */
uniform float uPush;
/** How far the eye has opened for what is in view. The cabin follows only half the way. */
float opened(bool cabin) {
  float a = texelFetch(uAdapted, ivec2(0), 0).r;
  return uExposure * uPush * (cabin ? sqrt(a) : a);
}
/** Film-like curve: a soft shoulder that keeps bright skies colored. lamps is 0 in the cabin, 1 outside. */
vec3 tone(vec3 c, float exposure, float lamps) {
  c *= exposure;
  c = max(c, 0.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // In dim light the eye loses colors, and what is left looks blue. Lamps keep theirs.
  // What a lamp lights is warm; moonlight is not. The last glow of the sun is no lamp.
  float lamp = smoothstep(1.25, 2.2, c.r / max(c.b, 1e-4)) * smoothstep(-0.17, -0.26, uTrueSun.y) * lamps;
  float dim = uNight * 0.55 * (1.0 - smoothstep(0.02, 0.26, l)) * (1.0 - lamp);
  c = mix(c, l * vec3(0.72, 0.97, 1.5), dim);
  vec3 m = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  float ml = (l * (2.51 * l + 0.03)) / (l * (2.43 * l + 0.59) + 0.14);
  vec3 kept = c * (ml / max(l, 1e-4));
  return clamp(mix(kept, m, 0.65), 0.0, 1.0);
}
vec3 toScreen(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5; }
`;

/** What shines so brightly that the eye sees a glow around it, in the units of the finished picture. */
const BRIGHT = /* glsl */ `
in vec2 vUv;
out vec4 color;
/** From here on light glows, in the units of the finished picture. */
uniform float uFrom;
${BLEND}
${TONE}
void main() {
  focus = uFocus;
  float d = textureLod(uDepth, vUv, 0.0).r;
  color = vec4(0.0, 0.0, 0.0, 1.0);
  // The cabin has small lamps of its own that must stay sharp.
  if (isCockpit(d)) return;
  // Four looks between pixels see all sixteen that belong to this one: no lamp is missed, so none flickers.
  vec3 c = vec3(0.0);
  for (int k = 0; k < 4; k++) c += textureLod(uScene, vUv + (vec2(float(k & 1), float(k >> 1)) * 2.0 - 1.0) * uPixel, 0.0).rgb;
  c = blend(vUv, c * 0.25, d) * opened(false);
  float l = max(c.r, max(c.g, c.b));
  color.rgb = min(c * max(l - uFrom, 0.0) / max(l, 1e-4), vec3(6.0));
}`;

/**
 * The cinematic look, laid over the natural one as film would see it: a steeper middle with soft ends, cool shadows
 * against warm light, richer color while the sun is low, and a little grain. At sunset and at night the
 * ground is dark already: there depth comes from color, not from darker shadows.
 */
const GRAIN = /* glsl */ `
/** Steps of the grain for a pixel: large pictures have the same film, seen more closely. */
uniform float uGrainSize;
float speck(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/** Film has grain where it is neither black nor white, new 24 times a second. */
vec3 grained(vec3 c, vec2 at, float much) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float tick = floor(uTime * 24.0);
  float dust = speck(at * 0.75 + tick * vec2(17.3, 9.1)) + speck(at * 0.75 + tick * vec2(3.7, 29.9) + 40.0) - 1.0;
  return c + dust * 0.04 * much * (0.25 + 3.0 * l * (1.0 - l));
}
`;

const FILM = /* glsl */ `
/** 0 is the natural look, 1 the cinematic one. */
uniform float uFilm;
uniform float uTime;
/** Takes and gives values of the screen, 0 to 1. The cabin gets less of it, so that every label stays readable. */
vec3 film(vec3 s, bool cabin) {
  float much = uFilm * (cabin ? 0.5 : 1.0);
  // The hour before sunset and after sunrise, until the sky has lost its color.
  float gold = smoothstep(0.40, 0.08, uTrueSun.y) * smoothstep(-0.17, -0.05, uTrueSun.y);
  float steep = mix(mix(0.42, 0.22, gold), 0.03, uNight);
  // What is brighter than this gets brighter, what is darker gets darker.
  const float P = 0.38;
  vec3 low = P * pow(max(s, 0.0) / P, vec3(1.0 + steep));
  vec3 high = 1.0 - (1.0 - P) * pow(max(1.0 - s, 0.0) / (1.0 - P), vec3(1.0 + steep));
  vec3 c = mix(low, high, step(P, s));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float shade = 1.0 - smoothstep(0.0, 0.50, l);
  float light = smoothstep(0.30, 0.92, l);
  // Shadows go toward blue and get back what the curve took from them.
  c += shade * mix(mix(vec3(-0.004, 0.010, 0.026), vec3(-0.004, 0.012, 0.034), gold), vec3(-0.004, 0.006, 0.030), uNight);
  c *= mix(vec3(1.0), mix(vec3(1.030, 1.002, 0.950), vec3(1.050, 0.976, 0.905), gold), light);
  l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float warm = clamp((c.r - c.b) * 2.2, 0.0, 1.0);
  // Low sun turns gold into orange, and runs into cream instead of a hard yellow where it is brightest.
  c.g -= 0.036 * gold * warm * smoothstep(0.10, 0.45, l) * (1.0 - smoothstep(0.75, 1.0, l));
  float green = clamp((c.g - max(c.r, c.b)) * 5.0, 0.0, 1.0);
  c = l + (c - l) * (1.12 - 0.12 * green + 0.12 * gold * warm * (1.0 - smoothstep(0.45, 0.80, l)) + 0.12 * uNight * warm);
  c = mix(c, l * vec3(1.075, 0.985, 0.80), 0.62 * gold * warm * smoothstep(0.58, 0.95, l));
  return mix(s, clamp(c, 0.0, 1.0), much);
}
/** Dark corners. The upper half of the way leads to black. */
float corners(vec2 uv, float much) {
  vec2 v = uv - 0.5;
  float r = dot(v, v);
  return max(0.0, 1.0 - r * 1.1 * much - 4.0 * r * r * 0.5 * smoothstep(0.5, 1.0, much));
}
`;

const GLOWING = /* glsl */ `
uniform sampler2D uGlow;
uniform float uGlows;
`;

const DIRECT = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform float uSharpen;
${BLEND}
${TONE}
${FILM}
${GRAIN}
${GLOWING}
uniform float uGrain;
uniform float uCorners;
uniform float uFringes;
/** Lens flare: where the sun is in the picture, how strong, and width over height. */
uniform vec4 uFlare;
/** Motion blur: how many pictures long the shutter is open, 0 for none. */
uniform float uShutter;
uniform mat4 uOldView;
uniform vec3 uMoved;
/** Turns a place seen from the camera into a box around the own aircraft, -1 to 1. */
uniform mat4 uCraftBox;
/** The own aircraft goes along with the camera and stays sharp. */
bool own(vec2 uv, float d) {
  if (isCockpit(d)) return true;
  if (isSky(d) || worldDepth(d) > 40.0) return false;
  vec3 p = uToWorld * vec3((uv * 2.0 - 1.0) * uRay.xy + uRayShift, -1.0) * worldDepth(d);
  vec3 q = abs((uCraftBox * vec4(p, 1.0)).xyz);
  return max(q.x, max(q.y, q.z)) < 1.0;
}
/** Way of a pixel across the picture while the shutter is open. */
vec2 way(vec2 uv, float d) {
  float far = isSky(d) ? 1.0e6 : worldDepth(d);
  vec3 p = uToWorld * vec3((uv * 2.0 - 1.0) * uRay.xy + uRayShift, -1.0) * far;
  vec4 q = uOldView * vec4(p + (isSky(d) ? vec3(0.0) : uMoved), 1.0);
  if (q.w <= 0.0) return vec2(0.0);
  vec2 v = (uv - (q.xy / q.w * 0.5 + 0.5)) * uShutter;
  return v * min(1.0, 0.045 / max(length(v), 1e-6));
}
/** Soft circles that the sun throws through a lens onto the line across the middle, and a thin streak. */
vec3 flare(vec2 uv) {
  vec2 wide = vec2(uFlare.w, 1.0);
  vec2 s = (uFlare.xy - 0.5) * wide;
  vec2 p = (uv - 0.5) * wide;
  vec3 sum = vec3(0.0);
  const vec4 AT = vec4(-0.35, -0.62, -1.05, 0.45);
  const vec4 SIZE = vec4(0.045, 0.085, 0.16, 0.028);
  const mat4x3 TINT = mat4x3(0.9, 0.55, 0.25, 0.25, 0.65, 0.45, 0.35, 0.40, 0.95, 1.0, 0.75, 0.40);
  for (int k = 0; k < 4; k++) {
    float r = length(p - s * AT[k]) / SIZE[k];
    // Brighter at the rim, as the blades of the aperture draw it.
    sum += TINT[k] * smoothstep(1.0, 0.86, r) * (0.35 + 0.65 * r * r) * 0.10;
  }
  vec2 o = p - s;
  sum += vec3(0.45, 0.62, 1.0) * exp(-abs(o.y) * 130.0) * exp(-abs(o.x) * 2.6) * 0.34;
  return sum * uFlare.z;
}
void main() {
  vec3 c = textureLod(uScene, vUv, 0.0).rgb;
  float d = textureLod(uDepth, vUv, 0.0).r;
  float blurred = 0.0;
  if (uShutter > 0.0 && !own(vUv, d)) {
    vec2 v = way(vUv, d);
    float long_ = length(v / uPixel);
    blurred = smoothstep(0.8, 1.8, long_);
    if (blurred > 0.0) {
      float shift = grain(gl_FragCoord.xy) + 0.5;
      vec3 sum = c;
      float count = 1.0;
      for (int k = 0; k < 8; k++) {
        vec2 at = vUv + v * ((float(k) + shift) / 8.0 - 0.5);
        if (own(at, textureLod(uDepth, at, 0.0).r)) continue;
        sum += textureLod(uScene, at, 0.0).rgb;
        count += 1.0;
      }
      c = mix(c, sum / count, blurred);
    }
  }
  if (uFringes > 0.0 && !isCockpit(d)) {
    vec2 o = (vUv - 0.5) * dot(vUv - 0.5, vUv - 0.5) * 0.022 * uFringes;
    c.r = textureLod(uScene, vUv - o, 0.0).r;
    c.b = textureLod(uScene, vUv + o, 0.0).b;
  } else if (uSharpen > 0.0 && blurred < 1.0) {
    vec3 a = textureLod(uScene, vUv + vec2(uPixel.x, 0.0), 0.0).rgb;
    vec3 b = textureLod(uScene, vUv - vec2(uPixel.x, 0.0), 0.0).rgb;
    vec3 e = textureLod(uScene, vUv + vec2(0.0, uPixel.y), 0.0).rgb;
    vec3 f = textureLod(uScene, vUv - vec2(0.0, uPixel.y), 0.0).rgb;
    vec3 lo = min(c, min(min(a, b), min(e, f)));
    vec3 hi = max(c, max(max(a, b), max(e, f)));
    // Held inside the range of the neighbors, so edges get crisp without halos.
    c = clamp(c + (c - (a + b + e + f) * 0.25) * uSharpen * (1.0 - blurred), lo, hi);
  }
  bool cabin = isCockpit(d);
  float open = opened(cabin);
  focus = uFocus;
  c = blend(vUv, c, d);
  // A window frame before a bright town gets some of it as well: it is the eye that glows, not the town.
  if (uGlows > 0.0) c += textureLod(uGlow, vUv, 0.0).rgb * uGlows * (cabin ? 0.4 : 1.0) / open;
  vec3 shown = tone(c, open, cabin ? 0.0 : 1.0);
  // The brightness of the glow at the place of the sun knows whether a cloud or a hill hides it.
  if (uFlare.z > 0.0) shown += flare(vUv) * min(textureLod(uGlow, uFlare.xy, 0.0).rgb, 1.5) * (1.0 - shown);
  vec3 o = toScreen(shown);
  if (uFilm > 0.0) o = film(o, cabin);
  if (uGrain > 0.0) o = grained(o, gl_FragCoord.xy * uGrainSize, cabin ? uGrain * 0.5 : uGrain);
  o *= corners(vUv, max(uCorners, uCorners + 0.35 * focus));
  // The panel stays readable, but no longer outshines the world.
  if (cabin) o *= 1.0 - 0.3 * focus * (1.0 - uFocusNight);
  color = vec4(o + grain(gl_FragCoord.xy) / 255.0, 1.0);
}`;

const COMBINE = /* glsl */ `
in vec2 vUv;
out vec4 color;
${BLEND}
void main() {
  focus = uFocus;
  float d = textureLod(uDepth, vUv, 0.0).r;
  color = vec4(blend(vUv, textureLod(uScene, vUv, 0.0).rgb, d), 1.0);
}`;

/**
 * One pixel that holds how far the eye opens for the present view: looks at 96 places of the picture and
 * moves toward what suits them, quickly into the light and slowly into the dark.
 */
const ADAPT = /* glsl */ `
out vec4 color;
uniform sampler2D uBeforeEye;
uniform float uKey;
uniform float uApron;
uniform float uExposure;
/** Time since the last picture, s; below zero nothing earlier counts. */
uniform float uPassed;
${BLEND}
void main() {
  float sum = 0.0;
  float count = 0.0;
  for (int k = 0; k < 96; k++) {
    vec2 uv = (vec2(float(k % 12), float(k / 12)) + 0.5) / vec2(12.0, 8.0);
    float d = textureLod(uDepth, uv, 0.0).r;
    if (isCockpit(d)) continue;
    vec3 c = blend(uv, textureLod(uScene, uv, 0.0).rgb, d);
    // The middle of the view counts more. Roots keep single bright spots from ruling.
    vec2 o = uv - 0.5;
    float w = 1.2 - dot(o, o);
    sum += w * sqrt(min(dot(c, vec3(0.2126, 0.7152, 0.0722)) * uExposure, 40.0));
    count += w;
  }
  float mean = count > 0.0 ? sum / count : 0.0;
  // Under the floodlights of an airport the eye is used to more light than out in the night.
  float key = uKey * (1.0 + 1.9 * uApron);
  float want = count > 4.0 ? clamp(pow(key / max(mean * mean, 1e-4), 0.8), 0.07, 1.5) : 1.0;
  float was = texelFetch(uBeforeEye, ivec2(0), 0).r;
  float follow = 1.0 - exp(-uPassed * (want < was ? 2.5 : 0.9));
  color = vec4(uPassed < 0.0 ? want : exp(mix(log(max(was, 1e-3)), log(want), follow)), mean * mean, 0.0, 1.0);
}`;

const TEMPORAL = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform sampler2D uNow;
uniform sampler2D uDepth;
uniform sampler2D uBefore;
uniform vec4 uRay;
uniform vec2 uRayShift;
uniform mat3 uToWorld;
uniform mat4 uOldView;
uniform vec3 uMoved;
uniform vec2 uJitter;
uniform vec2 uPixel;
uniform float uKeep;
${GLSL_DEPTH}
vec3 squash(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 expand(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
/** Smooth cubic reading of the old picture with five taps, so that it stays sharp. */
vec3 history(vec2 uv, vec2 size) {
  vec2 p = uv * size;
  vec2 c = floor(p - 0.5) + 0.5;
  vec2 f = p - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 a = (c - 1.0) / size;
  vec2 b = (c + w2 / w12) / size;
  vec2 d = (c + 2.0) / size;
  vec4 s = vec4(textureLod(uBefore, vec2(b.x, a.y), 0.0).rgb, 1.0) * w12.x * w0.y
    + vec4(textureLod(uBefore, vec2(a.x, b.y), 0.0).rgb, 1.0) * w0.x * w12.y
    + vec4(textureLod(uBefore, b, 0.0).rgb, 1.0) * w12.x * w12.y
    + vec4(textureLod(uBefore, vec2(d.x, b.y), 0.0).rgb, 1.0) * w3.x * w12.y
    + vec4(textureLod(uBefore, vec2(b.x, d.y), 0.0).rgb, 1.0) * w12.x * w3.y;
  return max(s.rgb / s.a, 0.0);
}
void main() {
  vec2 uv = vUv + uJitter;
  vec3 now = squash(textureLod(uNow, uv, 0.0).rgb);
  vec3 mean = now;
  vec3 square = now * now;
  float d = textureLod(uDepth, uv, 0.0).r;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k < 2 ? float(k * 2 - 1) : 0.0, k < 2 ? 0.0 : float(k * 2 - 5)) * uPixel;
    vec3 c = squash(textureLod(uNow, uv + o, 0.0).rgb);
    mean += c;
    square += c * c;
    float e = textureLod(uDepth, uv + o, 0.0).r;
    d = uDepthRange.w > 0.5 ? max(d, e) : min(d, e);
  }
  mean /= 5.0;
  vec3 dev = sqrt(max(square / 5.0 - mean * mean, 0.0));
  vec2 old = vUv;
  if (!isCockpit(d)) {
    vec3 view = vec3((vUv * 2.0 - 1.0) * uRay.xy + uRayShift, -1.0);
    float far = isSky(d) ? 1.0e6 : worldDepth(d);
    vec4 q = uOldView * vec4(uToWorld * view * far + (isSky(d) ? vec3(0.0) : uMoved), 1.0);
    old = q.xy / q.w * 0.5 + 0.5;
  }
  if (any(lessThan(old, vec2(0.0))) || any(greaterThan(old, vec2(1.0)))) { color = vec4(expand(now), 1.0); return; }
  vec3 before = squash(history(old, vec2(textureSize(uBefore, 0))));
  before = clamp(before, mean - dev * 1.25, mean + dev * 1.25);
  color = vec4(expand(mix(now, before, uKeep)), 1.0);
}`;

const SHOW = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform sampler2D uPictureIn;
uniform vec2 uPixel;
uniform float uSharpen;
${TONE}
${FILM}
${GRAIN}
${GLOWING}
uniform float uGrain;
uniform float uCorners;
void main() {
  float e = opened(false);
  vec3 c = tone(textureLod(uPictureIn, vUv, 0.0).rgb, e, 1.0);
  vec3 s = tone(textureLod(uPictureIn, vUv + vec2(uPixel.x, 0.0), 0.0).rgb, e, 1.0)
    + tone(textureLod(uPictureIn, vUv - vec2(uPixel.x, 0.0), 0.0).rgb, e, 1.0)
    + tone(textureLod(uPictureIn, vUv + vec2(0.0, uPixel.y), 0.0).rgb, e, 1.0)
    + tone(textureLod(uPictureIn, vUv - vec2(0.0, uPixel.y), 0.0).rgb, e, 1.0);
  c = clamp(c + (c - s * 0.25) * uSharpen, 0.0, 1.0);
  if (uGlows > 0.0) c = 1.0 - (1.0 - c) * exp(-textureLod(uGlow, vUv, 0.0).rgb * uGlows);
  vec3 o = toScreen(c);
  if (uFilm > 0.0) o = film(o, false);
  if (uGrain > 0.0) o = grained(o, gl_FragCoord.xy * uGrainSize, uGrain);
  o *= corners(vUv, uCorners);
  color = vec4(o + grain(gl_FragCoord.xy) / 255.0, 1.0);
}`;

/** Two ways to develop the same light: as the eye sees it, and as film would show it. */
export type Look = 'natural' | 'cinematic';

/** What a camera adds to the picture, 0 to 1 each; see camera/effects.ts. */
export interface Lens {
  blur: number;
  corners: number;
  grain: number;
  glow: number;
  flare: number;
  fringes: number;
  sharp: number;
}
/** Points that a strip of a large blurred picture may read: some hundredths of a second. */
const STRIP = 60e6;
/** Seconds that the shutter of a film camera is open. */
const SHUTTER = 1 / 48;
/** A box around the aircraft in its own axes, m: middle and half its size. The ground under it stays outside. */
const CRAFT = { middle: [0, 0.4, 1.2], half: [5.8, 1.55, 5.4] } as const;

/** Last step: clouds and haze over the scene, then exposure, contrast and sharpening. */
export class FinalPicture {
  private readonly direct: Fullscreen;
  private readonly combine: Fullscreen;
  private readonly temporal: Fullscreen;
  private readonly show: Fullscreen;
  private readonly adapt: Fullscreen;
  private readonly bright: Fullscreen;
  private readonly glow: Glow;
  private readonly blurred: Fullscreen;
  private plain: THREE.WebGLRenderTarget | null = null;
  /** The lens of a photograph, or null for eyes, which see everything sharp. */
  sharp: Focus | null = null;
  /** Exposure added by hand, in stops. */
  push = 0;
  /** Time stands still: the eye gets used to every light at once. */
  still = false;
  /** Set for large pictures, so that their grain is not finer than on the screen. */
  grainSize = 1;
  /** How strongly bright things glow; nothing is drawn for it at 0. */
  shine = 0;
  private glowed = false;
  readonly lens: Lens = {
    ...{ blur: 0, corners: 0.2, grain: 0, glow: 1, flare: 0, fringes: 0, sharp: 0.35 },
  };
  /** How much of the cinematic look is laid over the natural one, 0 to 1. */
  film = 0;
  /** How far the world steps back behind the threads of the air, 0 to 1. */
  focus = 0;
  private readonly eyes = [0, 1].map(
    () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }),
  );
  private eye = 0;
  /** The next picture starts with fresh eyes. */
  private blink = true;
  private readonly u = {
    uScene: { value: null as THREE.Texture | null },
    uDepth: { value: null as THREE.Texture | null },
    uClouds: { value: null as THREE.Texture | null },
    uRay: { value: new THREE.Vector4() },
    uRayShift: { value: new THREE.Vector2() },
    uToWorld: { value: new THREE.Matrix3() },
    uHasClouds: { value: 0 },
    uFront: { value: null as THREE.Texture | null },
    uHasFront: { value: 0 },
    uCraft: { value: new THREE.Vector3() },
    uSharpen: { value: 0.35 },
    uPixel: { value: new THREE.Vector2() },
    uNow: { value: null as THREE.Texture | null },
    uBefore: { value: null as THREE.Texture | null },
    uOldView: { value: new THREE.Matrix4() },
    uMoved: { value: new THREE.Vector3() },
    uJitter: { value: new THREE.Vector2() },
    uKeep: { value: 0.9 },
    uPictureIn: { value: null as THREE.Texture | null },
    uAdapted: { value: null as THREE.Texture | null },
    uBeforeEye: { value: null as THREE.Texture | null },
    uPassed: { value: 0 },
    uGlow: { value: null as THREE.Texture | null },
    uGlows: { value: 0 },
    uFocus: { value: 0 },
    uFilm: { value: 0 },
    uFrom: { value: 0.35 },
    uGrain: { value: 0 },
    uCorners: { value: 0.2 },
    uFringes: { value: 0 },
    uFlare: { value: new THREE.Vector4() },
    uShutter: { value: 0 },
    uCraftBox: { value: new THREE.Matrix4() },
    ...{
      uPush: { value: 1 },
      uSharpAt: { value: 10 },
      uSharpDepth: { value: 0 },
      uBlur: { value: 0 },
    },
    ...{ uTaps: { value: 90 }, uWide: { value: 1.6 }, uGrainSize: { value: 1 } },
  };
  private mixed: THREE.WebGLRenderTarget | null = null;
  private past: THREE.WebGLRenderTarget[] = [];
  private turn = 0;
  private fresh = true;
  /** Fog lies on the land: it can stand behind the own aircraft from everywhere. */
  foggy = false;

  constructor(private readonly shared: Shared) {
    const all = {
      ...this.u,
      uFocusNight: shared.uNight,
      ...pick(
        shared,
        'uExposure',
        'uNight',
        'uTrueSun',
        'uKey',
        'uApron',
        'uTime',
        ...DEPTH_KEYS,
        ...HAZE_KEYS,
      ),
    };
    this.direct = new Fullscreen(DIRECT, all);
    this.combine = new Fullscreen(COMBINE, all);
    this.temporal = new Fullscreen(TEMPORAL, all);
    this.show = new Fullscreen(SHOW, all);
    this.adapt = new Fullscreen(ADAPT, all);
    this.bright = new Fullscreen(BRIGHT, all);
    this.glow = new Glow(this.bright);
    this.blurred = new Fullscreen(lensBlur(GRAIN), all);
  }

  cut(): void {
    this.fresh = true;
    this.blink = true;
  }

  draw(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    scene: THREE.WebGLRenderTarget,
    clouds: THREE.Texture | null,
    front: THREE.Texture | null,
    dt: number,
    /** The own aircraft from the camera, or null inside of it. */
    body: THREE.Object3D | null,
    /** Way of the camera since the last picture, and the view of that picture. */
    motion: { moved: THREE.Vector3; previous: THREE.Matrix4 },
    temporal: {
      moved: THREE.Vector3;
      previous: THREE.Matrix4;
      jitter: THREE.Vector2;
      width: number;
      height: number;
    } | null,
  ): void {
    const { u, lens } = this;
    const craft = body?.position ?? null;
    this.expose(camera, body, motion, dt);
    const p = camera.projectionMatrix.elements;
    u.uScene.value = scene.texture;
    u.uDepth.value = scene.depthTexture;
    u.uClouds.value = clouds;
    u.uHasClouds.value = clouds ? 1 : 0;
    u.uFront.value = front;
    u.uHasFront.value = front ? 1 : 0;
    const [box, eye] = [this.shared.uCloudBox.value, this.shared.uCloudShift.value.y];
    const among = this.foggy || (eye > box.y - 50 && eye < box.z + 50);
    // 7 m reach around the whole aircraft. From the cabin its parts can be anywhere.
    const c = craft && craft.clone().applyMatrix4(camera.matrixWorldInverse);
    if (!among) u.uCraft.value.z = 0;
    else if (!c || c.z > -8) u.uCraft.value.set(0.5, 0.5, 9);
    else {
      const [x, y] = [(p[0]! * c.x) / -c.z, (p[5]! * c.y) / -c.z];
      u.uCraft.value.set(0.5 + x / 2, 0.5 + y / 2, (p[5]! * 7) / -c.z / 2);
    }
    u.uRay.value.set(1 / p[0]!, 1 / p[5]!, 0, 0);
    u.uRayShift.value.set(p[8]! / p[0]!, p[9]! / p[5]!);
    u.uToWorld.value.setFromMatrix4(camera.matrixWorld);
    u.uPixel.value.set(1 / scene.width, 1 / scene.height);
    u.uPassed.value = this.blink || this.still ? -1 : dt;
    u.uBeforeEye.value = this.eyes[this.eye]!.texture;
    this.eye = 1 - this.eye;
    this.adapt.draw(renderer, this.eyes[this.eye]!);
    u.uAdapted.value = this.eyes[this.eye]!.texture;
    this.blink = false;
    u.uFocus.value = this.focus;
    u.uFilm.value = this.film;
    // At night every lamp glows. The cinematic look glows by day too, but only around the sun and what mirrors it.
    const night = this.shared.uNight.value;
    u.uFrom.value = 0.35 + 0.95 * (1 - night) * this.film;
    const { shine } = this;
    u.uGlows.value = shine * lens.glow;
    // Drawn once by day too, while the flight is being prepared: its programs must be there when night falls.
    const due = u.uGlows.value > 0 || u.uFlare.value.z > 0 || !this.glowed;
    u.uGlow.value = due ? this.glow.draw(renderer, scene.width, scene.height) : null;
    this.glowed = true;
    u.uPush.value = 2 ** this.push;
    if (!temporal) {
      this.develop(renderer, scene, camera.aspect);
      return;
    }
    const make = (w: number, h: number) =>
      new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    if (this.mixed?.width !== scene.width || this.mixed.height !== scene.height) {
      this.mixed?.dispose();
      this.mixed = make(scene.width, scene.height);
    }
    if (this.past[0]?.width !== temporal.width || this.past[0].height !== temporal.height) {
      for (const t of this.past) t.dispose();
      this.past = [make(temporal.width, temporal.height), make(temporal.width, temporal.height)];
      this.fresh = true;
    }
    this.combine.draw(renderer, this.mixed);
    u.uNow.value = this.mixed.texture;
    u.uBefore.value = this.past[this.turn]!.texture;
    u.uMoved.value.copy(temporal.moved);
    u.uOldView.value.copy(temporal.previous);
    u.uJitter.value.copy(temporal.jitter);
    u.uKeep.value = this.fresh ? 0 : 0.9;
    this.turn = 1 - this.turn;
    this.temporal.draw(renderer, this.past[this.turn]!);
    u.uPictureIn.value = this.past[this.turn]!.texture;
    u.uPixel.value.set(1 / temporal.width, 1 / temporal.height);
    this.show.draw(renderer, null);
    this.fresh = false;
  }

  /** The finished picture, through a lens when there is one. */
  private develop(
    renderer: THREE.WebGLRenderer,
    scene: THREE.WebGLRenderTarget,
    aspect: number,
  ): void {
    const { u, sharp } = this;
    if (!sharp || sharp.blur < 0.0005) {
      this.plain?.dispose();
      this.plain = null;
      this.direct.draw(renderer, null);
      return;
    }
    if (this.plain?.width !== scene.width || this.plain.height !== scene.height) {
      this.plain?.dispose();
      this.plain = new THREE.WebGLRenderTarget(scene.width, scene.height, { depthBuffer: false });
    }
    // The grain belongs to the film, behind the lens: it comes last.
    const grain = u.uGrain.value;
    u.uGrain.value = 0;
    this.direct.draw(renderer, this.plain);
    u.uGrain.value = grain;
    u.uPictureIn.value = this.plain.texture;
    u.uSharpAt.value = sharp.meters;
    u.uSharpDepth.value = sharp.depth;
    u.uBlur.value = sharp.blur;
    u.uTaps.value = sharp.taps;
    u.uWide.value = aspect;
    this.blurred.draw(renderer, null);
  }

  /**
   * Blurs the last picture with so many points that the chip would stand still for seconds: strip by
   * strip, with a pause after each. The canvas has it when this ends.
   */
  async blurSlowly(
    renderer: THREE.WebGLRenderer,
    taps: number,
    next: () => Promise<unknown>,
  ): Promise<void> {
    const { u, plain } = this;
    if (!plain) return;
    const { width, height } = plain;
    const slow = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
    slow.scissorTest = true;
    const strips = Math.ceil((width * height * taps) / STRIP);
    u.uTaps.value = taps;
    const grain = u.uGrain.value;
    u.uGrain.value = 0;
    const gl = renderer.getContext();
    for (let k = 0; k < strips; k++) {
      const from = Math.floor((height * k) / strips);
      slow.scissor.set(0, from, width, Math.floor((height * (k + 1)) / strips) - from);
      u.uPictureIn.value = plain.texture;
      this.blurred.draw(renderer, slow);
      gl.flush();
      await next();
    }
    // Without a blur the same shader only copies.
    const { value } = u.uBlur;
    u.uPictureIn.value = slow.texture;
    u.uBlur.value = u.uTaps.value = 0;
    u.uGrain.value = grain;
    this.blurred.draw(renderer, null);
    u.uBlur.value = value;
    slow.dispose();
  }

  /** Sets everything that belongs to the lens and the shutter. */
  private expose(
    camera: THREE.PerspectiveCamera,
    body: THREE.Object3D | null,
    { moved, previous }: { moved: THREE.Vector3; previous: THREE.Matrix4 },
    dt: number,
  ): void {
    const { u, lens } = this;
    u.uGrain.value = lens.grain;
    u.uGrainSize.value = this.grainSize;
    u.uCorners.value = lens.corners;
    u.uFringes.value = lens.fringes;
    u.uSharpen.value = lens.sharp;
    // A slow picture shows a longer way: the shutter does not wait for it.
    u.uShutter.value = dt > 0 && !this.blink ? Math.min(2, (lens.blur * SHUTTER) / dt) : 0;
    u.uMoved.value.copy(moved);
    u.uOldView.value.copy(previous);
    if (body) {
      const { middle, half } = CRAFT;
      const box = new THREE.Matrix4().makeScale(...half).setPosition(...middle);
      u.uCraftBox.value.copy(body.matrixWorld).multiply(box).invert();
    } else u.uCraftBox.value.makeScale(0, 0, 0).setPosition(9, 9, 9);
    const sun = this.shared.uTrueSun.value;
    const f = u.uFlare.value;
    f.z = 0;
    if (lens.flare <= 0 || sun.y < -0.02) return;
    const q = sun.clone().multiplyScalar(1000).applyMatrix4(camera.matrixWorldInverse);
    if (q.z > -1) return;
    q.applyMatrix4(camera.projectionMatrix);
    const [x, y] = [q.x * 0.5 + 0.5, q.y * 0.5 + 0.5];
    // It fades out at the edge of the picture, where nothing tells any more whether the sun is hidden.
    const edge = Math.min(x, 1 - x, y, 1 - y);
    f.set(x, y, 1.6 * lens.flare * Math.max(0, Math.min(1, edge / 0.04)), camera.aspect);
  }

  dispose(): void {
    this.mixed?.dispose();
    this.plain?.dispose();
    this.glow.dispose();
    for (const t of [...this.past, ...this.eyes]) t.dispose();
  }
}
