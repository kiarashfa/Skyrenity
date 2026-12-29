import { GLSL_DEPTH } from './glsl.ts';

/** Where a lens is sharp, and how much it blurs the rest. Only for pictures that stand still. */
export interface Focus {
  /** Way to what is sharp, m, and how far before and behind it everything stays sharp. */
  meters: number;
  depth: number;
  /** Radius of the blur far away, as a share of the picture's height. */
  blur: number;
  /** Points that are read for each pixel. */
  taps: number;
}

/** The opening of a lens has seven blades: bright points out of focus take this shape. */
export const lensBlur = (grain: string): string => /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform sampler2D uPictureIn;
uniform sampler2D uDepth;
uniform float uSharpAt;
uniform float uSharpDepth;
uniform float uBlur;
uniform float uTaps;
uniform float uWide;
uniform float uTime;
uniform float uGrain;
${grain}
${GLSL_DEPTH}
float far(vec2 uv) {
  float d = textureLod(uDepth, uv, 0.0).r;
  return isSky(d) ? 1e5 : isCockpit(d) ? 0.7 : worldDepth(d);
}
/** Radius of the blur of something that far away. */
float spread(float z) { return uBlur * min(1.6, max(0.0, abs(z - uSharpAt) - uSharpDepth) / z); }
// Light adds up, colors on a screen do not. Bright points get back what the screen has cut off.
vec3 toLight(vec3 c) {
  c = pow(c, vec3(2.2));
  return c / (1.06 - c);
}
vec3 toPicture(vec3 l) { return pow(1.06 * l / (1.0 + l), vec3(1.0 / 2.2)); }
void main() {
  float z = far(vUv), own = spread(z), most = uBlur * 1.6;
  vec3 sum = toLight(textureLod(uPictureIn, vUv, 0.0).rgb);
  float count = 1.0;
  float soft = most * 0.05 + 1e-5;
  // Every pixel begins at another angle: a fixed order would show as rings.
  float begin = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (float k = 0.5; k < 400.0; k += 1.0) {
    if (k > uTaps) break;
    float a = k * 2.39996323 + begin;
    float side = mod(a, 0.8975979) - 0.4487990;
    float r = sqrt(k / uTaps) * most * 0.9009689 / cos(side);
    vec2 at = vUv + vec2(cos(a) / uWide, sin(a)) * r;
    float there = far(at), s = spread(there);
    // What lies behind something sharp must not run over it.
    if (there > z) s = min(s, own * 2.0);
    float hit = smoothstep(r - soft, r + soft, s);
    sum += mix(sum / count, toLight(textureLod(uPictureIn, at, 0.0).rgb), hit);
    count += 1.0;
  }
  vec3 o = toPicture(sum / count);
  if (uGrain > 0.0) o = grained(o, gl_FragCoord.xy * uGrainSize, uGrain);
  color = vec4(o, 1.0);
}`;
