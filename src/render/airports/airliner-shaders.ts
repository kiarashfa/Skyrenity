import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_AIRLINER_PAINT } from '../aircraft/livery.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_ON_APRON } from './shaders.ts';

export const AIRLINER_VERTEX = /* glsl */ `
in vec4 aColor;
/** Place from the origin of the airport and heading. */
in vec4 aSpot;
/** Layer of the livery, and 100 more for an aircraft that carries freight. */
in float aPaint;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
/** Beyond this way aircraft of this type are not drawn, m. */
uniform float uFar;
out vec3 vPos;
out vec3 vNormal;
out vec4 vColor;
/** Ahead, up and right on the aircraft, m. */
out vec3 vAt;
out vec2 vLand;
flat out int vPaint;
flat out int vFreight;
/** A number by chance for this aircraft. */
flat out float vLuck;
void main() {
  float a = radians(aSpot.w);
  // The model looks along x; heading 0 is north, which is the negative z axis.
  vec3 ahead = vec3(sin(a), 0.0, -cos(a));
  vec3 right = vec3(cos(a), 0.0, sin(a));
  vec3 p = aSpot.xyz + ahead * position.x + vec3(0.0, position.y, 0.0) + right * position.z;
  vPos = (modelMatrix * vec4(p, 1.0)).xyz;
  vNormal = mat3(modelMatrix) * (ahead * normal.x + vec3(0.0, normal.y, 0.0) + right * normal.z);
  vColor = vec4(pow(aColor.rgb / 255.0, vec3(2.2)) * 0.9, aColor.a);
  vAt = position;
  int paint = int(aPaint + 0.5);
  vPaint = paint % 100;
  vFreight = paint / 100;
  vLuck = fract(sin(dot(aSpot.xz, vec2(12.9898, 78.233))) * 43758.5453);
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
  if (length(vPos) > uFar) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

/** Most rows of windows, doors and exits over the wing that one type has. */
export const MOST_ROWS = 2;
export const MOST_DOORS = 5;
export const MOST_EXITS = 2;

export const AIRLINER_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vNormal;
in vec4 vColor;
in vec3 vAt;
in vec2 vLand;
flat in int vPaint;
flat in int vFreight;
flat in float vLuck;
out vec4 color;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_ON_APRON}
${GLSL_AIRLINER_PAINT}
/** Front and rear end of each row of windows, m ahead of the middle of the wing. */
uniform vec2 uRows[${MOST_ROWS}];
/** Way from window to window; more than 0 where the doors are for freight. */
uniform vec2 uPitch;
uniform float uDoors[${MOST_DOORS}];
uniform float uExits[${MOST_EXITS}];
/** Glass of the cockpit: foot and top in half heights of the hull, rear end in widths of it, kind. */
uniform vec4 uEyes;
uniform sampler2D uNoise;
/** Paint: how much it mirrors, and how much of its age is seen. */
uniform vec2 uFinish;
/** Way to the edge of a box with round corners; negative inside. */
float boxEdge(vec2 p, vec2 half_, float r) {
  vec2 q = abs(p) - half_ + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float high_(float up) { return up / uShape.y; }
void main() {
  vec3 dir = normalize(vPos);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  int part = int(vColor.a + 0.5);
  vec3 dx = dFdx(vAt), dy = dFdy(vAt);
  vec3 base = vColor.rgb;
  float gloss = uFinish.x;
  vec3 glow = vec3(0.0);
  if (part == 1) {
    base = hullPaint(vPaint, vAt, dx.xy, dy.xy);
    // Size of a pixel along the hull and across it, m.
    vec2 px = max(abs(dx.xy) + abs(dy.xy), vec2(1.0e-4));
    float up = vAt.y - uShape.x;
    float glass = 0.0;
    float lit = 0.0;
    // Windows of the cabin. Far away they become an even gray band.
    float row = up - uShape.y * 0.21;
    bool cabin = uPitch.x > 0.0 && vFreight == 0;
    if (cabin && abs(row) < 0.5 + px.y) {
      for (int k = 0; k < ${MOST_ROWS}; k++) {
        if (vAt.x > uRows[k].x || vAt.x < uRows[k].y) continue;
        float cell = (uRows[k].x - vAt.x) / uPitch.x;
        vec2 p = vec2((fract(cell) - 0.5) * uPitch.x, row);
        float sharp = clamp(0.5 - boxEdge(p, vec2(0.125, 0.18), 0.09) / max(px.x, px.y), 0.0, 1.0);
        float band = 0.23 / uPitch.x * clamp(0.5 + (0.17 - abs(row)) / px.y, 0.0, 1.0) * min(1.0, 0.34 / px.y);
        glass = mix(sharp, band, smoothstep(0.35, 0.9, px.x / uPitch.x));
        // A few blinds are down.
        lit = step(0.16, fract(sin(floor(cell) * 12.9898 + vLuck * 78.0 + step(0.0, vAt.z) * 9.0) * 43758.5453));
        base = mix(base, base * 0.72, clamp(0.5 - (abs(boxEdge(p, vec2(0.15, 0.21), 0.11)) - 0.012) / max(px.x, px.y), 0.0, 1.0) * (1.0 - smoothstep(0.02, 0.09, px.x)) * 0.5);
      }
    }
    // Doors: a fine dark joint around them and a small window.
    float joint = 0.0;
    float fine = max(px.x, px.y);
    for (int k = 0; k < ${MOST_DOORS}; k++) {
      vec2 p = vec2(vAt.x - uDoors[k], up - uShape.y * 0.10);
      if (abs(p.x) > 1.4) continue;
      joint = max(joint, clamp(0.5 + (0.022 - abs(boxEdge(p, vec2(0.45, 0.95), 0.14))) / fine, 0.0, 1.0) * min(1.0, 0.044 / fine));
      if (cabin) glass *= smoothstep(0.55, 0.62, abs(p.x));
      glass = max(glass, clamp(0.5 - boxEdge(p - vec2(0.0, 0.48), vec2(0.08, 0.12), 0.06) / fine, 0.0, 1.0));
    }
    for (int k = 0; k < ${MOST_EXITS}; k++) {
      vec2 p = vec2(vAt.x - uExits[k], up - uShape.y * 0.17);
      if (abs(p.x) < 0.8) joint = max(joint, clamp(0.5 + (0.018 - abs(boxEdge(p, vec2(0.27, 0.52), 0.10))) / fine, 0.0, 1.0) * min(1.0, 0.036 / fine));
    }
    if (uPitch.y > 0.0 && vAt.z < 0.0) {
      // The large door for freight on the left.
      vec2 p = vec2(vAt.x - uPitch.y, up - uShape.y * 0.26);
      joint = max(joint, clamp(0.5 + (0.03 - abs(boxEdge(p, vec2(1.75, uShape.y * 0.52), 0.12))) / fine, 0.0, 1.0) * min(1.0, 0.06 / fine));
    }
    base *= 1.0 - 0.62 * joint;
    if (uFinish.y > 0.0) {
      // Joints of the sheets around the hull and along it, fading before they get too fine.
      float ring = abs(fract(vAt.x / 2.4) - 0.5) * 2.4;
      float seam = min(abs(high_(up) - 0.42), min(abs(high_(up) + 0.12), abs(high_(up) + 0.58))) * uShape.y;
      float sheets = max(clamp(0.5 + (0.008 - ring) / fine, 0.0, 1.0), clamp(0.5 + (0.008 - seam) / fine, 0.0, 1.0));
      base *= 1.0 - 0.45 * uFinish.y * sheets * min(1.0, 0.03 / fine);
      // Dirt that the wind draws back along the belly.
      float streak = texture(uNoise, vec2(vAt.x * 0.012, vAt.y * 0.21 + vLuck * 7.0)).r;
      float patches = texture(uNoise, vec2(vAt.x * 0.05 + vLuck, vAt.y * 0.06)).g;
      float low = smoothstep(0.05, -0.95, high_(up));
      base = mix(base, base * vec3(0.60, 0.56, 0.50), uFinish.y * clamp(low * (0.30 + 2.0 * streak * patches) + 0.16 * streak * patches, 0.0, 0.8));
    }
    // Glass of the cockpit runs around the nose, with posts between the panes.
    float back = (uNose - vAt.x) / uShape.y;
    float high = up / uShape.y;
    if (back < uEyes.z + 0.1) {
      float lean = back + (high - uEyes.x) * 0.55;
      float foot = uEyes.x + 0.05 * smoothstep(uEyes.z * 0.55, uEyes.z, back);
      vec2 unit = px / uShape.y;
      float pane = clamp(0.5 + (high - foot) / unit.y, 0.0, 1.0) * clamp(0.5 + (uEyes.y - high) / unit.y, 0.0, 1.0) * clamp(0.5 + (uEyes.z - lean) / unit.x, 0.0, 1.0);
      if (uEyes.w > 1.5) base = mix(base, vec3(0.012), clamp(0.5 + (high - foot + 0.07) / unit.y, 0.0, 1.0) * clamp(0.5 + (uEyes.y + 0.05 - high) / unit.y, 0.0, 1.0) * clamp(0.5 + (uEyes.z + 0.10 - lean) / unit.x, 0.0, 1.0));
      float middle = clamp(0.5 + (abs(vAt.z) - 0.045) / max(abs(dx.z) + abs(dy.z), 1.0e-4), 0.0, 1.0);
      float posts = 1.0;
      float count = uEyes.w > 0.5 ? 2.0 : 3.0;
      for (float k = 1.0; k < count; k++) {
        float at = mix(uEyes.z * 0.52, uEyes.z, (k - 1.0) / (count - 1.0));
        posts *= clamp(0.5 + (abs(lean - at) - 0.020) / unit.x, 0.0, 1.0);
      }
      pane *= middle * posts;
      if (pane > glass) {
        glass = pane;
        lit = -1.0;
      }
    }
    base = mix(base, vec3(0.010, 0.013, 0.017), glass);
    gloss = mix(gloss, 0.10, glass);
    if (uWindows.z > 0.0) {
      // Being boarded or cleaned: the cabin is lit. In front the cockpit has dim lamps.
      glow = lit < 0.0
        ? vec3(1.0, 0.62, 0.34) * 0.18 * step(vLuck, 0.45)
        : mix(vec3(1.0, 0.80, 0.56), vec3(0.90, 0.95, 1.0), fract(vLuck * 7.0)) * 0.75 * lit * step(vLuck, 0.72);
      glow *= glass * uWindows.z;
    }
  } else if (part == 5) {
    base = finPaint(vPaint, vAt, dx.xy, dy.xy);
    if (uWindows.z > 0.0 && fract(vLuck * 13.0) < 0.6) {
      // Lamps on the tailplane light the sign of the airline.
      float at = clamp((vAt.y - uFin.z) / (uFin.w - uFin.z), 0.0, 1.0);
      glow = base * vec3(1.0, 0.92, 0.78) * uLampPower * 1.5 * (1.0 - 0.65 * at) * smoothstep(0.0, 0.12, at) * (1.0 - abs(n.y));
    }
  } else if (part == 2 || part == 3) base = plainPaint(vPaint, part == 3 ? 0.0 : 1.0);
  else if (part == 4 && uFinish.y > 0.0) {
    // Wings: sheets across them, oil and rain drawn back.
    float fine = max(abs(dx.z) + abs(dy.z), 1.0e-4);
    float rib = abs(fract(vAt.z / 1.9) - 0.5) * 1.9;
    base *= 1.0 - 0.22 * uFinish.y * clamp(0.5 + (0.010 - rib) / fine, 0.0, 1.0) * min(1.0, 0.03 / fine);
    base *= 1.0 - 0.35 * uFinish.y * texture(uNoise, vec2(vAt.z * 0.14, vAt.x * 0.015 + vLuck)).b;
  }
  color = vec4(onApron(base, n, dir, gloss, vAt.y, vLand) + glow, 1.0);
}`;
