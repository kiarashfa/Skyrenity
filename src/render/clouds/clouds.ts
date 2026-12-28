import * as THREE from 'three';
import { Fullscreen } from '../fullscreen.ts';
import { GLSL_DEPTH, GLSL_HAZE, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { DEPTH_KEYS, HAZE_KEYS, LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { GLSL_FOG } from './fog.ts';
import { GLSL_SHOWERS } from './showers.ts';
import { CELL, WIDE } from './volume.ts';

const MARCH = /* glsl */ `
in vec2 vUv;
layout(location = 0) out vec4 color;
layout(location = 1) out vec4 extra;
uniform sampler2D uDepth;
uniform sampler2D uNoise;
uniform highp sampler3D uCloudA;
uniform highp sampler3D uCloudB;
uniform float uCloudMix;
uniform float uCloudWear;
uniform highp sampler3D uCloudFine;
uniform vec4 uCloudSheets;
uniform vec4 uFlash;
uniform vec3 uSunHigh;
uniform vec4 uCloudBox;
uniform vec3 uCloudShift;
uniform vec3 uSunDir;
uniform vec4 uRay;
uniform vec2 uRayShift;
uniform mat3 uToWorld;
uniform float uFrame;
uniform int uSteps;
${GLSL_DEPTH}
${GLSL_SKY}
${GLSL_HAZE}
${GLSL_LIGHT}
const float WIDTH = ${WIDE * CELL}.0;
vec4 cloud(vec3 uvw) {
  // Two reads only while one state of the sky fades into the next.
  vec4 c = vec4(0.0);
  if (uCloudMix < 1.0) c = textureLod(uCloudA, uvw, 0.0);
  if (uCloudMix > 0.0) c = mix(c, textureLod(uCloudB, uvw, 0.0), uCloudMix);
  return c;
}
float phase(float mu, float g) {
  return 0.0795775 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
}
${GLSL_FOG}
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
const float BEND = 1.0 / 12742000.0;
/** Way to a height above the eye along a ray; the earth bends away below it. */
float wayUp(float gap, float up) { return (sqrt(up * up + 4.0 * gap * BEND) - up) / (2.0 * BEND); }
/** Structure inside of clouds; pictures that need no memory. For comparing, each can be turned off. */
uniform vec2 uTry;
uniform sampler2D uTown;
uniform vec4 uTownAt;
/** Light of the towns below that reaches a height, m above the sea. */
vec3 townLight(vec2 at, float height) {
  if (uTownAt.w <= 0.0) return vec3(0.0);
  float n = textureLod(uTown, (uTownAt.xy + at) * uTownAt.z + 0.5, 0.0).r;
  return vec3(1.0, 0.70, 0.42) * uTownAt.w * n * exp(-max(height, 0.0) / 900.0);
}
${GLSL_SHOWERS}
float forward(float mu) { return mix(phase(mu, 0.72), phase(mu, -0.18), 0.45) * 12.566 * 0.42 + 0.35; }

/** Density at a place. The fine structure bites into the soft rim of the block, and fades out far away. */
float carved(vec3 p, float h, float soft, float near) {
  if (soft <= 0.0) return 0.0;
  // Nothing can bite through the core.
  if (soft > 0.97) return 1.0;
  float worn = 0.42;
  if (near > 0.0) {
    vec3 f = textureLod(uCloudFine, p * (1.0 / 980.0), 0.0).rgb;
    float close = smoothstep(0.35, 1.0, near);
    vec3 g = close > 0.0 ? textureLod(uCloudFine, p.zxy * (1.0 / 171.0) + 0.37, 0.0).rgb : f;
    // Round heads above, threads at the foot.
    float heads = mix(f.r, f.r * 0.74 + g.g * 0.26, close);
    float threads = mix(f.b, f.b * 0.68 + g.b * 0.32, close);
    worn = mix(worn, 1.0 - mix(threads, heads, smoothstep(0.02, 0.16, h)), min(1.0, near * 3.0));
  }
  worn *= uCloudWear;
  return clamp((soft - worn) / max(1.0 - worn, 0.15) * mix(1.5, 3.2, near), 0.0, 1.0);
}

/** Light and leftover of the low clouds between the eye and a limit; the mean way goes to far. */
vec4 block(vec3 dir, float limit, float dither, out float far) {
  far = 90000.0;
  float eye = uCloudShift.y;
  float bottom = uCloudBox.y;
  float top = uCloudBox.z;
  float t0 = 0.0;
  float t1 = min(limit, 90000.0);
  const vec4 NOTHING = vec4(0.0, 0.0, 0.0, 1.0);
  if (eye < bottom) {
    if (dir.y <= -0.02) return NOTHING;
    float b = max(dir.y, 0.0);
    t0 = wayUp(bottom - eye, b);
    t1 = min(t1, wayUp(top - eye, b));
  } else if (eye > top) {
    if (dir.y >= 0.0) return NOTHING;
    t0 = (eye - top) / -dir.y;
    t1 = min(t1, (eye - bottom) / -dir.y);
  } else {
    float edge = dir.y > 0.0 ? (top - eye) : (eye - bottom);
    t1 = min(t1, edge / max(abs(dir.y), 0.004));
  }
  if (t0 >= t1) return NOTHING;
  float toward = forward(dot(dir, uSunDir));
  // From inside a cloud every ray begins with a step of another length, or the steps would draw lines.
  float t = t0;
  float first = t0 > 0.0 ? 0.0 : 1.0 + 17.0 * dither;
  float through = 1.0;
  vec3 light = vec3(0.0);
  float depthSum = 0.0;
  float weight = 0.0;
  bool inside = t0 <= 0.0;
  for (int i = 0; i < uSteps; i++) {
    if (t >= t1) break;
    vec3 p = uCloudShift + dir * t;
    p.y += t * t * BEND;
    float h = (p.y - bottom) * uCloudBox.w;
    vec4 c = cloud(vec3(p.xz / WIDTH, h));
    // Short steps near the eye, where a wall of cloud would otherwise show them.
    float base = 17.0 + t * 0.0195;
    if (first > 0.0) { base = first; first = 0.0; }
    if (c.r < 0.02) {
      // Empty air: jump as far as the nearest cloud allows.
      inside = false;
      t += max(c.a * 5760.0, base * 1.4);
      continue;
    }
    if (!inside) {
      // First contact: back up a little and start with an offset per pixel to hide the steps.
      inside = true;
      t = max(t0, t - base * dither);
      continue;
    }
    float near = 1.0 - smoothstep(3000.0, 17000.0, t);
    float density = carved(p, h, c.r, near);
    float deep = smoothstep(0.45, 1.0, c.r);
    float glow = 1.0;
    if (t < 1100.0 && density > 0.0 && uTry.x > 0.5) {
      // Inside, denser and thinner parts drift past.
      vec3 m = textureLod(uCloudFine, p.yxz * (1.0 / 610.0) + 0.21, 0.0).rgb;
      vec3 k = textureLod(uCloudFine, p.zyx * (1.0 / 137.0) + 0.63, 0.0).rgb;
      float pocket = smoothstep(0.25, 0.75, m.b * 0.35 + m.r * 0.22 + k.b * 0.43);
      float here = deep * (1.0 - smoothstep(350.0, 1100.0, t));
      // Never thin enough to see far: even the own aircraft stands behind a veil.
      density *= mix(1.0, 0.45 + 0.75 * pocket * pocket, here * smoothstep(30.0, 140.0, t));
      density *= 1.0 + 0.9 * deep * (1.0 - smoothstep(12.0, 70.0, t));
      // Light finds its way through the thin parts; the dense ones stand gray before it.
      glow = mix(1.0, 1.7 - 1.3 * pocket, here);
    }
    if (density > 0.0) {
      // The last piece only counts up to what stands there, so that a veil has no grain.
      float keep = exp(-density * 0.034 * min(base, t1 - t));
      float sun = c.g;
      if (near > 0.3 && through > 0.2) {
        // Small heads shade each other: the same look a short way toward the light.
        vec3 q = p + uSunDir * 48.0;
        float hq = h + uSunDir.y * 48.0 * uCloudBox.w;
        float before = carved(q, hq, cloud(vec3(q.xz / WIDTH, hq)).r, near * 0.6);
        sun *= mix(1.0, 0.42 + 0.72 * exp(-before * 2.4), near);
      }
      // Thin edges scatter light only once and look darker from the lit side.
      float powder = 1.0 - 0.30 * exp(-density * 5.0);
      vec3 lit = uSunColor * sun * toward * powder * 0.86 + mix(uAmbientDown, uAmbientUp, 0.40 + 0.60 * h) * c.b;
      // Deep inside it is brighter toward the top, where the light comes from.
      lit *= glow * (1.0 + uTry.x * 0.42 * dir.y * deep);
      // Towns shine on the undersides.
      lit += townLight(dir.xz * t, p.y) * (1.0 - 0.75 * h) * exp(-h * deep * 1.6);
      if (uFlash.w > 0.0) {
        vec3 to = uFlash.xyz - dir * t;
        lit += vec3(0.72, 0.82, 1.15) * uFlash.w * exp(-dot(to, to) * 1.6e-7);
      }
      float part = through * (1.0 - keep);
      light += lit * part;
      depthSum += t * part;
      weight += part;
      through *= keep;
      if (through < 0.015) { through = 0.0; break; }
    }
    t += base;
  }
  if (weight <= 0.0) return NOTHING;
  far = depthSum / weight;
  vec3 clear = hazeThrough(dir, far);
  return vec4(light * clear + hazeColor(dir) * (1.0 - clear) * weight, through);
}

/** One of the two higher layers, drawn as a thin sheet: color with its share, and the way to it. */
vec4 sheet(vec3 dir, float share, float height, bool ice, float limit, out float far) {
  float gap = height - uCloudShift.y;
  far = 1e9;
  if (share < 0.01 || (gap > 0.0 ? dir.y < -0.01 : dir.y > -0.001)) return vec4(0.0);
  far = gap > 0.0 ? wayUp(gap, max(dir.y, 0.0)) : gap / dir.y;
  if (far > limit) return vec4(0.0);
  float slant = max(abs(dir.y), sqrt(2.0 * abs(gap) * BEND) * 1.4);
  vec2 uv = (uCloudShift.xz + dir.xz * far) / WIDTH;
  // Whole numbers keep the pattern whole where the block repeats. Blur hides what is smaller than a pixel.
  float blur = log2(max(1.0, far * 0.0016 / slant * 0.01));
  float where = textureLod(uNoise, uv.yx + 0.31, blur).a;
  float a;
  float relief = 1.0;
  if (ice) {
    vec2 bent = uv + (textureLod(uNoise, uv * 2.0, blur + 1.0).rg - 0.5) * 0.05;
    vec2 along = vec2(bent.x + bent.y * 2.0, bent.y * 9.0 - bent.x * 4.0);
    float hair = textureLod(uNoise, along, blur + 2.0).r * 0.55 + textureLod(uNoise, along * vec2(2.0, 5.0), blur + 3.5).g * 0.45;
    float level = 1.36 - share * 0.72;
    a = smoothstep(level, level + 0.5, where * 1.1 + hair * 0.9) * 0.55;
  } else {
    float grains = textureLod(uNoise, uv * 9.0, blur + 3.2).r * 0.6 + textureLod(uNoise, uv.yx * 21.0, blur + 4.4).g * 0.4;
    vec2 aside = uSunDir.xz / max(length(uSunDir.xz), 0.2) * 0.0045;
    float other = textureLod(uNoise, (uv + aside) * 9.0, blur + 3.2).r * 0.6 + textureLod(uNoise, (uv + aside).yx * 21.0, blur + 4.4).g * 0.4;
    float level = 1.32 - share * 0.95;
    // Close to the sheet its small lumps come out.
    float close = 1.0 - smoothstep(0.0, 1.6, blur);
    float lumps = close > 0.0 ? textureLod(uNoise, uv * 67.0, blur + 1.0).b * 0.6 + textureLod(uNoise, uv.yx * 173.0, blur + 2.0).a * 0.4 - 0.5 : 0.0;
    grains += lumps * 0.42 * close;
    a = smoothstep(level, level + 0.34, where * 0.8 + grains);
    float solid = smoothstep(0.8, 1.0, share);
    a = max(a * 0.92, solid * (0.75 + 0.25 * grains));
    relief = clamp(1.0 + (grains - other) * 2.2, 0.5, 1.3) * (gap > 0.0 ? mix(1.0, 0.5, a) : 1.15);
    a = mix(a, 0.999, solid);
  }
  // From the side one looks through more of it; close to the sheet it dissolves instead of cutting the eye.
  a = 1.0 - pow(1.0 - min(a, 0.999), 0.6 + 0.4 / max(slant, 0.2));
  a *= smoothstep(15.0, 220.0, abs(gap));
  float mu = dot(dir, uSunDir);
  bool lower = gap > 0.0;
  float toward = ice ? 0.55 + phase(mu, 0.8) * 1.5 : mix(0.45, 1.0, lower ? 1.0 - a : 1.0) * forward(mu);
  // A closed layer shows no sun from below.
  vec3 sun = uSunHigh * (gap > 0.0 && !ice ? 1.0 - smoothstep(0.6, 1.0, share) : 1.0);
  vec3 c = sun * toward * relief * 0.72 + uAmbientUp * (ice ? 0.35 : 0.62);
  if (gap > 0.0 && !ice) c += townLight(dir.xz * far, height) * 2.0 * relief;
  vec3 clear = hazeThrough(dir, far);
  c = c * clear + hazeColor(dir) * (1.0 - clear);
  a *= 1.0 - smoothstep(120000.0, 260000.0, far);
  return vec4(c * a, a);
}

/** How dense the fog is at a place, given from the camera. */
float mist(vec3 p, float height, float t, out float over) {
  vec3 f = fogAt(uLandEye + p.xz * uLandMeter);
  over = 0.0;
  if (f.z <= 0.0) return 0.0;
  vec3 w = vec3(p.x + uCloudShift.x, height, p.z + uCloudShift.z);
  // Long swells on its top, and small heads where one is close enough to see them.
  vec4 big = textureLod(uNoise, w.xz * (1.0 / 5120.0), 0.0);
  float heads = 0.5;
  if (t < 9000.0) heads = mix(textureLod(uCloudFine, w * (1.0 / 800.0), 0.0).r, 0.5, t / 9000.0);
  float top = f.x + (big.x - 0.5) * 60.0 + (big.y * 0.4 + heads - 0.7) * 62.0 - (1.0 - f.z) * 60.0;
  float foot = f.y + (f.y > 5.0 ? (heads - 0.5) * 40.0 : -20.0);
  over = max(0.0, top - height);
  return smoothstep(0.0, 26.0, over) * smoothstep(-15.0, 25.0, height - foot) * smoothstep(0.0, 0.5, f.z);
}

/** Fog between the eye and a limit: light and what is left of what lies behind. */
vec4 fog(vec3 dir, float limit, float dither, out float far) {
  far = 1e9;
  const vec4 NOTHING = vec4(0.0, 0.0, 0.0, 1.0);
  float eye = uCloudShift.y;
  if (uFog.y <= 0.0 || (eye > uFog.z && dir.y >= 0.0)) return NOTHING;
  float t = eye > uFog.z ? (eye - uFog.z) / -dir.y : 0.0;
  float t1 = min(limit, 70000.0);
  if (dir.y > 0.0) t1 = min(t1, (uFog.z - eye) / dir.y);
  if (t >= t1) return NOTHING;
  float first = t;
  float toward = 0.75 + 0.25 * forward(dot(dir, uSunDir));
  float through = 1.0;
  vec3 light = vec3(0.0);
  float depthSum = 0.0;
  float weight = 0.0;
  float over;
  float base = 22.0;
  t += base * dither * 0.8;
  for (int i = 0; i < 44; i++) {
    if (t >= t1) break;
    base = 22.0 + (t - first) * 0.05 + t * 0.045;
    vec3 p = dir * t;
    float density = mist(p, eye + p.y + t * t * BEND, t, over);
    if (density > 0.0) {
      // Not farther than the ground: the last step only counts as far as it goes.
      float keep = exp(-density * 0.014 * min(base, t1 - t + 1.0));
      vec3 q = p + uSunDir * 120.0;
      float before;
      mist(q, eye + q.y, t, before);
      float shade = 0.35 * exp(-over * 0.004) + 0.65 * exp(-(over * 0.35 + before) * 0.016);
      vec3 lit = uSunColor * shade * toward * 0.80 + uAmbientUp * mix(0.62, 1.0, exp(-over * 0.008));
      // From below: the thinner the fog above a street, the brighter it glows.
      lit += townLight(p.xz, eye + p.y) * (0.35 + 1.5 * exp(-before * 0.02) * exp(-max(0.0, 90.0 - over) * 0.02));
      float part = through * (1.0 - keep);
      light += lit * part;
      depthSum += t * part;
      weight += part;
      through *= keep;
      if (through < 0.015) { through = 0.0; break; }
    }
    t += base;
  }
  if (weight <= 0.0) return NOTHING;
  far = depthSum / weight;
  vec3 clear = hazeThrough(dir, far);
  return vec4(light * clear + hazeColor(dir) * (1.0 - clear) * weight, through);
}

void main() {
  color = vec4(0.0, 0.0, 0.0, 1.0);
  extra = vec4(1.0, 0.0, 0.0, 0.0);
  float d = textureLod(uDepth, vUv, 0.0).r;
  // Nothing is drawn behind the cabin; the mark lets the next pass fill the rim from outside.
  if (isCockpit(d)) { color.a = -1.0; return; }
  vec3 view = vec3((vUv * 2.0 - 1.0) * uRay.xy + uRayShift, -1.0);
  float stretch = length(view);
  vec3 dir = uToWorld * (view / stretch);
  float limit = isSky(d) ? 1.0e8 : worldDepth(d) * stretch;
  vec2 cell = floor(gl_FragCoord.xy);
  float dither = fract(52.9829189 * fract(dot(cell + 5.588238 * mod(uFrame, 32.0), vec2(0.06711056, 0.00583715))));
  float eye = uCloudShift.y;
  float far;
  float way;
  vec4 low = block(dir, limit, dither, far);
  // Sheets above the eye lie behind the low clouds, those below it before them.
  bool under = eye > uCloudSheets.y;
  way = 1e9;
  vec4 middle = under || low.a > 0.01 ? sheet(dir, uCloudSheets.x, uCloudSheets.y, false, limit, way) : vec4(0.0);
  if (under) low = vec4(middle.rgb + low.rgb * (1.0 - middle.a), low.a * (1.0 - middle.a));
  else low = vec4(low.rgb + middle.rgb * low.a, low.a * (1.0 - middle.a));
  if (middle.a > 0.05) far = min(far, way);
  if (low.a > 0.01) {
    vec4 high = sheet(dir, uCloudSheets.z, uCloudSheets.w, true, limit, way);
    low = vec4(low.rgb + high.rgb * low.a, low.a * (1.0 - high.a));
  }
  vec4 rain = showers(dir, limit, dither, way);
  if (rain.a < 1.0) {
    // The curtains hang below the clouds: from above they lie behind them.
    if (eye > uCloudBox.y) low = vec4(low.rgb + rain.rgb * low.a, low.a * rain.a);
    else low = vec4(rain.rgb + low.rgb * rain.a, low.a * rain.a);
    far = min(far, way);
  }
  vec4 bank = fog(dir, limit, dither, way);
  if (bank.a < 1.0) {
    // From above it lies behind the clouds, from below or inside before them.
    if (eye > uFog.z) low = vec4(low.rgb + bank.rgb * low.a, low.a * bank.a);
    else low = vec4(bank.rgb + low.rgb * bank.a, low.a * bank.a);
    far = min(far, way);
  }
  color = low;
  extra = vec4(min(far / 90000.0, 1.0), 0.0, 0.0, 0.0);
}`;

const HISTORY = /* glsl */ `
in vec2 vUv;
layout(location = 0) out vec4 color;
layout(location = 1) out vec4 extra;
uniform sampler2D uNow;
uniform sampler2D uNowDepth;
uniform sampler2D uBefore;
uniform sampler2D uBeforeExtra;
uniform float uCalm;
uniform vec4 uRay;
uniform vec2 uRayShift;
uniform mat3 uToWorld;
uniform mat4 uOldView;
uniform vec3 uMoved;
uniform float uKeep;
uniform vec2 uPixel;
void main() {
  vec4 now = textureLod(uNow, vUv, 0.0);
  vec4 z = textureLod(uNowDepth, vUv, 0.0);
  bool hole = now.a < 0.0;
  vec4 lo = hole ? vec4(1e4) : now;
  vec4 hi = hole ? vec4(-1e4) : now;
  vec4 sum = vec4(0.0);
  float count = 0.0;
  float near = z.r;
  for (int k = 0; k < 8; k++) {
    int m = k + (k >= 4 ? 1 : 0);
    vec2 o = vec2(float(m % 3 - 1), float(m / 3 - 1)) * uPixel;
    vec4 c = textureLod(uNow, vUv + o, 0.0);
    if (c.a < 0.0) continue;
    sum += c;
    count += 1.0;
    lo = min(lo, c);
    hi = max(hi, c);
    if (k == 1 || k == 3 || k == 4 || k == 6) near = min(near, textureLod(uNowDepth, vUv + o, 0.0).r);
  }
  if (hole) {
    extra = vec4(1.0);
    color = count > 0.0 ? sum / count : vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  // Neighbors in place of a memory: without earlier pictures the grain would show.
  vec4 mean = count > 0.0 ? (now * 2.0 + sum) / (count + 2.0) : now;
  extra = vec4(z.r, 0.0, 0.0, 0.0);
  vec3 view = vec3((vUv * 2.0 - 1.0) * uRay.xy + uRayShift, -1.0);
  vec3 p = uToWorld * normalize(view) * near * 90000.0 + uMoved;
  vec4 old = uOldView * vec4(p, 1.0);
  vec2 uv = old.xy / old.w * 0.5 + 0.5;
  bool gone = old.w <= 0.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)));
  if (gone) { color = uCalm > 0.5 ? mean : now; return; }
  vec4 before = textureLod(uBefore, uv, 0.0);
  vec4 room = (hi - lo) * 0.15;
  before = clamp(before, lo - room, hi + room);
  if (uCalm < 0.5) { color = mix(now, before, uKeep); return; }
  // How many pictures the memory holds here. Young places lean on their neighbors, old ones on their past.
  float age = min(textureLod(uBeforeExtra, uv, 0.0).g + 1.0, 12.0);
  // Near clouds pass by quickly: what they looked like a moment ago is wrong soon.
  float slip = length(uMoved) / max(near * 90000.0, 1.0);
  float keep = min(uKeep, 1.0 - 1.0 / (age + 1.0)) * (1.0 - min(0.35, slip * 9.0));
  extra.g = age;
  color = mix(mix(now, mean, max(exp(-age * 0.45), min(0.6, slip * 14.0))), before, keep);
}`;

/** Draws the clouds small, and smooths them with what earlier frames saw. */
export class Clouds {
  private targets: THREE.WebGLRenderTarget[] = [];
  private readonly march: Fullscreen;
  private readonly history: Fullscreen;
  private readonly uSteps = { value: 64 };
  private readonly uFrame = { value: 0 };
  private readonly uDepth = { value: null as THREE.Texture | null };
  private readonly uRay = { value: new THREE.Vector4() };
  private readonly uRayShift = { value: new THREE.Vector2() };
  private readonly uToWorld = { value: new THREE.Matrix3() };
  private readonly uOldView = { value: new THREE.Matrix4() };
  private readonly uMoved = { value: new THREE.Vector3() };
  private readonly uKeep = { value: 0 };
  private readonly uPixel = { value: new THREE.Vector2() };
  private readonly uNow = { value: null as THREE.Texture | null };
  private readonly uNowDepth = { value: null as THREE.Texture | null };
  private readonly uBeforeExtra = { value: null as THREE.Texture | null };
  private readonly uBefore = { value: null as THREE.Texture | null };
  private turn = 0;
  private fresh = true;

  constructor(shared: Shared, land: Record<string, THREE.IUniform>, off: ReadonlySet<string>) {
    const ray = { uRay: this.uRay, uRayShift: this.uRayShift, uToWorld: this.uToWorld };
    this.march = new Fullscreen(MARCH, {
      ...pick(
        shared,
        'uNoise',
        'uCloudWear',
        'uCloudFine',
        'uCloudSheets',
        'uFlash',
        'uSunHigh',
        'uTown',
        'uTownAt',
        ...DEPTH_KEYS,
        ...HAZE_KEYS,
        ...SHADOW_KEYS,
        ...LIGHT_KEYS,
      ),
      uSunColor: shared.uSunCloud,
      ...land,
      ...ray,
      uDepth: this.uDepth,
      uFrame: this.uFrame,
      uSteps: this.uSteps,
      uTry: { value: new THREE.Vector2(off.has('inside') ? 0 : 1, 0) },
    });
    this.history = new Fullscreen(HISTORY, {
      ...ray,
      uNow: this.uNow,
      uNowDepth: this.uNowDepth,
      uBefore: this.uBefore,
      uBeforeExtra: this.uBeforeExtra,
      uCalm: { value: off.has('turns') ? 0 : 1 },
      uOldView: this.uOldView,
      uMoved: this.uMoved,
      uKeep: this.uKeep,
      uPixel: this.uPixel,
    });
  }

  get texture(): THREE.Texture {
    return this.targets[1 + this.turn]!.textures[0]!;
  }

  get pixels(): number {
    const t = this.targets[0];
    return t ? t.width * t.height : 0;
  }

  resize(width: number, height: number, scale: number): void {
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (this.targets[0]?.width === w && this.targets[0].height === h) return;
    for (const t of this.targets) t.dispose();
    this.targets = [0, 1, 2].map(
      () =>
        new THREE.WebGLRenderTarget(w, h, {
          count: 2,
          type: THREE.HalfFloatType,
          depthBuffer: false,
        }),
    );
    this.fresh = true;
  }

  /** Forget earlier frames, after a jump of the camera. */
  cut(): void {
    this.fresh = true;
  }

  draw(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    depth: THREE.Texture,
    moved: THREE.Vector3,
    previous: THREE.Matrix4,
    steps: number,
  ): void {
    const p = camera.projectionMatrix.elements;
    this.uRay.value.set(1 / p[0]!, 1 / p[5]!, 0, 0);
    this.uRayShift.value.set(p[8]! / p[0]!, p[9]! / p[5]!);
    this.uToWorld.value.setFromMatrix4(camera.matrixWorld);
    this.uDepth.value = depth;
    this.uSteps.value = steps;
    this.uFrame.value = (this.uFrame.value + 1) % 1024;
    const raw = this.targets[0]!;
    this.march.draw(renderer, raw);
    this.uNow.value = raw.textures[0]!;
    this.uNowDepth.value = raw.textures[1]!;
    this.uBefore.value = this.texture;
    this.uBeforeExtra.value = this.targets[1 + this.turn]!.textures[1]!;
    this.uMoved.value.copy(moved);
    this.uOldView.value.copy(previous);
    this.uKeep.value = this.fresh ? 0 : 0.9;
    this.uPixel.value.set(1 / raw.width, 1 / raw.height);
    this.turn = 1 - this.turn;
    this.history.draw(renderer, this.targets[1 + this.turn]!);
    this.fresh = false;
  }

  dispose(): void {
    for (const t of this.targets) t.dispose();
  }
}
