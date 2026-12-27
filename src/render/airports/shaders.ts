import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';

export const PARKED_VERTEX = /* glsl */ `
in vec4 aColor;
/** Place from the origin of the airport and heading. */
in vec4 aSpot;
in float aPaint;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
/** Beyond this way aircraft of this kind are not drawn, m. */
uniform float uFar;
/** Whether this is a small aircraft: those have more colors. */
uniform float uSmall;
out vec3 vPos;
out vec3 vNormal;
out vec3 vColor;
out float vGloss;
out vec2 vLand;
const vec3 TRIM[8] = vec3[8](vec3(0.30, 0.03, 0.025), vec3(0.02, 0.06, 0.24), vec3(0.015, 0.17, 0.13), vec3(0.02, 0.025, 0.05),
  vec3(0.42, 0.13, 0.02), vec3(0.06, 0.20, 0.42), vec3(0.16, 0.16, 0.17), vec3(0.36, 0.25, 0.03));
void main() {
  float a = radians(aSpot.w);
  // The model looks along x; heading 0 is north, which is the negative z axis.
  vec3 ahead = vec3(sin(a), 0.0, -cos(a));
  vec3 right = vec3(cos(a), 0.0, sin(a));
  vec3 p = aSpot.xyz + ahead * position.x + vec3(0.0, position.y, 0.0) + right * position.z;
  vPos = (modelMatrix * vec4(p, 1.0)).xyz;
  vec3 n = ahead * normal.x + vec3(0.0, normal.y, 0.0) + right * normal.z;
  vNormal = mat3(modelMatrix) * n;
  int paint = int(aPaint + 0.5);
  float code = aColor.a;
  vec3 c = pow(aColor.rgb / 255.0, vec3(2.2)) * 0.9;
  vec3 trim = TRIM[paint & 7];
  if (code > 1.5) c = trim;
  else if (code > 0.5) {
    int body = paint >> 3;
    if (uSmall > 0.5) {
      if (body == 1 || body == 2) c *= vec3(0.80, 0.68, 0.46);
      else if (body == 3) c = trim * 1.1 + 0.02;
      else if (body == 4) c = vec3(0.50, 0.33, 0.03);
      else if (body < 8) c *= 0.72;
    } else if (body < 4) c = mix(c, trim, 0.75);
    else if (body < 10) c *= vec3(0.62, 0.64, 0.67);
  }
  vColor = c;
  vGloss = dot(aColor.rgb, vec3(1.0)) < 100.0 && code < 0.5 ? 0.09 : 0.045;
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  if (length(vPos) > uFar) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

export const PARKED_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec3 vColor;
in float vGloss;
in vec2 vLand;
out vec4 color;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos);
  vec3 c = vColor * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * land.y);
  // Light from the pavement below.
  vec3 floor_ = vec3(0.22) * (uSunColor * max(uSunDir.y, 0.0) * sun + uAmbientUp * 0.5);
  c += vColor * floor_ * 0.35 * max(-n.y, 0.0);
  vec3 ray = reflect(dir, n);
  vec3 seen = mix(floor_, skyColor(normalize(vec3(ray.x, max(ray.y, 0.0) + 0.02, ray.z))), smoothstep(-0.08, 0.06, ray.y));
  c += seen * (vGloss + (0.9 - vGloss) * pow(1.0 - max(dot(-dir, n), 0.0), 5.0));
  c += uSunColor * sun * 0.7 * pow(max(dot(ray, uSunDir), 0.0), 180.0);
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
