import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_LIVERY } from './liveries.ts';

/** Where a corner of an aircraft is. Standing ones belong to an airport, moving ones are placed one by one. */
export const GLSL_STAND = /* glsl */ `
#ifdef MOVING
/** Place from the camera and heading, rad. */
in vec4 aSpot;
/** Nose up and right wing down, rad; how far the wheels are out, 2 with turning propellers; a number by chance. */
in vec4 aState;
#else
/** Place from the origin of the airport and heading. */
in vec4 aSpot;
#endif
/** The model looks along x; heading 0 is north, which is the negative z axis. */
mat3 stand() {
#ifdef MOVING
  float a = aSpot.w;
#else
  float a = radians(aSpot.w);
#endif
  vec3 ahead = vec3(sin(a), 0.0, -cos(a));
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 right = vec3(cos(a), 0.0, sin(a));
#ifdef MOVING
  vec2 p = vec2(cos(aState.x), sin(aState.x));
  vec2 b = vec2(cos(aState.y), sin(aState.y));
  vec3 nose = ahead * p.x + up * p.y;
  up = up * p.x - ahead * p.y;
  return mat3(nose, up * b.x + right * b.y, right * b.x - up * b.y);
#else
  return mat3(ahead, up, right);
#endif
}`;

export const PARKED_VERTEX = /* glsl */ `
in vec4 aColor;
${GLSL_STAND}
/** Number of the paint scheme. */
in float aPaint;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
/** Beyond this way aircraft of this kind are not drawn, m. */
uniform float uFar;
out vec3 vPos;
out vec3 vNormal;
out vec4 vColor;
out vec2 vAt;
out vec2 vLand;
flat out int vPaint;
void main() {
  mat3 own = stand();
  vPos = (modelMatrix * vec4(aSpot.xyz + own * position, 1.0)).xyz;
  vNormal = mat3(modelMatrix) * (own * normal);
  vColor = vec4(pow(aColor.rgb / 255.0, vec3(2.2)) * 0.9, aColor.a);
  vAt = position.xy;
  vPaint = int(aPaint + 0.5);
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  if (length(vPos) > uFar) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
#ifdef MOVING
  // Turning blades are drawn as a disk.
  if (int(aColor.a + 0.5) == 8 && aState.z > 1.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
#endif
}`;

/** Light of sun, sky, lamps and pavement on painted metal. */
export const GLSL_ON_APRON = /* glsl */ `
vec3 onApron(vec3 base, vec3 n, vec3 dir, float gloss, float up, vec2 at) {
  vec2 land = landLight(at);
  float sun = land.x * cloudShadow(vPos) * sceneShadow(vPos, n);
  // Lamps of airports stand high; sides that look away from the light are darker.
  vec3 lamps = lampLight(vPos + vec3(n.x, 0.0, n.z) * 6.0, up > 900.0 ? 20.0 : min(up * 0.35, 7.0));
  // Roofs lie above most of the lamps.
  lamps *= 1.0 - 0.7 * smoothstep(7.0, 10.0, up) * smoothstep(0.5, 0.8, n.y);
  vec3 c = base * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * land.y + lamps * (0.55 + 0.25 * n.y) + beamLight(vPos, n));
  // Light from the pavement below.
  vec3 floor_ = vec3(0.22) * (uSunColor * max(uSunDir.y, 0.0) * sun + uAmbientUp * 0.5 + lamps);
  c += base * floor_ * 0.35 * max(-n.y, 0.0);
  vec3 ray = reflect(dir, n);
  vec3 seen = mix(floor_, skyColor(normalize(vec3(ray.x, max(ray.y, 0.0) + 0.02, ray.z))), smoothstep(-0.08, 0.06, ray.y));
  c += seen * (gloss + (0.9 - gloss) * pow(1.0 - max(dot(-dir, n), 0.0), 5.0));
  return c + uSunColor * sun * 0.7 * pow(max(dot(ray, uSunDir), 0.0), 180.0);
}`;

export const PARKED_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec4 vColor;
in vec2 vAt;
in vec2 vLand;
flat in int vPaint;
out vec4 color;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_ON_APRON}
${GLSL_LIVERY}
void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  int part = int(vColor.a + 0.5);
  bool bare = part == 0 || part == 8;
  vec3 base = bare ? vColor.rgb : livery(vPaint, part, vAt);
  float gloss = bare && dot(vColor.rgb, vec3(1.0)) < 0.1 ? 0.09 : 0.045;
  color = vec4(onApron(base, n, dir, gloss, vAt.y, vLand), 1.0);
}`;

/** Lamps beside a runway that show the way down: white from above, red from below. */
export const LAMP_VERTEX = /* glsl */ `
in vec2 aAim;
uniform float uPixels;
out vec3 vColor;
void main() {
  vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 to = -p;
  float way = length(to);
  float a = radians(aAim.x);
  // They shine toward aircraft that come in.
  float ahead = dot(normalize(vec3(to.x, 0.0, to.z)), vec3(-sin(a), 0.0, cos(a)));
  float up = degrees(atan(to.y, length(to.xz)));
  float bright = smoothstep(0.93, 0.98, ahead) * smoothstep(-1.0, 0.3, up) * (1.0 - smoothstep(12.0, 16.0, up));
  vec3 white = vec3(1.0, 0.93, 0.80);
  vec3 red = vec3(1.0, 0.045, 0.02);
  float size = max(0.55 * uPixels / way, 2.8);
  vColor = mix(red, white, smoothstep(aAim.y - 0.04, aAim.y + 0.04, up)) * 16.0 * bright * exp(-way / 9000.0);
  gl_Position = bright > 0.01 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0, 0.0, -2.0, 1.0);
  gl_PointSize = size;
}`;

export const LAMP_FRAGMENT = /* glsl */ `
in vec3 vColor;
out vec4 color;
void main() {
  if (length(gl_PointCoord - 0.5) > 0.5) discard;
  color = vec4(vColor, 1.0);
}`;
