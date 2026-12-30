import { FLOWS } from '../../world/cars.ts';
import { LAMP_LOOKS } from '../../world/lamps.ts';
import { GLSL_SPARK } from './spark.ts';
import { GLSL_STREAK } from './streak.ts';

const list = (v: number[]) => `float[${v.length}](${v.map((n) => n.toFixed(3)).join(', ')})`;
const LOOKS = /* glsl */ `
const float LAMP_HIGH[${LAMP_LOOKS.length}] = ${list(LAMP_LOOKS.map((l) => l.high))};
const float LAMP_ARM[${LAMP_LOOKS.length}] = ${list(LAMP_LOOKS.map((l) => l.arm))};
const float LAMP_WIDE[${LAMP_LOOKS.length}] = ${list(LAMP_LOOKS.map((l) => l.wide))};
const float LAMP_BRIGHT[${LAMP_LOOKS.length}] = ${list(LAMP_LOOKS.map((l) => l.bright))};
`;

/** Colors of lamps: most are white today, whole quarters still have the orange ones of before. */
const TINT = /* glsl */ `
/** From the last two bytes of a lamp: 2 for an old one, 1 close to water; and a number by chance. */
vec3 lampTint(vec4 look) {
  vec3 white = mix(vec3(1.0, 0.70, 0.38), vec3(1.0, 0.90, 0.76), fract(look.w * 0.39));
  return look.z > 1.5 ? vec3(1.0, 0.44, 0.09) : white;
}
float lampLuck(vec4 look) { return (look.w + 0.5) / 256.0; }
`;

/** Pools of light, drawn from above. */
export const POOL_VERTEX = /* glsl */ `
in vec3 aLamp;
in vec4 aLook;
/** Middle of the map in the local frame, and half its edge length. */
uniform vec3 uMapView;
uniform float uLit;
out vec2 vAt;
flat out vec3 vLight;
${LOOKS}
${TINT}
void main() {
  int kind = int(aLook.y + 0.5);
  float a = aLook.x * ${((2 * Math.PI) / 256).toFixed(8)};
  vec2 arm = vec2(sin(a), -cos(a));
  float luck = lampLuck(aLook);
  float wide = LAMP_WIDE[kind];
  // It shines farther along the road than across.
  vec2 o = position.xy * vec2(1.35, 1.0) * wide;
  vec2 at = aLamp.xz + arm * (LAMP_ARM[kind] + (kind == 3 ? 0.0 : wide * 0.16)) + vec2(-arm.y, arm.x) * o.x + arm * o.y;
  vAt = position.xy;
  vLight = lampTint(aLook) * LAMP_BRIGHT[kind] * (0.8 + 0.4 * fract(luck * 7.0)) * step(luck, uLit * 1.001) * 0.5;
  vec4 p = modelMatrix * vec4(at.x, aLamp.y, at.y, 1.0);
  gl_Position = vec4((p.xz - uMapView.xy) / uMapView.z, 0.0, 1.0);
  if (wide <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

/** Lamps of airports: from warm to white. */
const FIELD_TINT = /* glsl */ `
vec3 fieldTint(float white) { return mix(vec3(1.0, 0.68, 0.38), vec3(1.0, 0.95, 0.88), white); }
`;

/** The same for masts, floodlights and doors of airports: places are from the origin of the airport. */
export const MAST_POOL_VERTEX = /* glsl */ `
in vec3 aLamp;
/** Half length and half width, m; compass direction of the length, rad; strength. */
in vec4 aPool;
/** From warm to white; 1 for a room with walls. */
in vec2 aKind;
uniform vec3 uMapView;
uniform float uLit;
out vec2 vAt;
flat out vec3 vLight;
flat out float vRoom;
${FIELD_TINT}
void main() {
  vAt = position.xy;
  vRoom = aKind.y;
  vLight = fieldTint(aKind.x) * aPool.w * uLit * 0.5;
  vec2 d = vec2(sin(aPool.z), -cos(aPool.z));
  vec2 o = d * position.x * aPool.x + vec2(-d.y, d.x) * position.y * aPool.y;
  vec4 p = modelMatrix * vec4(aLamp + vec3(o.x, 0.0, o.y), 1.0);
  gl_Position = vec4((p.xz - uMapView.xy) / uMapView.z, 0.0, 1.0);
}`;

export const MAST_POOL_FRAGMENT = /* glsl */ `
in vec2 vAt;
flat in vec3 vLight;
flat in float vRoom;
out vec4 color;
void main() {
  float r = dot(vAt, vAt);
  if (r > 1.0 && vRoom < 0.5) discard;
  float f = 1.0 - r;
  color = vec4(vLight * (vRoom > 0.5 ? 1.0 : f * f * (0.35 + 0.65 * f)), 0.0);
}`;

/** What stands on an apron keeps the light of lamps from the ground below it: the last channel of the map. */
export const FIELD_SHADE_VERTEX = /* glsl */ `
in float aDark;
uniform vec3 uMapView;
out float vDark;
void main() {
  vDark = aDark;
  vec4 p = modelMatrix * vec4(position, 1.0);
  gl_Position = vec4((p.xz - uMapView.xy) / uMapView.z, 0.0, 1.0);
}`;
export const FIELD_SHADE_FRAGMENT = /* glsl */ `
in float vDark;
out vec4 color;
void main() { color = vec4(0.0, 0.0, 0.0, vDark); }`;

/** Floodlights and lamps above doors, as they are seen themselves. */
export const FLOOD_POINT_VERTEX = /* glsl */ `
/** Strength, and from warm to white. */
in vec2 aGlow;
uniform float uLit;
out vec3 vColor;
${FIELD_TINT}
${GLSL_SPARK}
void main() {
  vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
  vec2 s = spark(length(p), 0.3, aGlow.x);
  vColor = fieldTint(aGlow.y) * s.y * uLit;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  gl_PointSize = s.x;
}`;

export const POOL_FRAGMENT = /* glsl */ `
in vec2 vAt;
flat in vec3 vLight;
out vec4 color;
void main() {
  float r = dot(vAt, vAt);
  if (r > 1.0) discard;
  float f = 1.0 - r;
  color = vec4(vLight * f * f * (0.35 + 0.65 * f), 0.0);
}`;

export const LAMP_POINT_VERTEX = /* glsl */ `
in vec3 aLamp;
in vec4 aLook;
uniform float uLit;
uniform float uTime;
out vec3 vColor;
${LOOKS}
${TINT}
${GLSL_SPARK}
void main() {
  int kind = int(aLook.y + 0.5);
  float luck = lampLuck(aLook);
  float a = aLook.x * ${((2 * Math.PI) / 256).toFixed(8)};
  vec3 at = aLamp + vec3(sin(a) * LAMP_ARM[kind], LAMP_HIGH[kind], -cos(a) * LAMP_ARM[kind]);
  vec3 p = (modelMatrix * vec4(at, 1.0)).xyz;
  float way = length(p);
  bool red = kind == 4;
  // Shades keep most of the light from going up; what comes back from the road is seen from everywhere.
  float down = clamp(-p.y / way, 0.0, 1.0);
  float light = red ? 0.32 : LAMP_BRIGHT[kind] * mix(1.0, 0.45, down);
  vec3 tint = red ? vec3(1.0, 0.05, 0.02) : lampTint(aLook);
  if (red) light *= 0.25 + 0.75 * smoothstep(-0.2, 0.5, sin(uTime * 2.6 + luck * 6.0));
  // Only a first part of the list is drawn from afar: each one stands for more, and the last ones fade.
  float nth = float(gl_VertexID) / uSpark.z;
  light *= red ? 1.0 : 1.0 - smoothstep(0.85, 1.0, nth);
  // Lamps are not alike, and leaves hide some of them now and then.
  light *= 0.45 + 0.9 * fract(luck * 31.0);
  vec2 s = spark(way, 0.35, light);
  vColor = tint * s.y * step(luck, uLit * 1.001);
  gl_Position = vColor.r > 0.002 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0, 0.0, -2.0, 1.0);
  gl_PointSize = s.x;
}`;

/** Lamps mirrored in the water. */
export const STREAK_VERTEX = /* glsl */ `
in vec3 aLamp;
in vec4 aLook;
uniform float uLit;
/** Height of the eye above the sea, m. */
uniform float uAbove;
flat out vec3 vLight;
${LOOKS}
${TINT}
${GLSL_STREAK}
void main() {
  int kind = int(aLook.y + 0.5);
  float luck = lampLuck(aLook);
  vec3 p = (modelMatrix * vec4(aLamp + vec3(0.0, LAMP_HIGH[kind], 0.0), 1.0)).xyz;
  layStreak(p, position.xy, max(uAbove, 1.0), 0.24);
  vPlace.y += 0.35;
  float light = kind == 4 ? 0.12 : LAMP_BRIGHT[kind];
  vec3 tint = kind == 4 ? vec3(1.0, 0.05, 0.02) : lampTint(aLook);
  vLight = tint * light * uSpark.y * (0.45 + 0.9 * fract(luck * 31.0)) * step(luck, uLit * 1.001);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPlace, 1.0);
  if (vWays.z < 60.0 || vWays.z > 14000.0) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

const FLOW = FLOWS.slice(0, 5);
/** Lights of cars that are too far away to be drawn: each one runs from point to point of its road. */
export const TRAFFIC_VERTEX = /* glsl */ `
in vec3 aFrom;
in vec3 aTo;
in vec4 aRow;
uniform float uTime;
/** 1 for those that come the other way. */
uniform float uBack;
uniform float uAmount;
out vec3 vColor;
${GLSL_SPARK}
const float SPEED[5] = ${list(FLOW.map((f) => f!.speed))};
const float GAP[5] = ${list(FLOW.map((f) => f!.gap / f!.lanes.length))};
const float ONE[5] = ${list(FLOW.map((f) => (f!.oneWay ? 1 : 0)))};
float luck(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  int kind = int(aRow.x + 0.5);
  float reach = distance(aFrom, aTo);
  float t = uTime * SPEED[kind] / 48.0;
  float turn = floor(t);
  float f = t - turn;
  // The same car goes on in the next piece: its number is its place in the row less the pieces gone by.
  float car = mod((uBack > 0.5 ? aRow.y + turn : aRow.y - turn), 256.0);
  float one = luck(vec2(car, aRow.z + uBack * 300.0));
  f += (luck(vec2(car, aRow.z + 77.0)) - 0.5) * 0.6;
  vec3 d = (aTo - aFrom) / max(reach, 0.1);
  vec3 way = uBack > 0.5 ? -d : d;
  vec3 at = uBack > 0.5 ? aTo - d * f * reach : aFrom + d * f * reach;
  vec3 right = vec3(-way.z, 0.0, way.x);
  float lane = ONE[kind] > 0.5 ? (one * 40.0 - floor(one * 40.0) - 0.5) * 9.0 : 3.2;
  at += right * lane + vec3(0.0, 0.8, 0.0);
  vec3 p = (modelMatrix * vec4(at, 1.0)).xyz;
  float dist = length(p);
  float ahead = dot(mat3(modelMatrix) * way, -p / dist);
  float white = smoothstep(0.02, 0.55, ahead);
  float red = smoothstep(0.02, 0.4, -ahead);
  vec3 light = vec3(1.0, 0.90, 0.76) * white * 0.75 + vec3(1.0, 0.04, 0.02) * red * 0.38;
  vec2 s = spark(dist, 0.5, 0.75);
  float there = step(one, uAmount * min(1.0, 48.0 / GAP[kind])) * (1.0 - ONE[kind] * uBack);
  vColor = light * s.y * there * smoothstep(1350.0, 1700.0, dist);
  gl_Position = max(vColor.r, vColor.g) > 0.002 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0, 0.0, -2.0, 1.0);
  gl_PointSize = s.x;
}`;

/** Posts of the lamps close by. */
export const POST_VERTEX = /* glsl */ `
in vec3 aLamp;
in vec4 aLook;
/** Belongs to the arm, how far out on it, is the light itself. */
in vec3 aPart;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
uniform float uLit;
out vec3 vPos;
out vec2 vLand;
out vec2 vUp;
flat out vec3 vGlow;
${LOOKS}
${TINT}
void main() {
  int kind = int(aLook.y + 0.5);
  float a = aLook.x * ${((2 * Math.PI) / 256).toFixed(8)};
  vec3 arm = vec3(sin(a), 0.0, -cos(a));
  vec3 side = vec3(-arm.z, 0.0, arm.x);
  float high = LAMP_HIGH[kind];
  vec3 p = position;
  vec3 at = arm * (p.x + aPart.y * (kind == 3 ? 0.35 : LAMP_ARM[kind])) + side * p.z;
  at.y = aPart.x > 0.5 ? high + p.y : p.y * high;
  vPos = (modelMatrix * vec4(aLamp + at, 1.0)).xyz;
  vUp = vec2(at.y, aPart.z);
  float luck = lampLuck(aLook);
  vGlow = lampTint(aLook) * step(luck, uLit * 1.001);
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

export const postFragment = (light: string): string => /* glsl */ `
in vec3 vPos;
in vec2 vLand;
in vec2 vUp;
flat in vec3 vGlow;
out vec4 color;
uniform vec4 uSpark;
${light}
void main() {
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(n, vPos) > 0.0) n = -n;
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos);
  vec3 c = vec3(0.20, 0.21, 0.21) * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * land.y + lampLight(vPos, vUp.x) * 0.5 + beamLight(vPos, n));
  if (vUp.y > 0.5 && n.y < -0.3) c += vGlow * uSpark.y * 2.5;
  color = vec4(c, 1.0);
}`;

/** Lamps of airports. Most of them shine along the runway only, some in another color each way. */
const GLSL_FIELD_LAMP = /* glsl */ `
in vec3 aLamp;
/** Kind, direction, first and second color. */
in vec4 aLook;
in float aNumber;
/** How bright they are switched, 0 to 1: at night, and by day in thick weather. */
uniform float uLit;
uniform float uTime;
const vec3 COLORS[6] = vec3[6](vec3(0.0), vec3(1.0, 0.86, 0.62), vec3(1.0, 0.56, 0.08), vec3(1.0, 0.04, 0.02), vec3(0.04, 1.0, 0.20), vec3(0.04, 0.16, 1.0));
/** How strongly the lamp at p, from the camera, shines at the eye; its color and size, m. */
float fieldLight(vec3 p, out vec3 tint, out float size) {
  int kind = int(aLook.x + 0.5);
  float a = aLook.y * ${((2 * Math.PI) / 256).toFixed(8)};
  float way = length(p);
  vec3 dir = mat3(modelMatrix) * vec3(sin(a), 0.0, -cos(a));
  float along = dot(p, dir) / max(length(p.xz), 0.1);
  float up = -p.y / way;
  bool first = along > 0.0;
  tint = COLORS[int((first ? aLook.z : aLook.w) + 0.5)];
  float c = abs(along);
  float light = 0.0;
  size = 0.2;
  float lit = uLit;
  if (kind == 0) light = 0.30 + 0.75 * smoothstep(0.80, 0.99, c);
  else if (kind == 1) light = 0.75 * smoothstep(0.55, 0.97, c) * (1.0 - smoothstep(0.35, 0.75, up));
  else if (kind == 2) light = 1.6 * smoothstep(0.30, 0.95, c) * (1.0 - smoothstep(0.45, 0.85, up));
  else if (kind == 3) {
    // Two rounds each second run toward the runway; those beside it flash together.
    float t = aNumber > 254.5 ? fract(uTime * 2.0) : fract(uTime * 2.0 - aNumber / 200.0);
    light = 7.0 * smoothstep(0.3, 0.9, c) * smoothstep(0.0, 0.02, t) * (1.0 - smoothstep(0.05, 0.13, t));
    size = 0.4;
  } else if (kind == 4) light = 0.07 * exp(-way / 2200.0);
  else if (kind == 5) light = 0.07 * exp(-way / 1800.0) * (1.0 - smoothstep(0.3, 0.7, up));
  else if (kind == 6) { light = 1.9 * mix(1.0, 0.4, max(up, 0.0)); size = 1.6; }
  else if (kind == 7) {
    // Two beams turn once in ten seconds: a white and a green one.
    float turn = uTime * 0.6283 + aNumber;
    float at = atan(p.x, -p.z);
    float w = pow(max(cos(at - turn), 0.0), 220.0);
    float g = pow(max(-cos(at - turn), 0.0), 220.0);
    tint = COLORS[1] * w + COLORS[4] * g;
    light = 9.0;
    size = 0.7;
  } else if (kind == 8) {
    light = 0.55 * smoothstep(0.2, 0.8, c) * smoothstep(-0.15, 0.15, sin(uTime * 5.0 + aNumber * 0.024544));
    lit = max(lit, 0.6);
  } else light = 0.6;
  return light * lit;
}
`;

export const FIELD_LAMP_VERTEX = /* glsl */ `
out vec3 vColor;
${GLSL_SPARK}
${GLSL_FIELD_LAMP}
void main() {
  vec3 p = (modelMatrix * vec4(aLamp, 1.0)).xyz;
  vec3 tint;
  float size;
  float light = fieldLight(p, tint, size);
  vec2 s = spark(length(p), size, light);
  vColor = tint * s.y;
  float most = max(vColor.r, max(vColor.g, vColor.b));
  gl_Position = most > 0.003 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0, 0.0, -2.0, 1.0);
  gl_PointSize = s.x;
}`;

/** The same lamps mirrored in wet pavement, which is taken as level around the eye. */
export const FIELD_STREAK_VERTEX = /* glsl */ `
/** Height of the eye above the ground, m, and how wet that is. */
uniform float uOver;
uniform vec4 uWeather;
flat out vec3 vLight;
${GLSL_FIELD_LAMP}
${GLSL_STREAK}
void main() {
  vec3 p = (modelMatrix * vec4(aLamp, 1.0)).xyz;
  int kind = int(aLook.x + 0.5);
  gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
  vLight = vec3(0.0);
  float far = length(p.xz);
  // Bars before the runway stand over grass or water.
  if (kind == 2 || kind == 3 || kind == 7 || far > 3000.0 || far < 4.0) return;
  vec3 tint;
  float size;
  float light = fieldLight(p, tint, size) * (kind == 6 ? 0.5 : 1.0);
  // Far down the runway the stripes of the middle row run into one: every second and then every fourth stands for all.
  if (kind == 1) {
    int each = far > 900.0 ? 4 : far > 350.0 ? 2 : 1;
    if (gl_InstanceID % each != 0) return;
    light *= float(each);
  }
  // What is left of it at this way decides, not how bright the lamp is.
  if (light * exp(-far / 1400.0) < 0.035) return;
  layStreak(p, position.xy, uOver, 0.20);
  vPlace.y += 0.05 + 0.0004 * vAt.y;
  vLight = tint * light * uSpark.y * uWeather.x * 3.2;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPlace, 1.0);
}`;
