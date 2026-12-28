import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_SPARK } from '../lamps/spark.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';

/**
 * How much of the sun a block hides from a place; `soft` is the way through its edge, m, at which it hides
 * all. All in the axes of the vehicle. Places inside of the block count as free.
 */
export const GLSL_BLOCKS = /* glsl */ `
float blockShade(vec3 p, vec3 sun, vec3 low, vec3 high, float soft) {
  vec3 turn = 1.0 / (sun + vec3(equal(sun, vec3(0.0))) * 1e-5);
  vec3 a = (low - p) * turn;
  vec3 b = (high - p) * turn;
  vec3 near = min(a, b);
  vec3 far = max(a, b);
  float into = max(near.x, max(near.y, near.z));
  float out_ = min(far.x, min(far.y, far.z));
  return into > 0.0 ? smoothstep(0.0, soft, out_ - into) : 0.0;
}
`;

/** Number of kinds of cars, and which of them is the taxi and the first that is no private car. */
const KINDS = 13;
const TAXI = 8;
const VAN = 9;
const BUS = 11;

/** Sizes of all kinds: half length, half width, height of the body and of the roof; and the cabin. */
const GLSL_SIZES = /* glsl */ `
uniform vec4 uSize[${KINDS}];
/** Where the cabin begins and ends below and above, as shares of the half length. */
uniform vec4 uCabin[${KINDS}];
`;

/** Most cars are white, black, gray or silver; vans are nearly all white. */
const GLSL_PAINT = /* glsl */ `
vec3 carPaint(float v, int kind) {
  if (kind == ${TAXI}) return vec3(0.64, 0.30, 0.02);
  if (kind == ${VAN} && v < 0.7) return vec3(0.62);
  if (v < 0.24) return vec3(0.64, 0.64, 0.63);
  if (v < 0.43) return vec3(0.016, 0.017, 0.019);
  if (v < 0.60) return vec3(0.10, 0.105, 0.112);
  if (v < 0.74) return vec3(0.35, 0.36, 0.375);
  if (v < 0.80) return vec3(0.022, 0.065, 0.23);
  if (v < 0.84) return vec3(0.055, 0.17, 0.30);
  if (v < 0.905) return vec3(0.33, 0.016, 0.018);
  if (v < 0.935) return vec3(0.30, 0.26, 0.19);
  if (v < 0.955) return vec3(0.018, 0.055, 0.036);
  if (v < 0.97) return vec3(0.12, 0.15, 0.10);
  if (v < 0.985) return vec3(0.48, 0.15, 0.02);
  return vec3(0.10, 0.012, 0.018);
}
`;

export const CAR_VERTEX = /* glsl */ `
/** Place in the local frame, heading as angle. */
in vec4 aCar;
/** Movement (m/s), and the time at which it stood at its place. */
in vec4 aMove;
/** Kind, and a number by chance for its color. */
in vec2 aLook;
uniform vec3 uEye;
uniform float uNow;
uniform float uNear;
uniform float uFar;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vPaint;
flat out vec3 vLit;
flat out vec3 vLamps;
flat out float vPart;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
${GLSL_SIZES}${GLSL_PAINT}
void main() {
  // position: which corner along (1 body, 2 cabin below, 3 cabin above), height step, side.
  int kind = int(aLook.x + 0.5);
  vec4 size = uSize[kind];
  vec4 cabin = uCabin[kind];
  float part = abs(position.x);
  float s = sign(position.x);
  vec3 p = vec3(s * size.x, position.y < 0.5 ? 0.28 : size.z, position.z * size.y);
  if (part > 2.5) p = vec3((s > 0.0 ? cabin.w : cabin.z) * size.x, size.w, position.z * size.y * (kind < ${VAN} ? 0.80 : 1.0));
  else if (part > 1.5) p = vec3((s > 0.0 ? cabin.y : cabin.x) * size.x, size.z, position.z * size.y * 0.985);
  vec3 at = aCar.xyz - uEye + aMove.xyz * (uNow - aMove.w);
  float way = length(at);
  float c = cos(aCar.w);
  float n = sin(aCar.w);
  float steep = aMove.w < 0.0 ? 0.0 : aMove.y / max(length(aMove.xz), 1.0);
  p.y += p.x * steep;
  vPos = at + vec3(c * p.x - n * p.z, p.y, n * p.x + c * p.z);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  // From close by the real shape stands here.
  if (way > uFar || way < uNear) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  vPaint = kind > ${VAN} && kind < 12 ? vec3(0.58) : carPaint(aLook.y, kind);
  // The upper part of vans and trucks is no glass, and the trailer is white.
  bool solid = kind >= ${VAN} && kind != ${BUS};
  if (kind == 12 && position.y > 1.5 && part > 1.5) vPaint = vec3(0.58);
  // 0 paint, 1 glass, 2 tires and floor.
  vPart = position.y > 1.5 && position.y < 2.5 ? (solid ? 0.0 : 1.0) : position.y > 4.5 ? 2.0 : 0.0;
  vec2 land = landLight(uLandEye + at.xz * uLandMeter);
  vLit = vec3(land.x * cloudShadow(at) * sceneShadow(at + vec3(0.0, 1.6, 0.0), vec3(0.0)), land.y, way);
  vLamps = lampLight(at, 0.0) + beamLight(at, normalize(-at)) * 0.7;
}`;

export const CAR_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vPaint;
flat in vec3 vLit;
flat in vec3 vLamps;
flat in float vPart;
out vec4 color;
${GLSL_SKY}
uniform vec3 uSunDir;
${GLSL_LIGHT}
void main() {
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(n, vPos) > 0.0) n = -n;
  vec3 base = vPart > 1.5 ? vec3(0.02) : vPart > 0.5 ? vec3(0.018, 0.021, 0.024) : vPaint;
  vec3 c = base * (uSunColor * max(dot(n, uSunDir), 0.0) * vLit.x + ambient(n) * vLit.y + vLamps * (0.6 + 0.4 * n.y));
  vec3 dir = normalize(vPos);
  vec3 ray = reflect(dir, n);
  vec3 sky = skyColor(normalize(vec3(ray.x, abs(ray.y) + 0.03, ray.z))) * smoothstep(-0.12, 0.1, ray.y);
  c += sky * vLit.y * (vPart > 1.5 ? 0.0 : 0.06 + 0.6 * pow(1.0 - max(dot(-dir, n), 0.0), 5.0));
  c += uSunColor * vLit.x * 1.6 * pow(max(dot(ray, uSunDir), 0.0), 120.0) * (vPart > 1.5 ? 0.0 : 1.0);
  color = vec4(c, 1.0);
}`;

/** The modeled cars, see scripts/pipeline/cars.py. */
export const CAR_BODY_VERTEX = /* glsl */ `
/** Color or measures; the last number is the kind of surface. */
in vec4 aColor;
/** Direction of the surface, and how open the sky is above it; 127 is one. */
in vec4 aShape;
in vec4 aCar;
in vec4 aMove;
in vec2 aLook;
uniform vec3 uEye;
uniform float uNow;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec4 vTurned;
out vec3 vRaw;
out vec3 vModel;
flat out vec3 vPaint;
flat out int vPart;
flat out vec4 vLit;
flat out vec3 vLamps;
flat out float vOn;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
${GLSL_PAINT}
void main() {
  vec3 at = aCar.xyz - uEye + aMove.xyz * (uNow - aMove.w);
  float c = cos(aCar.w);
  float n = sin(aCar.w);
  float steep = aMove.y / max(length(aMove.xz), 1.0);
  vec3 p = position;
  p.y += p.x * steep;
  vPos = at + vec3(c * p.x - n * p.z, p.y, n * p.x + c * p.z);
  vec3 o = aShape.xyz / 127.0;
  vTurned = vec4(c * o.x - n * o.z, o.y, n * o.x + c * o.z, aShape.w / 127.0);
  vRaw = aColor.rgb;
  vModel = position;
  vPart = int(aColor.a + 0.5);
  vPaint = carPaint(aLook.y, int(aLook.x + 0.5));
  vec2 land = landLight(uLandEye + at.xz * uLandMeter);
  // The last one: how far its wheels have turned, and whether too fast to see the spokes.
  float speed = length(aMove.xz);
  vLit = vec4(land.x * cloudShadow(at) * sceneShadow(at + vec3(0.0, 1.6, 0.0), vec3(0.0)), land.y,
    mod(speed * uNow / 0.34, 6.2831853), smoothstep(4.0, 11.0, speed));
  vLamps = lampLight(at, 0.0) + beamLight(at, normalize(-at)) * 0.7;
  vOn = speed > 0.5 ? 1.0 : 0.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

export const CAR_BODY_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec4 vTurned;
in vec3 vRaw;
in vec3 vModel;
flat in vec3 vPaint;
flat in int vPart;
flat in vec4 vLit;
flat in vec3 vLamps;
flat in float vOn;
uniform vec3 uWindows;
out vec4 color;
${GLSL_SKY}
uniform vec3 uSunDir;
${GLSL_LIGHT}
void main() {
  vec3 face = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(face, vPos) > 0.0) face = -face;
  vec3 n = normalize(vTurned.xyz);
  if (dot(n, face) < 0.0) n = -n;
  vec3 dir = normalize(vPos);
  float open = vTurned.w;
  float facing = max(dot(-dir, n), 0.0);
  float glance = pow(1.0 - facing, 5.0);
  vec3 base = pow(vRaw / 255.0, vec3(2.2)) * 0.85;
  // How much is mirrored from the front, how sharp the sun is in it, and how bright.
  float mirror = 0.0;
  float sharp = 60.0;
  float shine = 0.0;
  if (vPart == 1 || vPart == 6) {
    // Paint below clear lacquer; metal flakes brighten what faces the eye.
    if (vPart == 1) base = vPaint;
    base *= 0.86 + 0.24 * facing;
    mirror = 0.045;
    sharp = 420.0;
    shine = 5.0;
  } else if (vPart == 2) {
    base = vec3(0.010, 0.012, 0.014);
    mirror = 0.075;
    sharp = 700.0;
    shine = 9.0;
  } else if (vPart == 3) {
    // Clear lens over a bright reflector with a dark rim.
    base = mix(vec3(0.16), vec3(0.62), step(0.35, fract(vModel.z * 5.5 + 0.2)));
    mirror = 0.10;
    sharp = 300.0;
    shine = 6.0;
  } else if (vPart == 4) {
    base = vec3(0.30, 0.008, 0.008) * (0.8 + 0.4 * step(0.5, fract(vModel.y * 14.0)));
    mirror = 0.06;
    sharp = 300.0;
    shine = 4.0;
  } else if (vPart == 5) {
    vec2 q = (vRaw.rg / 127.5 - 1.0) * 0.6;
    float r = length(q);
    float rim = vRaw.b / 255.0;
    float px = fwidth(r);
    float turn = atan(q.y, q.x) + vLit.z;
    float spoke = smoothstep(0.30, 0.42, abs(fract(turn * 5.0 / 6.2831853) - 0.5) + 0.10 * r / rim);
    spoke = mix(spoke, 0.45, vLit.w);
    float metal = max(spoke, max(smoothstep(rim * 0.86 - px, rim * 0.86 + px, r), 1.0 - smoothstep(rim * 0.24 - px, rim * 0.24 + px, r)));
    metal *= 1.0 - smoothstep(rim - px, rim + px, r);
    base = mix(vec3(0.012), vec3(0.36, 0.365, 0.375), metal);
    mirror = 0.10 * metal;
    shine = metal;
  } else if (vPart == 7) {
    float px = fwidth(vModel.y);
    float bars = smoothstep(0.25, 0.45, abs(fract(vModel.y * 19.0) - 0.5)) * (1.0 - smoothstep(0.015, 0.05, px));
    base = mix(vec3(0.010), vec3(0.055), bars);
    mirror = 0.02;
  }
  float sun = max(dot(n, uSunDir), 0.0);
  float lit = vLit.x * smoothstep(0.0, 0.35, open);
  vec3 c = base * (uSunColor * sun * lit + ambient(n) * vLit.y * mix(0.08, 1.0, open) + vLamps * (0.6 + 0.4 * n.y) * mix(0.15, 1.0, open));
  vec3 ray = reflect(dir, n);
  // Above the horizon the sky is mirrored, below it the road.
  vec3 sky = skyColor(normalize(vec3(ray.x, abs(ray.y) + 0.03, ray.z)));
  vec3 road = 0.11 * (uSunColor * max(uSunDir.y, 0.0) * vLit.x + uAmbientUp);
  float coat = mirror > 0.0 ? mirror + 0.62 * glance : 0.03 * glance;
  c += mix(road, sky, smoothstep(-0.10, 0.10, ray.y)) * coat * vLit.y * mix(0.25, 1.0, open);
  c += uSunColor * lit * shine * pow(max(dot(ray, uSunDir), 0.0), sharp);
  if (vPart == 3) c += vec3(1.0, 0.92, 0.80) * uWindows.z * vOn * 3.0;
  if (vPart == 4) c += vec3(1.0, 0.03, 0.015) * uWindows.z * vOn * 0.9;
  color = vec4(c, 1.0);
}`;

/** Shadow of a car on the road: a flat piece that covers it, on which the fragment looks for the sun. */
export const CAR_SHADE_VERTEX = /* glsl */ `
in vec4 aCar;
in vec4 aMove;
in vec2 aLook;
uniform vec3 uEye;
uniform float uNow;
uniform float uFar;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vAt;
flat out vec3 vSun;
flat out vec4 vSize;
flat out vec2 vCabin;
flat out float vLight;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
${GLSL_SIZES}void main() {
  int kind = int(aLook.x + 0.5);
  vec4 size = uSize[kind];
  vec4 cabin = uCabin[kind];
  vec3 at = aCar.xyz - uEye + aMove.xyz * (uNow - aMove.w);
  float c = cos(aCar.w);
  float n = sin(aCar.w);
  vec3 sun = vec3(c * uSunDir.x + n * uSunDir.z, uSunDir.y, -n * uSunDir.x + c * uSunDir.z);
  vec2 far = -sun.xz / max(sun.y, 0.12) * size.w;
  vec2 q = mix(-size.xy * 1.15 + min(far, 0.0), size.xy * 1.15 + max(far, 0.0), position.xy);
  float steep = aMove.y / max(length(aMove.xz), 1.0);
  vAt = vec3(q.x, 0.0, q.y);
  vSun = sun;
  vSize = size;
  vCabin = vec2(cabin.x + cabin.z, cabin.y + cabin.w) * 0.5 * size.x;
  vec2 land = landLight(uLandEye + at.xz * uLandMeter);
  vLight = land.x * cloudShadow(at) * sceneShadow(at + vec3(0.0, 1.6, 0.0), vec3(0.0)) * smoothstep(0.02, 0.1, sun.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(at + vec3(c * q.x - n * q.y, 0.05 + q.x * steep, n * q.x + c * q.y), 1.0);
  if (length(at) > uFar) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

export const CAR_SHADE_FRAGMENT = /* glsl */ `
in vec3 vAt;
flat in vec3 vSun;
flat in vec4 vSize;
flat in vec2 vCabin;
flat in float vLight;
out vec4 color;
uniform vec3 uSunDir;
${GLSL_LIGHT}
${GLSL_BLOCKS}
void main() {
  vec3 high = vec3(vSize.x, vSize.z, vSize.y);
  float hidden = blockShade(vAt, vSun, vec3(-high.x, 0.2, -high.z), high, 0.35);
  hidden = max(hidden, blockShade(vAt, vSun, vec3(vCabin.x, vSize.z, -high.z * 0.9), vec3(vCabin.y, vSize.w, high.z * 0.9), 0.35));
  vec3 sun = uSunColor * max(uSunDir.y, 0.0) * vLight;
  vec3 left = (uAmbientUp + sun * (1.0 - hidden)) / (uAmbientUp + sun);
  // Below the car hardly any sky is seen either.
  vec2 in_ = smoothstep(vec2(1.14), vec2(0.8), abs(vAt.xz) / vSize.xy);
  left *= 1.0 - 0.72 * in_.x * in_.y;
  color = vec4(left, 1.0);
}`;

/** Lamps of moving cars: two in front, two behind. */
export const CAR_LAMP_VERTEX = /* glsl */ `
in vec4 aCar;
in vec4 aMove;
in vec2 aLook;
uniform vec3 uEye;
uniform float uNow;
uniform float uLit;
out vec3 vColor;
${GLSL_SPARK}
${GLSL_SIZES}void main() {
  // position: 1 in front or -1 behind, side.
  vec4 size = uSize[int(aLook.x + 0.5)];
  vec3 at = aCar.xyz - uEye + aMove.xyz * (uNow - aMove.w);
  vec2 d = vec2(cos(aCar.w), sin(aCar.w));
  float along = position.x * size.x * 1.02;
  float side = position.z * size.y * 0.72;
  float steep = aMove.y / max(length(aMove.xz), 1.0);
  vec3 p = at + vec3(d.x * along - d.y * side, 0.72 + along * steep, d.y * along + d.x * side);
  float way = length(p);
  float ahead = dot(d, -p.xz) / way * position.x;
  // They shine along the road, but some of their light goes everywhere.
  float light = position.x > 0.0 ? 0.55 * smoothstep(0.0, 0.7, ahead) + 0.35 * pow(max(ahead, 0.0), 24.0) : 0.24 * smoothstep(0.0, 0.5, ahead);
  vec3 tint = position.x > 0.0 ? mix(vec3(1.0, 0.80, 0.55), vec3(0.92, 0.96, 1.0), aLook.y) : vec3(1.0, 0.035, 0.015);
  vec2 s = spark(way, 0.16, max(light, 0.001));
  vColor = tint * s.y * uLit * (1.0 - smoothstep(1450.0, 1690.0, way));
  gl_Position = light > 0.005 && uLit > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0, 0.0, -2.0, 1.0);
  gl_PointSize = s.x;
}`;

/** Light of the headlamps on the road before a car. */
export const CAR_BEAM_VERTEX = /* glsl */ `
in vec4 aCar;
in vec4 aMove;
in vec2 aLook;
uniform vec3 uEye;
uniform float uNow;
uniform float uLampPower;
out vec2 vAt;
flat out vec3 vLight;
${GLSL_SIZES}void main() {
  vec4 size = uSize[int(aLook.x + 0.5)];
  vec3 at = aCar.xyz - uEye + aMove.xyz * (uNow - aMove.w);
  float c = cos(aCar.w);
  float n = sin(aCar.w);
  float along = size.x + position.x * 26.0;
  float side = (position.y * 2.0 - 1.0) * (1.6 + position.x * 5.0);
  float steep = aMove.y / max(length(aMove.xz), 1.0);
  float way = length(at);
  vAt = vec2(position.x, position.y * 2.0 - 1.0);
  vLight = mix(vec3(1.0, 0.80, 0.55), vec3(0.92, 0.96, 1.0), aLook.y) * uLampPower * 0.13 * (1.0 - smoothstep(500.0, 900.0, way));
  gl_Position = projectionMatrix * viewMatrix * vec4(at + vec3(c * along - n * side, 0.10 + along * steep, n * along + c * side), 1.0);
  if (way > 900.0 || uLampPower <= 0.0) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

export const CAR_BEAM_FRAGMENT = /* glsl */ `
in vec2 vAt;
flat in vec3 vLight;
out vec4 color;
void main() {
  float near = smoothstep(0.0, 0.14, vAt.x);
  float gone = 1.0 - vAt.x;
  float across = 1.0 - vAt.y * vAt.y;
  color = vec4(vLight * near * gone * gone * across * across * across * 1.9, 0.0);
}`;
