import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_BLOCKS } from '../life/shaders.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_ON_APRON } from './shaders.ts';

/** The models look along z, their left side is x; heading 0 is north, which is the negative z axis. */
const GLSL_PLACE = /* glsl */ `
/** Place in the space of the airport and compass direction, rad. */
in vec4 aSpot;
in vec4 aState;
mat3 stand() {
  return mat3(vec3(-cos(aSpot.w), 0.0, -sin(aSpot.w)), vec3(0.0, 1.0, 0.0), vec3(sin(aSpot.w), 0.0, -cos(aSpot.w)));
}`;

export const GEAR_VERTEX = /* glsl */ `
in float aPart;
in float aSquare;
in vec4 aColor;
${GLSL_PLACE}
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vNormal;
out vec4 vColor;
out vec3 vPicture;
out vec2 vLand;
out float vUp;
flat out ivec2 vPaint;
void main() {
  // aState: how high the load is, how far the wheels have rolled, how they are turned, paint and movement.
  int part = int(aPart + 0.5);
  vec3 p = position / 1024.0;
  vec3 n = normalize(normal);
  float lift = aState.x;
  if (part == 1) {
    // A wheel: the place in the picture is its middle.
    vec2 middle = (uv - 0.5) * 32.0;
    float a = aState.y / max(middle.x, 0.1);
    vec2 r = vec2(cos(a), sin(a));
    vec2 q = p.yz - middle;
    p.yz = middle + vec2(q.x * r.x - q.y * r.y, q.x * r.y + q.y * r.x);
    n.yz = vec2(n.y * r.x - n.z * r.y, n.y * r.y + n.z * r.x);
  } else if (part == 2) p.y += lift;
  else if (part == 3) {
    float base = uv.x * 8.0;
    p.y = base + (p.y - base) * (0.24 + lift) / 0.24;
  } else if (part == 4) p.y += lift * clamp((p.z + 2.9) / 4.7, 0.0, 1.0);
  else if (part == 5) p.y += lift * clamp((p.z + 2.6) / 6.6, -0.1, 1.0);
  else if (part == 6) p *= lift;
  vUp = p.y;
  mat3 own = stand();
  vPos = (modelMatrix * vec4(aSpot.xyz + own * p, 1.0)).xyz;
  vNormal = mat3(modelMatrix) * (own * n);
  vColor = vec4(pow(aColor.rgb / 255.0, vec3(2.2)), aColor.a);
  vPicture = vec3(uv, aSquare);
  int state = int(aState.w + 0.5);
  vPaint = ivec2(state & 7, state >> 3);
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
#ifdef CAST
  // What drives has a shadow of its own.
  if (vPaint.y > 0) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
#endif
}`;

export const GEAR_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec4 vColor;
in vec3 vPicture;
in vec2 vLand;
in float vUp;
flat in ivec2 vPaint;
out vec4 color;
uniform mediump sampler2DArray uPictures;
uniform float uTime;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_ON_APRON}
void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  vec3 base = vColor.rgb;
  float gloss = 0.035;
  if (vPicture.z < 126.5) {
    vec4 t = texture(uPictures, vPicture);
    base = pow(t.rgb, vec3(2.2));
    gloss = 0.015 + 0.09 * t.a * t.a;
  }
  // The same machines belong to several companies.
  float most = max(base.r, max(base.g, base.b));
  float vivid = smoothstep(0.35, 0.7, 1.0 - min(base.r, min(base.g, base.b)) / max(most, 1e-3)) * smoothstep(0.02, 0.08, most);
  if (vPaint.x == 1 || vPaint.x == 4) base = mix(base, base.bgr, vivid);
  else if (vPaint.x == 2) base = mix(base, vec3(dot(base, vec3(0.4, 0.4, 0.2))) * vec3(1.0, 1.02, 1.05), vivid);
  else if (vPaint.x == 6) base = mix(base, vec3(base.r * 0.75, base.r * 0.55 + base.b * 0.5, base.g * 0.4), vivid);
  int look = int(vColor.a + 0.5);
  vec3 glow = vec3(0.0);
  float lit = uWindows.z;
  if (look == 1) gloss = 0.10;
  else if (look == 2) glow = base * (0.04 + 2.6 * lit * (vPaint.y > 0 ? 1.0 : 0.25));
  else if (look == 3) glow = base * (0.05 + 0.9 * lit);
  else if (look == 4) glow = base * (vPaint.y > 0 ? 3.2 * smoothstep(0.7, 0.95, sin(uTime * 7.0 + float(vPaint.x))) : 0.0);
  else if (look == 5) gloss = 0.20;
  else if (look == 6) gloss = 0.012;
  base = inWeather(base, n.y);
  color = vec4(onApron(base, n, dir, gloss, vUp, vLand) + glow, 1.0);
}`;

export const PERSON_VERTEX = /* glsl */ `
in float aSquare;
in vec4 aColor;
in vec4 aBones;
in vec4 aWeights;
${GLSL_PLACE}
uniform highp sampler2D uMoves;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vNormal;
out vec4 vColor;
out vec3 vPicture;
out vec2 vLand;
out float vUp;
flat out float vLuck;
mat4x3 bone(int k, int frame) {
  vec4 a = texelFetch(uMoves, ivec2(3 * k, frame), 0);
  vec4 b = texelFetch(uMoves, ivec2(3 * k + 1, frame), 0);
  vec4 c = texelFetch(uMoves, ivec2(3 * k + 2, frame), 0);
  return mat4x3(a.x, b.x, c.x, a.y, b.y, c.y, a.z, b.z, c.z, a.w, b.w, c.w);
}
mat4x3 pose(int frame) {
  return bone(int(aBones.x), frame) * aWeights.x + bone(int(aBones.y), frame) * aWeights.y
    + bone(int(aBones.z), frame) * aWeights.z + bone(int(aBones.w), frame) * aWeights.w;
}
void main() {
  // aState: two pictures of the movement and the share of the second one; a number by chance.
  mat4x3 m = pose(int(aState.x + 0.5)) * (1.0 - aState.z) + pose(int(aState.y + 0.5)) * aState.z;
  vec3 p = m * vec4(position / 1024.0, 1.0) * (0.95 + 0.09 * fract(aState.w * 7.3));
  vec3 n = normalize(mat3(m) * normal);
  vUp = p.y;
  mat3 own = stand();
  vPos = (modelMatrix * vec4(aSpot.xyz + own * p, 1.0)).xyz;
  vNormal = mat3(modelMatrix) * (own * n);
  vColor = vec4(pow(aColor.rgb / 255.0, vec3(2.2)), aColor.a);
  vPicture = vec3(uv, aSquare);
  vLuck = aState.w;
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

export const PERSON_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec4 vColor;
in vec3 vPicture;
in vec2 vLand;
in float vUp;
flat in float vLuck;
out vec4 color;
uniform mediump sampler2DArray uPictures;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_ON_APRON}
void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  vec3 base = vColor.rgb;
  float skin = vColor.a;
  if (vPicture.z < 126.5) {
    vec4 t = texture(uPictures, vPicture);
    base = pow(t.rgb, vec3(2.2));
    skin = t.a;
  }
  // Everybody has a skin of their own; some vests are orange, some trousers gray or tan.
  float tone = fract(vLuck * 13.7);
  base *= mix(vec3(1.0), mix(vec3(0.30, 0.27, 0.26), vec3(1.55, 1.62, 1.62), tone), smoothstep(0.35, 0.75, skin));
  float vest = smoothstep(0.25, 0.5, base.g - base.b) * (1.0 - skin);
  if (fract(vLuck * 5.1) < 0.4) base = mix(base, vec3(0.90, 0.17, 0.02) * dot(base, vec3(0.5, 0.6, 0.0)), vest);
  float dark = smoothstep(0.0, 0.02, base.b - base.r) * (1.0 - smoothstep(0.05, 0.12, base.b)) * (1.0 - skin);
  float legs = fract(vLuck * 23.9);
  if (legs < 0.3) base = mix(base, vec3(0.10, 0.095, 0.085) * (base.b * 22.0 + 0.3), dark);
  else if (legs < 0.5) base = mix(base, vec3(0.24, 0.19, 0.12) * (base.b * 18.0 + 0.3), dark);
  base = inWeather(base, n.y * 0.4);
  color = vec4(onApron(base, n, dir, 0.012, vUp, vLand), 1.0);
}`;

/** The shadow of something that moves, drawn on the ground around it. */
export const GEAR_SHADE_VERTEX = /* glsl */ `
${GLSL_PLACE}
/** Behind, ahead, half width and height. */
in vec4 aSize;
uniform vec3 uSunDir;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vAt;
out vec3 vPos;
out vec2 vLand;
flat out vec3 vSun;
flat out vec4 vSize;
void main() {
  mat3 own = stand();
  vSun = transpose(mat3(modelMatrix) * own) * uSunDir;
  vSize = aSize;
  // The square covers the thing and its shadow.
  vec2 far = -vSun.xz / max(vSun.y, 0.12) * aSize.w;
  vec2 low = vec2(-aSize.z, aSize.x) - 0.5 + min(far, 0.0);
  vec2 high = vec2(aSize.z, aSize.y) + 0.5 + max(far, 0.0);
  vec2 q = mix(low, high, position.xy);
  vAt = vec3(q.x, 0.0, q.y);
  vPos = (modelMatrix * vec4(aSpot.xyz + own * (vAt + vec3(0.0, 0.05, 0.0)), 1.0)).xyz;
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

export const GEAR_SHADE_FRAGMENT = /* glsl */ `
in vec3 vAt;
in vec3 vPos;
in vec2 vLand;
flat in vec3 vSun;
flat in vec4 vSize;
out vec4 color;
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_BLOCKS}
void main() {
  bool person = vSize.y < 0.5;
  float hidden = blockShade(vAt, vSun, vec3(-vSize.z, person ? 0.0 : 0.25, vSize.x), vec3(vSize.z, vSize.w, vSize.y), person ? 0.22 : 0.8);
  vec3 sun = uSunColor * max(uSunDir.y, 0.0) * landLight(vLand).x * cloudShadow(vPos) * sceneShadow(vPos, vec3(0.0, 1.0, 0.0)) * smoothstep(0.02, 0.1, uSunDir.y);
  // Lamps around light the ground from all sides: below them the moon throws no shadow.
  vec3 sky = uAmbientUp + lampLight(vPos, 0.0) + vec3(1.0e-4);
  vec3 left = (sky + sun * (1.0 - hidden)) / (sky + sun);
  // Below it hardly any sky is seen either.
  vec2 off = max(vec2(abs(vAt.x) - vSize.z, max(vAt.z - vSize.y, vSize.x - vAt.z)), 0.0);
  float under = smoothstep(person ? 0.3 : 0.45, 0.0, length(off));
  left *= 1.0 - (person ? 0.3 : 0.45) * under * (1.0 - 0.6 * hidden);
  color = vec4(left, 1.0);
}`;

/** Light of the headlamps on the ground before a vehicle, at night. */
export const GEAR_BEAM_VERTEX = /* glsl */ `
${GLSL_PLACE}
out vec2 vAt;
void main() {
  vAt = vec2(position.x * 2.0 - 1.0, position.y);
  vec3 p = vec3(vAt.x * (1.6 + 4.2 * position.y), 0.06, 1.2 + aState.x + position.y * 17.0);
  gl_Position = projectionMatrix * viewMatrix * vec4((modelMatrix * vec4(aSpot.xyz + stand() * p, 1.0)).xyz, 1.0);
}`;

export const GEAR_BEAM_FRAGMENT = /* glsl */ `
in vec2 vAt;
out vec4 color;
uniform float uLampPower;
void main() {
  // Two lobes that run into each other.
  float side = min(abs(vAt.x - 0.28), abs(vAt.x + 0.28));
  float f = smoothstep(0.72, 0.0, side) * smoothstep(0.0, 0.12, vAt.y) * (1.0 - vAt.y) * (1.0 - vAt.y);
  color = vec4(vec3(1.0, 0.92, 0.78) * uLampPower * 0.30 * f, 0.0);
}`;
