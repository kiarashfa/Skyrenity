import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_ON_APRON } from './shaders.ts';

/** What the shader draws on a face of a hangar. */
export const PLAIN = 0;
export const METAL = 1;
export const SLIDE = 2;
export const FOLD = 3;
export const BIG = 4;
export const ROOF = 5;
export const INSIDE = 6;
export const SIGN = 7;
export const LAMP = 8;
export const CONCRETE = 9;
export const PANE = 10;
export const TANK = 11;

export const HANGAR_VERTEX = /* glsl */ `
in vec4 aColor;
/** Along the wall and up, m; for doors their width, for rooms how far it is to the door; a number by chance. */
in vec4 aWall;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vNormal;
out vec4 vWall;
out vec2 vLand;
out vec2 vUv;
flat out vec4 vColor;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vPos = w.xyz;
  vNormal = mat3(modelMatrix) * normal;
  vWall = aWall;
  vColor = aColor;
  vUv = uv;
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const HANGAR_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec4 vWall;
in vec2 vLand;
in vec2 vUv;
flat in vec4 vColor;
out vec4 color;
uniform sampler2D uNoise;
uniform sampler2D uSigns;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_ON_APRON}
/** Share of the pixel that is closer to a line than some meters. */
float line(float d, float half_, float w) {
  return clamp((half_ - abs(d)) / w + 0.5, 0.0, 1.0) * min(1.0, 2.0 * half_ / w);
}
/** Light and shade of ribs that are so many meters apart; even when they are too fine to be seen. */
float ribs(float x, float apart, float w) {
  float f = abs(fract(x / apart) - 0.5) * 2.0;
  return mix(0.80 + 0.28 * smoothstep(0.15, 0.55, f), 0.965, smoothstep(0.18, 0.55, w / apart));
}
void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  int kind = int(vColor.a + 0.5);
  vec3 base = pow(vColor.rgb / 255.0, vec3(2.2));
  vec2 w = fwidth(vWall.xy) + 1.0e-4;
  float id = vWall.w;
  float up = vWall.y;
  float gloss = 0.03;
  float lit = uWindows.z;
  vec3 glow = vec3(0.0);
  // Streaks that the rain has left, and dust near the ground.
  float streak = texture(uNoise, vWall.xy * vec2(0.23, 0.031) + id * 7.0).x;
  float spots = texture(uNoise, vWall.xy * 0.071 + id * 3.0).y;
  if (kind == ${METAL}) {
    base *= ribs(vWall.x, 0.30, w.x);
    base *= 1.0 - 0.26 * smoothstep(0.45, 0.78, streak) - 0.10 * smoothstep(0.4, 0.8, spots);
    base = mix(base, vec3(0.20, 0.16, 0.12), 0.38 * smoothstep(1.3, 0.0, up) * (0.35 + spots));
  } else if (kind == ${SLIDE} || kind == ${FOLD} || kind == ${BIG}) {
    float x = vWall.x;
    float wide = vWall.z;
    float leaves = kind == ${SLIDE} ? 2.0 : kind == ${FOLD} ? 1.0 : max(2.0, floor(wide / 5.2 + 0.5));
    float one = wide / leaves;
    float f = fract(clamp(x / one, 0.0, leaves - 0.001)) * one;
    base *= kind == ${FOLD} ? ribs(up, 0.24, w.y) : ribs(x, kind == ${BIG} ? 0.5 : 0.24, w.x);
    // Every leaf has its own age.
    base *= 0.92 + 0.14 * fract(id * 57.0 + floor(x / one) * 0.37);
    base *= 1.0 - 0.30 * smoothstep(0.42, 0.75, streak);
    float edge = line(min(f, one - f), 0.045, w.x);
    base = mix(base, base * 0.35, edge);
    if (kind == ${SLIDE}) {
      // A frame, and a handle where the leaves meet.
      base = mix(base, base * 1.18, line(min(f, one - f) - 0.12, 0.05, w.x) * 0.7);
      float handle = line(x - wide * 0.5 - 0.35, 0.03, w.x) * line(up - 1.1, 0.16, w.y);
      base = mix(base, vec3(0.03), handle);
    } else if (kind == ${FOLD}) {
      // Hinges in the middle, trusses that shine through as seams.
      float mid = line(fract(up / 1.75 + 0.02) * 1.75 - 0.04, 0.035, w.y);
      base = mix(base, base * 0.4, mid);
      base *= 1.0 - 0.12 * line(fract(x / 2.4) * 2.4 - 1.2, 0.05, w.x);
    } else {
      float band = line(up - 3.1, 0.55, w.y) * (1.0 - line(min(f, one - f), 0.35, w.x));
      float post = line(fract(f / 1.05) * 1.05, 0.04, w.x);
      if (id > 0.3) {
        band *= 1.0 - post;
        base = mix(base, vec3(0.016, 0.022, 0.026), band);
        gloss = mix(gloss, 0.09, band);
        glow += vec3(1.0, 0.80, 0.52) * band * lit * 0.35 * step(0.6, fract(id * 13.0));
      }
      // A small door in one leaf.
      float leaf = floor(x / one);
      if (leaf == 1.0) {
        float a = line(f - one * 0.5, 0.52, w.x) * line(up - 1.0, 1.08, w.y);
        float b = line(f - one * 0.5, 0.45, w.x) * line(up - 1.0, 1.01, w.y);
        base = mix(base, base * 0.35, a - b);
      }
    }
    base = mix(base, vec3(0.16, 0.13, 0.10), 0.45 * smoothstep(0.7, 0.0, up) * (0.4 + spots));
    // Rubber at the floor, and light of the lamp above.
    base = mix(base, vec3(0.02), line(up, 0.06, w.y));
  } else if (kind == ${ROOF}) {
    base *= ribs(vWall.z > 0.5 ? vWall.x : vWall.x + vWall.y * 0.4, 0.42, max(w.x, w.y));
    base *= 1.0 - 0.24 * smoothstep(0.4, 0.8, texture(uNoise, vWall.xy * vec2(0.09, 0.017) + id).x);
    base = mix(base, vec3(0.21, 0.10, 0.05), 0.35 * smoothstep(0.62, 0.85, spots) * step(0.55, fract(id * 9.0)));
    if (vWall.z > 0.5 && fract(id * 23.0) > 0.4) {
      // Sheets that let the light in.
      float pane = line(fract(vWall.x / 7.5) * 7.5 - 3.75, 0.45, w.x) * line(vWall.y - 4.2, 1.7, w.y);
      base = mix(base, vec3(0.62, 0.66, 0.62), pane * 0.85);
    }
  } else if (kind == ${CONCRETE}) base *= 0.82 + 0.3 * spots;
  else if (kind == ${PANE}) {
    float post = line(fract(vWall.x / 1.2) * 1.2 - 0.6, 0.03, w.x);
    base = mix(vec3(0.42, 0.46, 0.44), vec3(0.2), post) * (0.8 + 0.3 * streak);
    glow = vec3(1.0, 0.82, 0.56) * lit * 0.5 * (1.0 - post) * step(0.55, id);
  } else if (kind == ${TANK}) {
    base *= 1.0 - 0.18 * smoothstep(0.5, 0.8, texture(uNoise, vWall.xy * vec2(0.4, 0.06)).x);
    base = mix(base, base * 0.6, line(fract(vWall.x / 1.85) * 1.85 - 0.9, 0.012, w.x));
    gloss = 0.07;
  } else if (kind == ${SIGN}) {
    float ink = texture(uSigns, vUv).r;
    // Of a number only the ink is drawn, a board has a color of its own.
    if (vWall.z > 0.5) {
      if (ink < 0.5) discard;
    } else base = mix(base, id > 0.5 ? vec3(0.02) : vec3(0.85), ink);
    glow = base * lit * 0.10;
  } else if (kind == ${LAMP}) glow = base * (0.03 + 1.8 * lit);
  base = inWeather(base, n.y);
  if (kind == ${INSIDE}) {
    // Daylight only comes through the door; at night lamps burn in some of them.
    float deep = vWall.z;
    bool ground = id > 1.5 && id < 2.95;
    bool above = id > 2.95;
    // Somebody still works in some of them.
    float own = id > 1.5 ? fract(id) / 0.9 : id / 0.99;
    lit *= own < 0.45 ? 1.0 : 0.0;
    if (ground) base *= 0.75 + 0.45 * spots - 0.35 * smoothstep(0.62, 0.8, texture(uNoise, vWall.xy * 0.13).x);
    else if (above) base *= 0.55 * (1.0 - 0.5 * line(fract(vWall.y / 2.6) * 2.6 - 1.3, 0.12, w.y));
    else base *= ribs(vWall.x, 1.2, w.x) * (1.0 - 0.4 * line(up - 1.2, 0.05, w.y));
    float day = 0.10 + 0.55 * exp(-deep * 0.13);
    vec2 land = landLight(vLand);
    float sun = land.x * cloudShadow(vPos) * sceneShadow(vPos, n);
    vec3 c = base * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + (uAmbientUp * 0.8 + uAmbientDown * 0.4 + uSunColor * max(uSunDir.y, 0.0) * 0.10) * day * land.y);
    vec3 lamps = vec3(1.0, 0.86, 0.64) * lit * 0.62;
    if (above) c += vec3(1.0, 0.92, 0.76) * (lit * 1.6 + 0.05) * line(fract(vWall.x / 4.0) * 4.0 - 2.0, 0.7, w.x) * line(fract(vWall.y / 5.2) * 5.2 - 2.6, 0.09, w.y);
    color = vec4(c + base * lamps, 1.0);
    return;
  }
  // Light in the rooms does not shine on the roofs above them.
  color = vec4(onApron(base, n, dir, gloss, kind == ${ROOF} ? 1000.0 : up, vLand) + glow, 1.0);
}`;
