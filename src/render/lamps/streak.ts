/**
 * The image of a lamp in something wet: a stripe that lies on it and runs from the lamp toward the eye. For corners from
 * (-1, 0) to (1, 1).
 */
export const GLSL_STREAK = /* glsl */ `
uniform vec4 uSpark;
out vec2 vAt;
out vec3 vPlace;
flat out vec4 vWays;
/** lamp from the camera; eye is the height of the eye above the mirror, m; steep: the largest slope that sends light over. */
void layStreak(vec3 lamp, vec2 corner, float eye, float steep) {
  float far = max(length(lamp.xz), 1.0);
  vec2 d = lamp.xz / far;
  // The sea lies this far below the eye there, for the earth is round.
  float high = max(lamp.y + eye + far * far / 1.2742e7, 0.3);
  // From the place where a still mirror would show it on toward the eye, as far as waves lean over.
  float from = far * 0.985;
  float mid = far * eye / (eye + high);
  float to = min(mid, max(eye / steep, 4.0));
  float at = mix(from, to, corner.y);
  float wide = max(at * (2.4 / uSpark.x + 0.030 * eye / max(at, 1.0)), min(0.6, 0.004 * far));
  vec2 q = d * at + vec2(-d.y, d.x) * corner.x * wide;
  vPlace = vec3(q.x, -eye - at * at / 1.2742e7, q.y);
  vAt = vec2(corner.x, at);
  vWays = vec4(eye, high, far, wide * uSpark.x / at);
}
`;

/** With WET it lies on pavement in the rain, else on water with waves. */
export const STREAK_FRAGMENT = /* glsl */ `
in vec2 vAt;
in vec3 vPlace;
flat in vec4 vWays;
flat in vec3 vLight;
out vec4 color;
uniform sampler2D uNoise;
uniform vec2 uSea;
uniform float uTime;
void main() {
  float e1 = vWays.x / vAt.y;
  float e2 = vWays.y / max(vWays.z - vAt.y, 0.5);
  // How far the surface must lean to send the lamp to the eye.
  float lean = (atan(e1) - atan(e2)) * 0.5;
  float flat_ = 0.02 + 0.98 * pow(1.0 - min(sin(atan(e1)), 1.0), 5.0);
  vec2 w = vPlace.xz + uSea;
#ifdef WET
  float some = 0.75 * exp(-lean * lean / 0.0006) + 0.25 * exp(-lean * lean / 0.006);
  // Puddles mirror more than the rough stone between them.
  float broken = 0.45 + 1.1 * smoothstep(0.40, 0.66, texture(uNoise, w * 0.011).x * 0.55 + texture(uNoise, w * 0.049).y * 0.45);
  // It ends softly toward the eye.
  float left = exp(-vWays.z / 1400.0) * 1.3 * smoothstep(vWays.x / 0.20, vWays.x / 0.12, vAt.y);
#else
  float some = exp(-lean * lean / 0.0022);
  // Crests break the stripe into pieces that come and go.
  float near = 1.0 - smoothstep(400.0, 1800.0, vAt.y);
  float a = texture(uNoise, w * 0.043 + uTime * vec2(0.021, 0.013)).x;
  float b = texture(uNoise, w.yx * 0.117 - uTime * vec2(0.031, 0.027)).y;
  float broken = mix(1.0, smoothstep(0.40, 0.75, a * 0.5 + b * 0.5) * 2.2, near);
  float left = exp(-vWays.z / 3000.0) * 1.5 * (1.0 - smoothstep(9000.0, 13000.0, vWays.z));
#endif
  float across = exp(-vAt.x * vAt.x * 3.5) * (1.0 - vAt.x * vAt.x);
  float narrow = min(1.0, 5.0 / vWays.w);
  color = vec4(vLight * some * flat_ * broken * across * narrow * 0.12 * left, 0.0);
}`;
