import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_LIVERY } from './liveries.ts';

export const PARKED_VERTEX = /* glsl */ `
in vec4 aColor;
/** Place from the origin of the airport and heading. */
in vec4 aSpot;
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
/** A number by chance for this aircraft. */
flat out float vLuck;
void main() {
  float a = radians(aSpot.w);
  // The model looks along x; heading 0 is north, which is the negative z axis.
  vec3 ahead = vec3(sin(a), 0.0, -cos(a));
  vec3 right = vec3(cos(a), 0.0, sin(a));
  vec3 p = aSpot.xyz + ahead * position.x + vec3(0.0, position.y, 0.0) + right * position.z;
  vPos = (modelMatrix * vec4(p, 1.0)).xyz;
  vec3 n = ahead * normal.x + vec3(0.0, normal.y, 0.0) + right * normal.z;
  vNormal = mat3(modelMatrix) * n;
  vColor = vec4(pow(aColor.rgb / 255.0, vec3(2.2)) * 0.9, aColor.a);
  vAt = position.xy;
  vPaint = int(aPaint + 0.5);
  vLuck = fract(sin(dot(aSpot.xz, vec2(12.9898, 78.233))) * 43758.5453);
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  if (length(vPos) > uFar) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

export const PARKED_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec4 vColor;
in vec2 vAt;
in vec2 vLand;
flat in int vPaint;
flat in float vLuck;
out vec4 color;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_LIVERY}
void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  int part = int(vColor.a + 0.5);
  vec3 base = part == 0 ? vColor.rgb : livery(vPaint, part, vAt);
  float gloss = part == 0 && dot(vColor.rgb, vec3(1.0)) < 0.1 ? 0.09 : 0.045;
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos) * sceneShadow(vPos, n);
  vec3 lamps = lampLight(vPos + vec3(n.x, 0.0, n.z) * 3.0, min(vAt.y, 9.0));
  vec3 c = base * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * land.y + lamps * (0.55 + 0.25 * n.y) + beamLight(vPos, n));
  // Light from the pavement below.
  vec3 floor_ = vec3(0.22) * (uSunColor * max(uSunDir.y, 0.0) * sun + uAmbientUp * 0.5 + lamps);
  c += base * floor_ * 0.35 * max(-n.y, 0.0);
  vec3 ray = reflect(dir, n);
  vec3 seen = mix(floor_, skyColor(normalize(vec3(ray.x, max(ray.y, 0.0) + 0.02, ray.z))), smoothstep(-0.08, 0.06, ray.y));
  c += seen * (gloss + (0.9 - gloss) * pow(1.0 - max(dot(-dir, n), 0.0), 5.0));
  c += uSunColor * sun * 0.7 * pow(max(dot(ray, uSunDir), 0.0), 180.0);
  if (uWindows.z > 0.0 && uShape.z > 20.0) {
    bool pane = part == 0 && dot(vColor.rgb, vec3(1.0)) < 0.1 && abs(n.y) < 0.75;
    float up = (vAt.y - uShape.x) / uShape.y;
    if (pane && up > -0.35 && up < 0.95) {
      // Being boarded or cleaned: the cabin is lit. Some blinds are down; in front the cockpit has dim lamps.
      bool front = vAt.x > uShape.z * 0.5 - uShape.y * 1.6;
      float blind = step(0.16, fract(sin(floor(vAt.x * 1.9) * 12.9898 + vLuck * 78.0) * 43758.5453));
      float lit = step(vLuck, front ? 0.45 : 0.72);
      c += (front ? vec3(1.0, 0.62, 0.34) * 0.18 : mix(vec3(1.0, 0.80, 0.56), vec3(0.90, 0.95, 1.0), fract(vLuck * 7.0)) * 0.75 * blind) * lit * uWindows.z;
    } else if (part == 2 && vAt.x < uFin.y && fract(vLuck * 13.0) < 0.6) {
      // Lamps on the tailplane light the sign of the airline.
      float at = clamp((vAt.y - uFin.z) / (uFin.w - uFin.z), 0.0, 1.0);
      c += base * vec3(1.0, 0.92, 0.78) * uLampPower * 1.5 * (1.0 - 0.65 * at) * smoothstep(0.0, 0.12, at) * (1.0 - abs(n.y));
    }
  }
  color = vec4(c, 1.0);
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
