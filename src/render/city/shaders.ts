import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_PHOTO } from '../terrain/ground.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';

export const CITY_VERTEX = /* glsl */ `
in vec4 aPlace;
in vec2 aWall;
in vec4 aLook;
/** Way at which a building of no height would vanish, how much farther each meter of height is seen,
    the farthest of all; closer than the last one something finer stands there. In meters. */
uniform vec4 uReach;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec2 vWall;
out vec2 vSpot;
out vec2 vLand;
flat out vec4 vLook;
flat out float vTall;
void main() {
  vec3 p = vec3(aPlace.x * 0.25, aPlace.z * 0.1, aPlace.y * 0.25);
  // The square is flat, the earth is not.
  p.y -= dot(p.xz, p.xz) / 1.2742e7;
  vec3 q = (modelMatrix * vec4(p, 1.0)).xyz;
  vTall = aPlace.w * 0.1;
  float up = aWall.y * 0.1;
  // Before a building vanishes it sinks into the ground, where the aerial picture shows its roof.
  float reach = min(uReach.z, uReach.x + vTall * uReach.y);
  float way = length(q.xz);
  float sunk = smoothstep(0.78 * reach, reach, way);
  if (uReach.w > 0.0) sunk = max(sunk, 1.0 - smoothstep(0.72 * uReach.w, 0.9 * uReach.w, way));
  q.y -= sunk * (up + 1.0);
  vPos = q;
  vWall = aWall * 0.1;
  vSpot = p.xz;
  vLook = aLook;
  vLand = uLandEye + q.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
}`;

export const CITY_FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
in vec3 vPos;
in vec2 vWall;
in vec2 vSpot;
in vec2 vLand;
flat in vec4 vLook;
flat in float vTall;
out vec4 color;
uniform sampler2D uNoise;
uniform sampler2DArray uFacades;
/** One over the width and height of the upper floors' picture, height of the ground floor. */
uniform vec3 uFacadeSize[8];
/** Paint of houses. */
uniform vec3 uPaint[8];
/** Share of homes with a bright color. */
uniform float uPainted;
uniform vec3 uBright[8];
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_PHOTO}
${GLSL_LAND}

float chance(vec3 v) { return fract(sin(dot(v, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }

void main() {
  vec3 px = dFdx(vPos);
  vec3 py = dFdy(vPos);
  vec3 n = normalize(cross(px, py));
  if (dot(n, vPos) > 0.0) n = -n;
  float dist = length(vPos);
  vec3 dir = vPos / dist;
  int kind = int(vLook.a + 0.5);
  int style = kind & 7;
  float luck = chance(vLook.rgb + float(kind));
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos) * sceneShadow(vPos, n);
  vec3 c;
  float glass = 0.0;
  float open = land.y;
  vec4 stain = texture(uNoise, vSpot * 0.043);
  if (n.y > 0.35) {
    // Roof: the color from above, with grain where one is close.
    vec3 seen = fromPhoto(pow(vLook.rgb / 255.0, vec3(2.2)));
    c = seen;
    float close = 1.0 - smoothstep(150.0, 900.0, dist);
    vec4 fine = texture(uNoise, vSpot * 0.31);
    c *= 1.0 + ((fine.x - 0.5) * 0.5 + (stain.y - 0.5) * 0.7) * close;
    // Courses of shingles on slopes.
    if (n.y < 0.985) c *= 1.0 - 0.14 * close * smoothstep(0.75, 0.95, fract(vPos.y * 3.0 + fine.y * 0.2));
  } else {
    vec3 size = uFacadeSize[style];
    vec2 wx = dFdx(vWall);
    vec2 wy = dFdy(vWall);
    vec2 scale = vec2(size.x, size.y);
    vec2 uv = vec2(vWall.x * size.x + luck * 7.0, (vWall.y - size.z) * size.y);
    float layer = float(style);
    if (vWall.y < size.z && vTall > size.z * 0.8) {
      uv.y = vWall.y / size.z;
      scale.y = 1.0 / size.z;
      layer += 8.0;
    }
    vec2 f = textureGrad(uFacades, vec3(uv, layer), wx * scale, wy * scale).rg;
    float light = f.r * 2.0;
    glass = f.g;
    vec3 paint = uPaint[int(luck * 7.99)];
    if (style < 3 && fract(luck * 17.0) < uPainted * (style == 1 ? 1.0 : style == 0 ? 0.6 : 0.15)) paint = uBright[int(fract(luck * 43.0) * 7.99)];
    paint *= 0.86 + 0.28 * fract(luck * 61.0);
    if (style == 3) paint = mix(vec3(0.42, 0.40, 0.37), vec3(0.27, 0.23, 0.19), step(0.6, luck));
    else if (style == 5) paint = mix(vec3(0.46, 0.46, 0.44), vec3(0.30, 0.33, 0.35), step(0.55, luck));
    else if (style == 7) paint = vec3(0.30, 0.32, 0.34);
    else if (style == 6) paint = mix(paint, vec3(0.44, 0.38, 0.30), 0.6);
    c = paint * light;
    // Rain leaves its marks below the roof, streets theirs at the foot.
    c *= 1.0 - (0.22 * smoothstep(0.5, 0.75, stain.z) + 0.16 * exp(-vWall.y * 0.7));
    // Down between the houses less of the sky is open.
    open *= mix(0.5, 1.0, smoothstep(0.0, 9.0, vWall.y));
  }
  vec3 lit = uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * open;
  // Light that comes back from the street and the houses across.
  lit += (uSunColor * max(uSunDir.y, 0.0) * sun * 0.10) * (1.0 - n.y) * open;
  c *= lit;
  if (glass > 0.0) {
    vec3 ray = reflect(dir, n);
    // Seen from above, a wall of glass mirrors streets and houses; only flat views show the sky.
    float down = smoothstep(0.02, -0.14, ray.y);
    vec3 street = vec3(0.13, 0.125, 0.115) * (uSunColor * max(uSunDir.y, 0.0) * sun * 0.7 + uAmbientUp * 0.5);
    street *= 0.55 + 0.9 * stain.w;
    ray.y = max(ray.y, 0.0) + 0.02;
    float edge = pow(1.0 - max(dot(-dir, n), 0.0), 5.0);
    float mirror = (style == 7 || style == 3 ? 0.30 : 0.10) + 0.75 * edge;
    // Glass is tinted: gray, green or bronze.
    vec3 tone = luck < 0.4 ? vec3(0.030, 0.036, 0.042) : luck < 0.7 ? vec3(0.026, 0.040, 0.038) : vec3(0.048, 0.038, 0.028);
    vec3 pane = tone * lit + mix(skyColor(normalize(ray)), street, down) * mirror * open;
    // The sun flashes in windows that face it.
    float flash = pow(max(dot(reflect(dir, n), uSunDir), 0.0), 900.0);
    pane += uSunColor * sun * flash * 6.0;
    c = mix(c, pane, glass);
  }
  color = vec4(c, 1.0);
}`;
