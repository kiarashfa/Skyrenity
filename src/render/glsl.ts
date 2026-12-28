/** Shader code shared by several passes. */

/** Depth is split in two parts: the cockpit nearest to the eye, the world behind it. */
export const DEPTH_SPLIT = 0.9;

export const GLSL_DEPTH = /* glsl */ `
uniform vec3 uDepthK;
uniform vec4 uDepthRange;
/** Distance along the view axis from a depth value of the world part. */
float worldDepth(float d) {
  float t = (d - uDepthRange.x) / (uDepthRange.y - uDepthRange.x);
  return uDepthK.x / (t * uDepthK.y + uDepthK.z);
}
bool isCockpit(float d) { return uDepthRange.w > 0.5 ? d > uDepthRange.y : d < uDepthRange.x; }
bool isSky(float d) { return uDepthRange.w > 0.5 ? d <= 0.0 : d >= 1.0; }
`;

export const GLSL_SKY = /* glsl */ `
uniform sampler2D uSky;
/** Light of a closed sky, and how much of it takes the place of the open one. */
uniform vec4 uGray;
/** The table stores more rows near the horizon, where the color changes fastest. */
vec2 skyUv(vec3 dir) {
  float a = atan(dir.x, -dir.z) * 0.15915494 + 0.5;
  float e = asin(clamp(dir.y, -1.0, 1.0)) * 0.63661977;
  return vec2(a, 0.5 + 0.5 * sign(e) * sqrt(abs(e)));
}
vec3 skyColor(vec3 dir) { return mix(textureLod(uSky, skyUv(dir), 0.0).rgb, uGray.rgb, uGray.a); }
`;

export const GLSL_HAZE = /* glsl */ `
uniform vec4 uHaze;
uniform vec3 uHazeTint;
/** Color of the low air after sunset, and how far it takes the place of the glowing horizon. */
uniform vec4 uLowAir;
/** Share of light that still arrives, per color. Mist lies low, plain air reaches up much farther. */
vec3 hazeThrough(vec3 dir, float dist) {
  vec2 dh = dir.y * dist / vec2(uHaze.y, 8000.0);
  dh = mix(dh, vec2(1e-3), lessThan(abs(dh), vec2(1e-3)));
  vec2 met = (1.0 - exp(-dh)) / dh * uHaze.zw * dist;
  return exp(-uHaze.x * met.x - uHazeTint * met.y);
}
/**
 * Color of the air itself: the sky just above the horizon in the same direction. After sunset that glows high up and far
 * away, while the air over the land lies in the shadow of the earth and only has the light of the whole sky.
 */
vec3 hazeColor(vec3 dir) {
  vec2 flat2 = normalize(dir.xz + 1e-5);
  vec3 there = skyColor(normalize(vec3(flat2.x, max(dir.y, 0.012), flat2.y)));
  return mix(there, min(there, uLowAir.rgb), uLowAir.a);
}
`;

export const GLSL_CLOUD_SHADOW = /* glsl */ `
uniform highp sampler3D uCloudA;
uniform highp sampler3D uCloudB;
uniform float uCloudMix;
uniform vec4 uCloudBox;
uniform vec3 uCloudShift;
uniform vec3 uSunDir;
/** Sunlight left after the clouds above a point given in camera space. */
float cloudShadow(vec3 p) {
  vec3 w = p + uCloudShift;
  float up = max(0.0, uCloudBox.y - w.y);
  vec2 at = w.xz + uSunDir.xz / max(uSunDir.y, 0.08) * up;
  // Above the foot of the clouds only what lies higher counts.
  vec3 uvw = vec3(at * uCloudBox.x, max(0.5 / 64.0, (w.y - uCloudBox.y) * uCloudBox.w));
  float lit = mix(textureLod(uCloudA, uvw, 0.0).g, textureLod(uCloudB, uvw, 0.0).g, uCloudMix);
  // What was scattered many times comes from everywhere, not from the sun.
  return max(0.0, (lit - 0.2) * 1.25);
}
`;

export const GLSL_LIGHT = /* glsl */ `
uniform vec3 uSunColor;
uniform vec3 uAmbientUp;
uniform vec3 uAmbientDown;
uniform vec4 uWeather;
vec3 ambient(vec3 n) { return mix(uAmbientDown, uAmbientUp, 0.5 + 0.5 * n.y); }
/** Color of something that rain has made dark or snow has covered; up is how level it lies. */
vec3 inWeather(vec3 c, float up) {
  c *= 1.0 - 0.28 * uWeather.x * smoothstep(-0.2, 0.6, up);
  return mix(c, vec3(0.78, 0.82, 0.88), uWeather.y * smoothstep(0.35, 0.8, up));
}
`;

/** One triangle that covers the screen. */
export const FULLSCREEN_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.5, 1.0);
}
`;
