/** How a point of light looks from afar: never smaller than some pixels, but dimmer. */
export const GLSL_SPARK = /* glsl */ `
/** Pixels for one radian, light of a lamp for the eye, share of the lamps drawn, mist. */
uniform vec4 uSpark;
/** Half the size of the drawn square and of the bright middle, pixels. */
flat out vec2 vCore;
/** Size in pixels and brightness of a lamp as wide as "size" and as strong as "light" at a way, m. */
vec2 spark(float way, float size, float light) {
  float real = size * uSpark.x / way;
  // Near the lamp the glow of the air and of the eye is wider than the lamp itself.
  float halo = min(30.0, 900.0 * sqrt(light) / (way + 40.0)) * (1.0 + 30.0 * min(uSpark.w, 0.03));
  float px = max(3.0, real + halo);
  // Pixels of the hard middle; around it is only a faint glow.
  vCore = vec2(px * 0.5, max(1.0, real * 0.55));
  // The eye takes in much more light than a screen can show: far lamps fade slower than they do in nature.
  float left = pow(1.0 + way / 420.0, -1.25) * (0.2 + 0.8 * smoothstep(20.0, 400.0, way)) * exp(-way / 26000.0);
  return vec2(px, light * uSpark.y * (0.20 + 8.5 * left));
}
`;

export const SPARK_FRAGMENT = /* glsl */ `
in vec3 vColor;
flat in vec2 vCore;
out vec4 color;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot(p, p);
  if (r > 1.0) discard;
  // A hard bright middle in a soft halo.
  float f = 1.0 - r;
  float d = sqrt(r) * vCore.x / vCore.y;
  float wide = min(1.0, 3.0 / vCore.x);
  color = vec4(vColor * (exp(-d * d) + 0.09 * wide * f * f * f + 0.10 * exp(-d * 0.9) * f), 0.0);
}`;
