import { DASH, ROAD_HALF } from '../../world/roads.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT } from '../glsl.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';

const HALF = `const float ROAD_HALF[${ROAD_HALF.length}] = float[${ROAD_HALF.length}](${ROAD_HALF.map((v) => v.toFixed(2)).join(', ')});`;
/** Largest way from the middle of a road that the map can hold, m. */
const FAR = 16;

export const ROAD_MAP_VERTEX = /* glsl */ `
in vec4 aEnds;
in vec4 aRoad;
/** Middle of the map in the local frame, and half its edge length. */
uniform vec3 uMapView;
/** How much wider than the road, m. */
uniform float uMargin;
out vec2 vAt;
flat out vec4 vEnds;
flat out vec4 vRoad;
${HALF}
void main() {
  vec2 a = (modelMatrix * vec4(aEnds.x * 0.25, 0.0, aEnds.y * 0.25, 1.0)).xz - uMapView.xy;
  vec2 b = (modelMatrix * vec4(aEnds.z * 0.25, 0.0, aEnds.w * 0.25, 1.0)).xz - uMapView.xy;
  vec2 d = normalize(b - a + 1.0e-5);
  float wide = ROAD_HALF[int(aRoad.x + 0.5)] + uMargin;
  float side = position.x > 0.0 ? wide : -wide;
  vAt = position.y > 0.0 ? b + d * wide : a - d * wide;
  vAt += vec2(-d.y, d.x) * side;
  vEnds = vec4(a, b);
  vRoad = aRoad;
  // North is up, and the picture starts at the bottom: rows run south.
  gl_Position = vec4(vAt / uMapView.z, 0.0, 1.0);
}`;

/** Way from the middle of the road, place in the row of dashes, kind of road. */
export const ROAD_MAP_FRAGMENT = /* glsl */ `
in vec2 vAt;
flat in vec4 vEnds;
flat in vec4 vRoad;
uniform float uMargin;
out vec4 color;
${HALF}
void main() {
  vec2 a = vEnds.xy;
  vec2 d = vEnds.zw - a;
  float reach = length(d);
  float t = dot(vAt - a, d) / max(reach * reach, 1.0e-4);
  float wide = ROAD_HALF[int(vRoad.x + 0.5)] + uMargin;
  float off;
  if (uMargin > 0.0) off = distance(vAt, a + d * clamp(t, 0.0, 1.0));
  else {
    // The road itself, without its rounded ends: those would bend its lines.
    if (t < 0.0 || t > 1.0) discard;
    off = abs(dot(vAt - a, vec2(-d.y, d.x))) / max(reach, 0.01);
  }
  if (off > wide) discard;
  // Up and down again within a dash and its gap: no jump that would show as a line.
  float row = fract((t * reach + vRoad.y * 0.1) / ${DASH.toFixed(1)});
  color = vec4(off / ${FAR.toFixed(1)}, abs(row * 2.0 - 1.0), (vRoad.x + 0.5) / 16.0, 1.0);
}`;

/** Color of a road off meters from its middle. row is 0 in the middle of a dash; w the width of a pixel. */
export const GLSL_ROAD_PAINT = /* glsl */ `
float roadLine(float off, float at, float half_, float w) {
  return clamp((half_ + 0.5 * w - abs(off - at)) / w, 0.0, 1.0) * min(1.0, 2.0 * half_ / w + 0.0);
}
vec3 roadPaint(int kind, float off, float row, float w, float grain) {
  const vec3 WHITE = vec3(0.52);
  const vec3 YELLOW = vec3(0.50, 0.30, 0.035);
  if (kind == 10) {
    // Parking lot: places with white lines between them, twice in each half of a dash and its gap.
    vec3 c = vec3(0.118, 0.115, 0.111) * (0.84 + 0.32 * grain);
    float side = abs(fract(row * 2.0 + 0.5) - 0.5) * ${(DASH / 4).toFixed(2)};
    float place = smoothstep(3.2, 3.35, off) * (1.0 - smoothstep(8.2, 8.35, off));
    float line = clamp((0.055 + 0.5 * w - side) / w, 0.0, 1.0) * min(1.0, 0.11 / w);
    return mix(c, WHITE * 0.85, place * line);
  }
  if (kind == 9) {
    // Railway: rails on brown gravel.
    vec3 c = vec3(0.135, 0.115, 0.095) * (0.8 + 0.5 * grain);
    return mix(c, vec3(0.20, 0.18, 0.165), roadLine(off, 0.72, 0.05, w));
  }
  if (kind == 8) return vec3(0.27, 0.215, 0.145) * (0.8 + 0.4 * grain);
  // Freeways are mostly concrete, streets asphalt; small streets are older and lighter.
  vec3 c = kind < 2 ? vec3(0.215, 0.208, 0.196) : kind < 6 || kind == 11 ? vec3(0.105, 0.104, 0.102) : vec3(0.128, 0.125, 0.12);
  c *= 0.86 + 0.28 * grain;
  // Tires polish two tracks in each lane.
  if (kind < 6) c *= 1.0 - 0.10 * smoothstep(0.35, 0.0, abs(abs(fract(off / 3.5) - 0.5) - 0.24) * 3.5);
  float dash = smoothstep(0.27 + w * 0.05, 0.25 - w * 0.05, row);
  dash = mix(dash, 0.25, smoothstep(2.0, 7.0, w));
  if (kind == 0 || kind == 2) {
    c = mix(c, WHITE, dash * max(roadLine(off, 0.0, 0.07, w), roadLine(off, 3.65, 0.07, w)));
    c = mix(c, WHITE, roadLine(off, kind == 0 ? 7.1 : 6.6, 0.08, w));
  } else if (kind == 1) {
    c = mix(c, WHITE, roadLine(off, 2.6, 0.08, w));
  } else if (kind < 6 || kind == 11) {
    c = mix(c, YELLOW, roadLine(off, 0.16, 0.055, w));
    if (kind < 5) c = mix(c, WHITE, dash * roadLine(off, 3.4, 0.06, w));
  }
  return c;
}
`;

/** Roads for the ground shader. Changes the color and says how much of the pixel is road. */
export const GLSL_ROADS = /* glsl */ `
uniform sampler2DArray uRoads;
/** Middle of the fine and of the wide map from the camera, m. */
uniform vec4 uRoadsAt;
/** Edge length of both, m; zero without roads. */
uniform vec2 uRoadsSize;
${HALF}
${GLSL_ROAD_PAINT}
float groundRoads(inout vec3 color, vec3 pos, float dist, float grain) {
  if (uRoadsSize.x <= 0.0 || dist > 2100.0) return 0.0;
  vec2 q = (pos.xz - uRoadsAt.xy) / uRoadsSize.x + 0.5;
  float layer = 0.0;
  float texel = uRoadsSize.x / 2048.0;
  if (max(abs(q.x - 0.5), abs(q.y - 0.5)) > 0.495) {
    q = (pos.xz - uRoadsAt.zw) / uRoadsSize.y + 0.5;
    layer = 1.0;
    texel = uRoadsSize.y / 2048.0;
    if (max(abs(q.x - 0.5), abs(q.y - 0.5)) > 0.495) return 0.0;
  }
  vec4 r = textureLod(uRoads, vec3(q, layer), 0.0);
  float off = r.r * ${FAR.toFixed(1)};
  if (off > 11.0) return 0.0;
  int kind = int(texelFetch(uRoads, ivec3(ivec2(q * 2048.0), int(layer)), 0).b * 16.0);
  if (kind >= ROAD_HALF.length()) return 0.0;
  // Width of the pixel on the ground, across the line of sight.
  float w = max(dist * 0.0011, texel * 0.35);
  float cover = clamp((ROAD_HALF[kind] - off) / max(w, texel * 0.5) + 0.5, 0.0, 1.0);
  cover *= 1.0 - smoothstep(1100.0, 2100.0, dist);
  if (cover <= 0.0) return 0.0;
  vec3 c = roadPaint(kind, off, r.g, w, grain);
  // The aerial picture shows light and shade of the place: some of it stays.
  color = mix(color, c, cover * 0.94);
  return cover;
}
`;

export const BRIDGE_VERTEX = /* glsl */ `
in vec3 aLook;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec2 vRoad;
out vec2 vLand;
flat out float vKind;
void main() {
  vec3 p = position;
  p.y -= dot(p.xz, p.xz) / 1.2742e7;
  vPos = (modelMatrix * vec4(p, 1.0)).xyz;
  vRoad = aLook.xy;
  vKind = aLook.z;
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

export const BRIDGE_FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec2 vRoad;
in vec2 vLand;
flat in float vKind;
out vec4 color;
uniform sampler2D uNoise;
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
${GLSL_ROAD_PAINT}
void main() {
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  float dist = length(vPos);
  if (dot(n, vPos) > 0.0) n = -n;
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos) * sceneShadow(vPos, n);
  float grain = texture(uNoise, vRoad * vec2(0.05, 0.02)).x;
  vec3 c = vec3(0.30, 0.29, 0.27) * (0.8 + 0.4 * grain);
  if (vKind > -0.5 && n.y > 0.5) {
    float row = abs(fract(vRoad.y / ${DASH.toFixed(1)}) * 2.0 - 1.0);
    c = roadPaint(int(vKind + 0.5), abs(vRoad.x), row, max(dist * 0.0011, 0.01), grain);
  }
  vec3 lit = uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * land.y * (n.y < -0.5 ? 0.55 : 1.0);
  lit += lampLight(vPos, 0.0) * (n.y > 0.5 ? 1.0 : 0.3) + beamLight(vPos, n);
  color = vec4(inWeather(c, n.y * 0.75) * lit, 1.0);
}`;
