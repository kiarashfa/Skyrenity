import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';

/**
 * Kinds of cars: half length, half width, height of the body and of the roof, m; then where the cabin
 * begins and ends below and above, as shares of the half length.
 */
export const CARS = [
  { size: [2.35, 0.92, 0.92, 1.45], cabin: [-0.66, 0.34, -0.42, 0.08] },
  { size: [2.45, 0.98, 1.05, 1.75], cabin: [-0.97, 0.36, -0.88, 0.12] },
  { size: [2.85, 1.0, 1.08, 1.82], cabin: [-0.12, 0.46, -0.06, 0.22] },
  { size: [2.75, 1.02, 1.05, 2.2], cabin: [-0.98, 0.78, -0.96, 0.52] },
  { size: [4.4, 1.22, 1.35, 3.3], cabin: [-0.99, 0.5, -0.99, 0.5] },
  { size: [6.0, 1.28, 1.2, 3.1], cabin: [-0.995, 0.985, -0.99, 0.96] },
  { size: [8.8, 1.28, 1.5, 4.0], cabin: [-0.998, 0.66, -0.998, 0.66] },
] as const;

const list = (f: (c: (typeof CARS)[number]) => readonly number[]) =>
  CARS.map(
    (c) =>
      `vec4(${f(c)
        .map((v) => v.toFixed(3))
        .join(', ')})`,
  ).join(', ');

export const CAR_VERTEX = /* glsl */ `
/** Place in the local frame, heading as angle. */
in vec4 aCar;
/** Movement (m/s), and the time at which it stood at its place. */
in vec4 aMove;
/** Kind, and a number by chance for its color. */
in vec2 aLook;
uniform vec3 uEye;
uniform float uNow;
uniform float uFar;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vPaint;
flat out vec3 vLit;
flat out float vPart;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
const vec4 SIZE[${CARS.length}] = vec4[${CARS.length}](${list((c) => c.size)});
const vec4 CABIN[${CARS.length}] = vec4[${CARS.length}](${list((c) => c.cabin)});
/** Most cars are white, black, gray or silver. */
vec3 paint(float v) {
  if (v < 0.27) return vec3(0.62, 0.62, 0.61);
  if (v < 0.45) return vec3(0.022, 0.023, 0.026);
  if (v < 0.62) return vec3(0.13, 0.135, 0.14);
  if (v < 0.76) return vec3(0.36, 0.37, 0.38);
  if (v < 0.84) return vec3(0.03, 0.08, 0.24);
  if (v < 0.91) return vec3(0.34, 0.02, 0.02);
  if (v < 0.94) return vec3(0.28, 0.24, 0.17);
  if (v < 0.97) return vec3(0.03, 0.10, 0.07);
  return vec3(0.48, 0.24, 0.03);
}
void main() {
  // position: which corner along (1 body, 2 cabin below, 3 cabin above, 4 shadow), height step, side.
  int kind = int(aLook.x + 0.5);
  vec4 size = SIZE[kind];
  vec4 cabin = CABIN[kind];
  float part = abs(position.x);
  float s = sign(position.x);
  vec3 p = vec3(s * size.x, position.y < 0.5 ? 0.28 : size.z, position.z * size.y);
  if (part > 3.5) p = vec3(s * size.x * 1.04, 0.05, position.z * size.y * 1.12);
  else if (part > 2.5) p = vec3((s > 0.0 ? cabin.w : cabin.z) * size.x, size.w, position.z * size.y * (kind < 4 ? 0.80 : 1.0));
  else if (part > 1.5) p = vec3((s > 0.0 ? cabin.y : cabin.x) * size.x, size.z, position.z * size.y * 0.985);
  vec3 at = aCar.xyz - uEye + aMove.xyz * (uNow - aMove.w);
  float way = length(at);
  float c = cos(aCar.w);
  float n = sin(aCar.w);
  float steep = aMove.w < 0.0 ? 0.0 : aMove.y / max(length(aMove.xz), 1.0);
  p.y += p.x * steep;
  vPos = at + vec3(c * p.x - n * p.z, p.y, n * p.x + c * p.z);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  if (way > uFar) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  bool work = kind > 3;
  vPaint = work ? (kind == 5 ? vec3(0.42, 0.30, 0.08) : vec3(0.56)) * (0.7 + 0.5 * fract(aLook.y * 7.0)) : paint(aLook.y);
  // 0 paint, 1 glass, 2 tires and floor, 3 its shadow.
  vPart = part > 3.5 ? 3.0 : position.y > 1.5 && position.y < 2.5 ? (kind == 4 || kind == 6 ? 0.0 : 1.0) : position.y > 4.5 ? 2.0 : 0.0;
  vec2 land = landLight(uLandEye + at.xz * uLandMeter);
  vLit = vec3(land.x * cloudShadow(at) * sceneShadow(at + vec3(0.0, 1.6, 0.0), vec3(0.0)), land.y, way);
}`;

export const CAR_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vPaint;
flat in vec3 vLit;
flat in float vPart;
out vec4 color;
${GLSL_SKY}
uniform vec3 uSunDir;
${GLSL_LIGHT}
void main() {
  if (vPart > 2.5) {
    // Darkness below the car; asphalt without the sun.
    color = vec4(vec3(0.05) * uAmbientUp * vLit.y * 0.6, 1.0);
    return;
  }
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(n, vPos) > 0.0) n = -n;
  vec3 base = vPart > 1.5 ? vec3(0.02) : vPart > 0.5 ? vec3(0.018, 0.021, 0.024) : vPaint;
  vec3 c = base * (uSunColor * max(dot(n, uSunDir), 0.0) * vLit.x + ambient(n) * vLit.y);
  vec3 dir = normalize(vPos);
  vec3 ray = reflect(dir, n);
  vec3 sky = skyColor(normalize(vec3(ray.x, abs(ray.y) + 0.03, ray.z))) * smoothstep(-0.12, 0.1, ray.y);
  c += sky * vLit.y * (vPart > 1.5 ? 0.0 : 0.06 + 0.6 * pow(1.0 - max(dot(-dir, n), 0.0), 5.0));
  c += uSunColor * vLit.x * 1.6 * pow(max(dot(ray, uSunDir), 0.0), 120.0) * (vPart > 1.5 ? 0.0 : 1.0);
  color = vec4(c, 1.0);
}`;

export const BOAT_VERTEX = /* glsl */ `
in vec4 aColor;
/** Place, and heading in radians. */
in vec4 aSpot;
/** Size against the model, a number by chance, how far it leans over, speed (m/s). */
in vec4 aBoat;
uniform vec3 uOrigin;
uniform float uTime;
uniform float uFar;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vColor;
flat out vec3 vLit;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
const vec3 PAINT[8] = vec3[8](vec3(0.62), vec3(0.62), vec3(0.58, 0.56, 0.50), vec3(0.62), vec3(0.02, 0.04, 0.13), vec3(0.30, 0.02, 0.02),
  vec3(0.02, 0.10, 0.09), vec3(0.05, 0.055, 0.06));
const vec3 CLOTH[4] = vec3[4](vec3(0.02, 0.05, 0.17), vec3(0.02, 0.05, 0.17), vec3(0.03, 0.12, 0.08), vec3(0.28, 0.25, 0.20));
void main() {
  float size = aBoat.x;
  // Small boats dance on the waves, ships hardly move.
  float light = 1.0 / (1.0 + size * size * 0.04);
  float t = uTime * (0.9 + 0.4 * fract(aBoat.y * 7.0)) + aBoat.y * 60.0;
  float roll = aBoat.z + sin(t * 1.3) * 0.035 * light;
  float pitch = sin(t) * 0.018 * light;
  vec3 p = position * size;
  p = vec3(p.x, p.y + p.x * pitch, p.z);
  p = vec3(p.x, p.y * cos(roll) - p.z * sin(roll), p.y * sin(roll) + p.z * cos(roll));
  p.y += sin(t * 0.8 + 1.0) * 0.07 * light;
  float s = sin(aSpot.w);
  float c = cos(aSpot.w);
  vec3 at = aSpot.xyz + uOrigin;
  vPos = at + vec3(s * p.x + c * p.z, p.y, -c * p.x + s * p.z);
  int part = int(aColor.a + 0.5);
  vColor = part == 1 ? PAINT[int(aBoat.y * 7.99)] : part == 2 ? CLOTH[int(fract(aBoat.y * 5.0) * 3.99)] : pow(aColor.rgb / 255.0, vec3(2.2)) * 0.85;
#ifndef CAST
  // The map of shadows cannot be asked while it is being drawn.
  vec2 land = landLight(uLandEye + at.xz * uLandMeter);
  vLit = vec3(land.x * cloudShadow(at) * sceneShadow(at + vec3(0.0, 2.0, 0.0), vec3(0.0)), land.y, 0.0);
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  if (length(at) > uFar) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

export const BOAT_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vColor;
flat in vec3 vLit;
out vec4 color;
${GLSL_SKY}
uniform vec3 uSunDir;
${GLSL_LIGHT}
void main() {
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(n, vPos) > 0.0) n = -n;
  float sun = dot(n, uSunDir);
  vec3 c = vColor * (uSunColor * max(sun, 0.0) * vLit.x + ambient(n) * vLit.y);
  // Light comes back from the water, and through white sails.
  c += vColor * uSunColor * vLit.x * max(uSunDir.y, 0.0) * 0.07 * (1.0 - n.y);
  vec3 ray = reflect(normalize(vPos), n);
  c += skyColor(normalize(vec3(ray.x, abs(ray.y) + 0.03, ray.z))) * 0.035 * vLit.y;
  color = vec4(c, 1.0);
}`;

/** Foam behind a ship, flat on the water. */
export const WAKE_VERTEX = /* glsl */ `
in vec4 aSpot;
/** Half length and half width of the hull, m; speed, m/s; a number by chance. */
in vec4 aWake;
uniform vec3 uOrigin;
uniform vec2 uNoiseOrigin;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec2 vAt;
out vec2 vGround;
flat out vec4 vWake;
flat out float vLight;
${GLSL_CLOUD_SHADOW}
${GLSL_LAND}
void main() {
  // position: 0 at the bow to 1 at the far end, side.
  float reach = aWake.x * 2.0 + aWake.z * 26.0;
  float back = position.x * reach;
  float wide = aWake.y * 1.6 + back * 0.27 + 1.5;
  float s = sin(aSpot.w);
  float c = cos(aSpot.w);
  vec2 p = vec2(aWake.x - back, position.y * wide);
  vec3 at = aSpot.xyz + uOrigin;
  vec3 q = at + vec3(s * p.x + c * p.y, 0.12, -c * p.x + s * p.y);
  vAt = vec2(back, p.y);
  vGround = q.xz + uNoiseOrigin;
  vWake = vec4(aWake.xyz, reach);
  vLight = landLight(uLandEye + at.xz * uLandMeter).x * cloudShadow(at);
  gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
  if (aWake.z < 0.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

export const WAKE_FRAGMENT = /* glsl */ `
in vec2 vAt;
in vec2 vGround;
flat in vec4 vWake;
flat in float vLight;
out vec4 color;
uniform sampler2D uNoise;
uniform vec3 uSunDir;
uniform float uTime;
${GLSL_LIGHT}
void main() {
  float hull = vWake.x * 2.0;
  float beam = vWake.y;
  float side = abs(vAt.y);
  float back = vAt.x;
  float froth = texture(uNoise, vGround * 0.19 + uTime * 0.004).x * 0.5 + texture(uNoise, vGround * 0.057).y * 0.3 + texture(uNoise, vGround * 0.021).z * 0.2;
  float gone = 1.0 - back / vWake.w;
  // Churned water behind the stern.
  float astern = max(0.0, back - hull);
  float churn = smoothstep(-2.0, 3.0, back - hull) * smoothstep(beam * 0.95 + astern * 0.012, beam * 0.3, side);
  churn *= exp(-astern / (vWake.z * 9.0));
  // Bow waves run off at an angle to both sides.
  float line = beam * smoothstep(0.0, hull * 0.3, back) + max(0.0, back - hull * 0.12) * 0.235;
  float thick = 0.25 + beam * 0.07 + back * 0.011;
  float arm = exp(-pow((side - line) / thick, 2.0)) * exp(-back / (vWake.z * 11.0 + hull * 0.6));
  float strong = clamp(vWake.z / 9.0, 0.25, 1.0);
  float fresh = exp(-astern / (vWake.z * 3.0 + 4.0));
  float foam = churn * mix(0.55, 0.9, fresh) * smoothstep(0.62 - 0.34 * churn * mix(0.55, 1.0, fresh), 0.72, froth);
  foam += arm * strong * 0.62 * smoothstep(0.60 - 0.2 * arm, 0.72, froth);
  float a = clamp(foam, 0.0, 0.92) * smoothstep(0.0, 0.25, gone);
  if (a < 0.01) discard;
  vec3 c = vec3(0.66, 0.69, 0.70) * (uSunColor * max(uSunDir.y, 0.0) * vLight + uAmbientUp);
  color = vec4(c, a);
}`;
