/** Side of the region in the units of the map scene. */
export const SIZE = 10;

const NOISE = /* glsl */ `
float cell(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cell(i), cell(i + vec2(1, 0)), f.x),
    mix(cell(i + vec2(0, 1)), cell(i + vec2(1, 1)), f.x), f.y);
}
float layers(vec2 p) {
  float sum = 0.0, part = 0.5;
  for (int k = 0; k < 5; k++) {
    sum += part * noise(p);
    p = p * 2.03 + 17.0;
    part *= 0.5;
  }
  return sum;
}
vec3 tone(vec3 c) {
  c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
float haze(float way) {
  return uAir * (1.0 - exp(-pow(way * 0.19, 1.35)));
}`;

const UNIFORMS = /* glsl */ `
uniform vec3 uSun, uSunColor, uSky, uAirColor;
uniform float uTime, uNight, uCover, uFog, uFade, uTall, uAir;`;

export const LAND_VERTEX = /* glsl */ `
uniform sampler2D uHigh;
uniform float uTall, uTrue;
varying vec2 vUv;
varying vec3 vAt;
void main() {
  vUv = uv;
  vec3 p = position;
  p.y = textureLod(uHigh, uv, 0.0).r * uTrue * uTall;
  vAt = p;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

export const LAND_FRAGMENT = /* glsl */ `
uniform sampler2D uLand, uHigh, uHollow, uNear0, uNear1;
uniform vec4 uAt0, uAt1;
uniform vec2 uFrom;
uniform float uReveal, uTrue, uDim;
${UNIFORMS}
varying vec2 vUv;
varying vec3 vAt;
${NOISE}
float high(vec2 p) {
  return texture2D(uHigh, p).r * uTrue * uTall;
}
// A sharper square around a place, soft at its edges.
vec3 closer(vec3 base, sampler2D map, vec4 at, vec2 t) {
  vec2 q = (vec2(t.x, 1.0 - t.y) - at.xy) / at.z + 0.5;
  vec2 soft = smoothstep(0.0, 0.16, q) * smoothstep(1.0, 0.84, q);
  float k = at.w * soft.x * soft.y;
  return k > 0.0 ? mix(base, texture2D(map, vec2(q.x, 1.0 - q.y)).rgb, k) : base;
}
void main() {
  vec2 t = vUv;
  vec3 base = closer(closer(texture2D(uLand, t).rgb, uNear0, uAt0, t), uNear1, uAt1, t);
  base = pow(base, vec3(2.2));
  float ground = texture2D(uHigh, t).g, e = 1.0 / 1500.0, h = high(t);
  vec3 n = normalize(vec3(
    high(t - vec2(e, 0)) - high(t + vec2(e, 0)),
    2.0 * e * ${SIZE.toFixed(1)},
    high(t + vec2(0, e)) - high(t - vec2(0, e))));
  float open = mix(1.0, texture2D(uHollow, t).r, 0.35 + 0.17 * uTall), lit = 1.0;
  // Shadows of the hills: steps toward the sun.
  vec2 d = vec2(uSun.x, -uSun.z) / ${SIZE.toFixed(1)};
  for (int k = 1; k <= 14; k++) {
    float s = float(k) * 0.022;
    lit = min(lit, 1.0 - smoothstep(0.0, 0.012, high(t + d * s) - (h + uSun.y * s + 0.002)));
  }
  float cloud = smoothstep(1.02 - uCover, 1.24 - uCover,
    layers(vAt.xz * 2.3 + uTime * 0.012 + uSun.xz * 0.08) * 1.25) * (1.0 - uAir * 0.6);
  lit *= 1.0 - 0.62 * cloud;
  vec3 way = cameraPosition - vAt, eye = normalize(way);
  vec3 color = base * (uSunColor * max(dot(n, uSun), 0.0) * lit * 2.5
    + uSky * (0.55 + 0.45 * n.y) * open * 1.15);
  if (ground < 0.99) {
    float fine = smoothstep(3.0, 0.4, length(way));
    float big = mix(0.016, 0.10, smoothstep(0.6, 3.2, length(way)));
    vec3 wave = normalize(vec3(
      (noise(vAt.xz * 70.0 + uTime * 0.5) - 0.5) * big, 1.0,
      (noise(vAt.xz * 70.0 + 9.0 - uTime * 0.4) - 0.5) * big));
    vec2 a = mat2(0.8, 0.6, -0.6, 0.8) * vAt.xz * 430.0;
    vec2 b = mat2(0.28, 0.96, -0.96, 0.28) * vAt.xz * 790.0;
    wave = normalize(wave + fine * 0.05 * vec3(
      noise(a + uTime) + noise(b - uTime) - 1.0, 0.0,
      noise(a + 31.0 - uTime) + noise(b + 17.0 + uTime) - 1.0));
    float shine = pow(max(dot(reflect(-uSun, wave), eye), 0.0), mix(90.0, 38.0, uAir));
    float flat_ = pow(1.0 - max(dot(wave, eye), 0.0), 4.0);
    color += (uSunColor * shine * 1.1 * lit + mix(uSky, uAirColor, uAir) * flat_ * 0.5)
      * (1.0 - ground);
  }
  // Towns are gray, bright and low; at night they glow.
  float town = ground * smoothstep(0.13, 0.34, dot(base, vec3(0.333)))
    * (1.0 - smoothstep(0.02, 0.13, abs(base.r - base.b)))
    * smoothstep(0.055, 0.015, h / uTall * 3.3);
  color += uNight * town * vec3(1.0, 0.62, 0.26)
    * (0.10 + 4.5 * pow(noise(vAt.xz * 150.0), 6.0));
  // Land that has not arrived yet is a plain chart with lines of height.
  float far = distance(vAt.xz, uFrom), seen = 1.0 - smoothstep(uReveal - 0.5, uReveal, far);
  float lines = h / (uTrue * uTall) * 26.0;
  float line = ground * step(0.02, lines)
    * (1.0 - smoothstep(0.0, fwidth(lines) * 1.3, abs(fract(lines - 0.5) - 0.5)));
  float shore = smoothstep(0.0, 0.5, ground) * (1.0 - smoothstep(0.5, 1.0, ground));
  vec3 plate = vec3(0.012, 0.018, 0.022) + vec3(0.16, 0.24, 0.25) * (line * 0.55 + shore * 0.9);
  color = mix(plate, color, seen);
  color += smoothstep(0.06, 0.0, abs(far - uReveal + 0.06)) * step(uReveal, 20.0)
    * vec3(1.0, 0.78, 0.42) * 0.5;
  color *= 1.0 - 0.55 * uDim;
  vec3 air = (uAirColor * 0.8 + uSunColor * pow(max(dot(-eye, uSun), 0.0), 12.0) * 0.35)
    * (1.0 - uNight * 0.7);
  gl_FragColor = vec4(tone(mix(color, air, clamp(haze(length(way)), 0.0, 1.0))), 1.0);
}`;

/** The cut faces at the edge of the region. */
export const RIM_VERTEX = /* glsl */ `
uniform sampler2D uHigh;
uniform float uTall, uTrue;
varying float vHigh;
void main() {
  vec3 p = position;
  // The lower row has a height of its own.
  vec2 at = p.xz / ${SIZE.toFixed(1)} + 0.5;
  p.y = p.y < 0.0 ? p.y * uTall
    : textureLod(uHigh, vec2(at.x, 1.0 - at.y), 0.0).r * uTrue * uTall;
  vHigh = p.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

export const RIM_FRAGMENT = /* glsl */ `
uniform float uAir;
varying float vHigh;
void main() {
  if (uAir > 0.5) discard;
  gl_FragColor = vec4(
    mix(vec3(0.07, 0.09, 0.10), vec3(0.30, 0.27, 0.22), smoothstep(-0.22, 0.02, vHigh)), 1.0);
}`;

export const PLAIN_VERTEX = /* glsl */ `
varying vec3 vAt;
void main() {
  vec4 at = modelMatrix * vec4(position, 1.0);
  vAt = at.xyz;
  gl_Position = projectionMatrix * viewMatrix * at;
}`;

export const CLOUD_FRAGMENT = /* glsl */ `
${UNIFORMS}
varying vec3 vAt;
${NOISE}
void main() {
  vec2 p = vAt.xz * 2.3 + uTime * 0.012;
  float thick = layers(p) * 1.25, a = smoothstep(1.02 - uCover, 1.24 - uCover, thick);
  if (a <= 0.0) discard;
  float light = clamp(0.5 + (thick - layers(p + uSun.xz * 0.09) * 1.25) * 2.4, 0.0, 1.0);
  vec3 color = uSunColor * (0.35 + 0.75 * light) * 0.8 + uSky * 0.55;
  float rim = mix(smoothstep(5.0, 4.2, max(abs(vAt.x), abs(vAt.z))), 1.0, uAir);
  color = mix(color, uAirColor, haze(distance(cameraPosition, vAt)));
  gl_FragColor = vec4(pow(min(color, 1.0), vec3(1.0 / 2.2)), a * 0.82 * rim * uFade);
}`;

/** Fog lies on the ocean and pours through the strait. */
export const FOG_FRAGMENT = /* glsl */ `
${UNIFORMS}
varying vec3 vAt;
${NOISE}
void main() {
  if (uFog <= 0.0) discard;
  float west = smoothstep(1.1, -1.7, vAt.x - vAt.z * 0.42 + 1.1 + layers(vAt.xz * 1.3) * 0.9);
  float gate = exp(-pow((vAt.z + 0.24) * 3.2, 2.0)) * smoothstep(1.2, -1.6, vAt.x);
  float a = clamp(west + gate * 0.9, 0.0, 1.0)
    * (0.25 + 1.1 * smoothstep(0.25, 0.75, layers(vAt.xz * 3.4 + uTime * 0.03)));
  float rim = smoothstep(5.0, 4.5, max(abs(vAt.x), abs(vAt.z)));
  vec3 color = uSunColor * 0.62 + uSky * 0.5;
  color = mix(color, vec3(dot(color, vec3(0.333)) * 1.15), 0.6);
  gl_FragColor = vec4(
    pow(min(color, 1.0), vec3(1.0 / 2.2)), clamp(a, 0.0, 1.0) * uFog * rim * 0.40);
}`;

export const DOME_FRAGMENT = /* glsl */ `
${UNIFORMS}
varying vec3 vAt;
${NOISE}
void main() {
  if (uAir <= 0.0) discard;
  vec3 d = normalize(vAt - cameraPosition);
  vec3 top = mix(vec3(0.07, 0.19, 0.46), uSky, 0.22);
  vec3 color = mix(uAirColor * 0.8, top, 1.0 - exp(-max(d.y, 0.0) * 6.5));
  float s = max(dot(d, uSun), 0.0);
  color += uSunColor * (smoothstep(0.99992, 0.99997, s) * 6.0
    + pow(s, 900.0) * 0.9 + pow(s, 60.0) * 0.30 + pow(s, 8.0) * 0.10);
  gl_FragColor = vec4(tone(color * (1.0 - uNight * 0.7)), smoothstep(0.0, 0.55, uAir));
}`;

export const SEA_FRAGMENT = /* glsl */ `
${UNIFORMS}
varying vec3 vAt;
${NOISE}
void main() {
  if (uAir <= 0.0) discard;
  float way = distance(cameraPosition, vAt);
  float flat_ = pow(1.0 - max(normalize(cameraPosition - vAt).y, 0.0), 4.0);
  vec3 color = pow(vec3(0.052, 0.129, 0.192), vec3(2.2)) * uSky * 2.6 + uSky * flat_ * 0.4;
  color = mix(color, uAirColor * 0.8 * (1.0 - uNight * 0.7),
    min(1.0, uAir * 1.7) * (1.0 - exp(-pow(way * 0.19, 1.35))));
  gl_FragColor = vec4(tone(color), smoothstep(0.0, 0.55, uAir));
}`;
