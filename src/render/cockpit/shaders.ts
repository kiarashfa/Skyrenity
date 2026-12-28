import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';

/** Number of parts that can move on their own. */
export const PARTS = 32;

export const CABIN_VERTEX = /* glsl */ `
in vec2 uv1;
in vec4 aTint;
in vec4 aInfo;
uniform mat4 uNear;
uniform mat4 uPart[${PARTS}];
uniform mat4 uSunView;
${GLSL_CLOUD_SHADOW}
out vec3 vRest;
out vec3 vRestNormal;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vSun;
out vec4 vTint;
out vec2 vLight;
out vec2 vPrint;
out float vWear;
flat out ivec2 vInfo;
flat out float vCloud;
void main() {
  vInfo = ivec2(aInfo.xy + 0.5);
  mat4 part = uPart[vInfo.x];
  vec4 p = part * vec4(position, 1.0);
  vec3 n = mat3(part) * normal;
  vRest = position;
  vRestNormal = normal;
  vTint = vec4(aTint.rgb * aTint.rgb, aTint.a);
  vWear = aInfo.z / 255.0;
  vLight = uv;
  vPrint = uv1;
  vSun = (uSunView * vec4(p.xyz + normalize(n) * 0.003, 1.0)).xyz;
  vec4 w = modelMatrix * p;
  vWorld = w.xyz;
  vNormal = mat3(modelMatrix) * n;
  vCloud = cloudShadow(vec3(0.0));
  gl_Position = uNear * viewMatrix * w;
}`;

export const CABIN_FRAGMENT = /* glsl */ `
precision highp sampler2DShadow;
in vec3 vRest;
in vec3 vRestNormal;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vSun;
in vec4 vTint;
in vec2 vLight;
in vec2 vPrint;
in float vWear;
flat in ivec2 vInfo;
flat in float vCloud;
out vec4 color;
uniform mat4 modelMatrix;
uniform mat4 uPart[${PARTS}];
/** Light that reaches each spot from right, above, behind (a) and left, below, ahead (b). */
uniform sampler2D uLightA;
uniform sampler2D uLightB;
/** The same after bouncing around the cabin. */
uniform sampler2D uBounceA;
uniform sampler2D uBounceB;
uniform sampler2D uPrint;
uniform sampler2D uGrain;
uniform sampler2D uNoise;
uniform sampler2DShadow uShadow;
uniform vec3 uSunDir;
/** The sun in the axes of the aircraft. */
uniform vec3 uSunInside;
/** What the world shines with, from the same six directions. */
uniform vec3 uAround[6];
/** Small lamps over the instruments. */
uniform vec3 uGlow;
/** Brightness of the displays. */
uniform float uLamp;
${GLSL_SKY}
${GLSL_LIGHT}
/** Eyes that look into the cabin open up: it is drawn brighter than the world outside. */
const float INSIDE = 3.3;
const float SUN_INSIDE = 1.25;
const int PAINT = 0;
const int PLASTIC = 1;
const int METAL = 2;
const int VINYL = 3;
const int CLOTH = 4;
const int CARPET = 5;
const int PRINT = 6;
const int LAMP = 7;

/** Reads the grain on the side that a surface faces most. */
vec2 flatOn(vec3 p, vec3 n) {
  vec3 a = abs(n);
  return a.z > a.x && a.z > a.y ? p.xy : (a.y > a.x ? p.xz : p.zy);
}

void main() {
  int kind = vInfo.y;
  vec3 dir = normalize(vWorld);
  vec3 n = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 rest = normalize(vRestNormal);
  vec3 base = vTint.rgb;
  float rough = vTint.a;
  float metal = kind == METAL ? 1.0 : 0.0;

  vec2 at = flatOn(vRest, rest);
  float dist = length(vWorld);
  float scale = kind == CLOTH ? 16.0 : kind == CARPET ? 9.0 : kind == VINYL ? 11.0 : 15.0;
  vec4 g = texture(uGrain, at * scale);
  float smudge = texture(uNoise, at * 2.1).x;
  if (kind == PRINT) {
    base = texture(uPrint, vPrint, -0.6).rgb * 1.8;
  } else if (kind == LAMP) {
    base = texture(uPrint, vPrint, -0.6).rgb;
    rough = 0.15;
  } else {
    // The grain bends the light where it can be seen, and only darkens or lightens beyond that.
    vec4 pick = kind == VINYL ? vec4(0, 1, 0, 0) : kind == CLOTH || kind == CARPET ? vec4(0, 0, 1, 0) : vec4(1, 0, 0, 0);
    float height = dot(g, pick);
    float bump = kind == PAINT ? 0.55 : kind == VINYL ? 0.8 : kind == CLOTH ? 1.1 : kind == CARPET ? 1.4 : kind == METAL ? 0.0 : 0.10;
    bump *= 1.0 - smoothstep(0.7, 2.2, dist);
    if (bump > 0.01) {
      const float e = 1.5 / 512.0;
      float du = dot(texture(uGrain, at * scale + vec2(e, 0.0)), pick) - height;
      float dv = dot(texture(uGrain, at * scale + vec2(0.0, e)), pick) - height;
      vec3 a = abs(rest);
      vec3 slope = a.z > a.x && a.z > a.y ? vec3(du, dv, 0.0) : (a.y > a.x ? vec3(du, 0.0, dv) : vec3(0.0, dv, du));
      slope = mat3(modelMatrix) * (mat3(uPart[vInfo.x]) * slope);
      n = normalize(n - (slope - n * dot(slope, n)) * bump);
    }
    if (kind == VINYL || kind >= CLOTH) base *= 0.72 + 0.5 * height;
    // Hands rub the paint off the edges, and leave fine scratches.
    float worn = smoothstep(0.35, 0.75, vWear * (0.45 + 1.1 * smudge) + (g.a - 0.4) * 0.25 * vWear);
    if (kind == PAINT) {
      base = mix(base, vec3(0.30, 0.30, 0.31), worn * 0.8);
      rough = mix(rough, 0.35, worn);
      metal = worn * 0.7;
    } else if (kind == PLASTIC) base = mix(base, base * 1.8 + 0.018, worn * 0.7);
    base *= 1.0 + 0.7 * g.a * (kind == PAINT || kind == METAL ? 0.8 : kind == PLASTIC ? 0.22 : 0.0);
    // Dust lies on what faces up.
    float dust = max(rest.y, 0.0) * smoothstep(0.35, 0.9, smudge) * 0.13;
    base = mix(base, vec3(0.19, 0.18, 0.16), dust * (kind == METAL ? 0.3 : 0.55));
    rough = clamp(rough + (smudge - 0.5) * 0.08, 0.12, 1.0);
  }

  vec3 a = texture(uLightA, vLight).rgb;
  vec3 b = texture(uLightB, vLight).rgb;
  vec3 c = texture(uBounceA, vLight).rgb;
  vec3 d = texture(uBounceB, vLight).rgb;
  a *= a;
  b *= b;
  c *= c * 0.25;
  d *= d * 0.25;
  vec3 soft = (a.x + c.x) * uAround[0] + (a.y + c.y) * uAround[1] + (a.z + c.z) * uAround[2]
    + (b.x + d.x) * uAround[3] + (b.y + d.y) * uAround[4] + (b.z + d.z) * uAround[5];
  // Sunlight that came in through the windows and bounced.
  vec3 s = max(uSunInside, 0.0);
  vec3 t = max(-uSunInside, 0.0);
  soft += uSunColor * vCloud * 1.5 * (dot(c, s * s) + dot(d, t * t));

  float shadow = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(float(k & 1) - 0.5, float(k >> 1) - 0.5) * 0.0011;
    shadow += texture(uShadow, vec3(vSun.xy + o, vSun.z));
  }
  shadow *= 0.25 * vCloud * 0.86;
  float nl = max(dot(n, uSunDir), 0.0);
  float nv = max(dot(n, -dir), 0.02);
  vec3 h = normalize(uSunDir - dir);
  float nh = max(dot(n, h), 0.0);
  float r2 = rough * rough;
  float dd = nh * nh * (r2 * r2 - 1.0) + 1.0;
  float shine = r2 * r2 / (3.14159 * dd * dd) / (4.0 * mix(r2, 1.0, nl) * mix(r2, 1.0, nv) + 1e-3);
  float edge = pow(1.0 - max(dot(h, -dir), 0.0), 5.0);
  vec3 first = mix(vec3(0.04), base, metal);
  soft *= INSIDE;
  vec3 sun = uSunColor * nl * shadow * SUN_INSIDE;
  vec3 light = base * (1.0 - metal) * (soft + sun);
  light += sun * min(shine, 14.0) * mix(first, vec3(1.0), edge) * 0.8;

  // Mirrors show the windows: open ways in the direction of the reflection carry the sky.
  vec3 r = reflect(dir, n);
  vec3 q = transpose(mat3(modelMatrix)) * r;
  vec3 up = max(q, 0.0);
  vec3 dn = max(-q, 0.0);
  up *= up;
  dn *= dn;
  float open = clamp(2.0 * (dot(a, up) + dot(b, dn)), 0.0, 1.0);
  vec3 seen = uAround[0] * up.x + uAround[1] * up.y + uAround[2] * up.z
    + uAround[3] * dn.x + uAround[4] * dn.y + uAround[5] * dn.z;
  float mirror = pow(1.0 - nv, 5.0) * (1.0 - rough);
  light += mix(first, vec3(1.0), mirror) * (seen * open * 1.6 + soft * mix(0.6, 1.3, metal)) * (1.0 - 0.75 * rough) * (kind == PRINT ? 0.3 : 1.0);

  // Pointers and faces are lit from the rim when it gets dark.
  if (kind == PRINT || (kind == PLASTIC && base.r > 0.6)) light += base * uGlow;
  if (kind == PAINT) light += base * uGlow * 0.8;
  if (kind == LAMP) light = light * 0.5 + base * uLamp;
  color = vec4(light, 1.0);
}`;

/** Only the depth, for the shadow inside the cabin. */
export const CABIN_DEPTH = /* glsl */ `
in vec4 aInfo;
uniform mat4 uPart[${PARTS}];
void main() {
  gl_Position = projectionMatrix * viewMatrix * (uPart[int(aInfo.x + 0.5)] * vec4(position, 1.0));
}`;

export const PANE_VERTEX = /* glsl */ `
in vec4 aInfo;
uniform mat4 uNear;
out vec3 vRest;
out vec3 vWorld;
out vec3 vNormal;
flat out int vKind;
void main() {
  vKind = int(aInfo.y + 0.5);
  vRest = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormal = mat3(modelMatrix) * normal;
  gl_Position = uNear * viewMatrix * w;
}`;

/** Windows with dust that shows against the sun, and the glass of the instruments. */
export const PANE_FRAGMENT = /* glsl */ `
in vec3 vRest;
in vec3 vWorld;
in vec3 vNormal;
flat in int vKind;
out vec4 color;
uniform sampler2D uNoise;
uniform sampler2D uGrain;
uniform vec3 uSunDir;
uniform vec3 uAround[6];
uniform mat4 modelMatrix;
${GLSL_SKY}
${GLSL_LIGHT}
void main() {
  vec3 dir = normalize(vWorld);
  vec3 n = normalize(vNormal);
  if (dot(n, dir) > 0.0) n = -n;
  float f = pow(1.0 - abs(dot(n, dir)), 5.0);
  vec3 r = reflect(dir, n);
  if (vKind == 1) {
    // What the glass mirrors lies behind the pilot: side windows, bright, and the dark cabin.
    vec3 q = transpose(mat3(modelMatrix)) * r;
    float side = smoothstep(0.35, 0.62, abs(q.x)) * smoothstep(-0.15, 0.1, q.y) * smoothstep(0.55, 0.35, q.y);
    vec3 seen = mix(uAround[4] * 0.03, mix(uAround[0], uAround[3], step(q.x, 0.0)), side);
    vec4 g = texture(uGrain, vRest.xy * 9.0);
    color = vec4(seen * (0.045 + 0.9 * f) * (1.0 + 0.6 * g.a) + uSunColor * 0.0006 * g.a, 0.02 + 0.5 * f);
    return;
  }
  vec2 at = abs(n.y) > abs(n.x) ? vRest.xz : vRest.zy;
  vec4 dust = texture(uNoise, at * 2.6);
  vec4 fine = texture(uNoise, at * 13.0);
  float scratch = texture(uGrain, at * 5.0).a;
  float sun = pow(max(dot(dir, uSunDir), 0.0), 20.0);
  float mark = smoothstep(0.60, 0.92, dust.x * 0.5 + fine.y * 0.5) + scratch * 0.6;
  vec3 c = skyColor(r) * f * 0.35 + uSunColor * sun * (0.010 + mark * 0.05) + uAmbientUp * mark * 0.004;
  color = vec4(c, clamp(f * 0.35 + mark * 0.02 + 0.015, 0.0, 1.0));
}`;

/** Rain on the windows alone. It is laid over the world after haze and clouds. */
export const PANE_RAIN_FRAGMENT = /* glsl */ `
in vec3 vRest;
in vec3 vWorld;
flat in int vKind;
out vec4 color;
uniform float uTime;
/** How wet the windows are, and how far the air has driven the drops, m. */
uniform vec2 uPane;
${GLSL_SKY}
${GLSL_LIGHT}
vec4 any4(vec2 p) {
  vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
/** Drops that sit still, grow and vanish. Gives the place within the drop (-1 to 1) and its share. */
vec3 beads(vec2 g, float cell, float wet) {
  vec2 c = floor(g / cell);
  vec4 h = any4(c);
  float life = fract(uTime * (0.05 + 0.07 * h.w) + h.z * 7.0);
  float size = (0.13 + 0.24 * h.z * h.z) * smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.86, 1.0, life));
  if (h.w > wet * 1.15 || size <= 0.02) return vec3(0.0);
  vec2 o = (fract(g / cell) - 0.5 - (h.xy - 0.5) * 0.5) / size;
  float r = length(o);
  return vec3(o, 1.0 - smoothstep(0.80, 1.0, r));
}
/** Drops that the air drives along, each with a thin trail behind it. */
vec3 runners(vec2 g, float cell, float wet, float way) {
  float lane = floor(g.x / cell);
  vec4 h = any4(vec2(lane, 17.0));
  float s = g.y - way * (0.55 + 0.9 * h.x) + h.y * 3.0;
  const float LONG = 0.17;
  float k = floor(s / LONG);
  vec4 q = any4(vec2(lane, k));
  if (q.w > wet * 0.95) return vec3(0.0);
  float along = (fract(s / LONG) - 0.72) * LONG;
  // The way is never quite straight.
  float x = (fract(g.x / cell) - 0.5 - (q.x - 0.5) * 0.5) * cell + 0.0014 * sin(g.y * 60.0 + q.y * 9.0);
  float size = 0.0017 + 0.0016 * q.z;
  vec2 o = vec2(x, along) / vec2(size, size * 1.35);
  float head = 1.0 - smoothstep(0.80, 1.0, length(o));
  float behind = clamp(-along / (LONG * 0.6), 0.0, 1.0);
  float thin = size * 0.42 * (1.0 - behind);
  float trail = along < 0.0 && behind < 1.0 ? (1.0 - smoothstep(thin * 0.6, thin + 1e-4, abs(x))) * 0.55 * (1.0 - behind) : 0.0;
  return head > trail ? vec3(o, head) : vec3(clamp(x / max(thin, 1e-4), -1.0, 1.0), 0.0, trail);
}
void main() {
  if (vKind == 1) discard;
  vec3 dir = normalize(vWorld);
  vec4 rain = vec4(0.0);
  {
    vec3 flat_ = normalize(cross(dFdx(vRest), dFdy(vRest)));
    bool aside = abs(flat_.x) > 0.6;
    // Across the way of the air, and along it: up the windshield, backward on the side windows.
    vec2 g = aside ? vec2(vRest.y, vRest.z) : vec2(vRest.x, (vRest.y + vRest.z) * 0.72);
    vec3 a = beads(g, 0.0115, uPane.x);
    vec3 b = beads(g * 1.9 + 3.7, 0.0115, uPane.x * 0.9);
    vec3 r1 = runners(g, 0.021, uPane.x, uPane.y);
    vec3 r2 = runners(g * 1.55 + 1.3, 0.021, uPane.x, uPane.y * 1.3);
    vec3 drop = a.z > b.z ? a : b;
    drop = r1.z > drop.z ? r1 : drop;
    drop = r2.z > drop.z ? r2 : drop;
    if (drop.z > 0.0) {
      // A drop is a small lens: it shows the world upside down.
      float up = aside ? drop.x : drop.y;
      vec3 above = skyColor(normalize(vec3(dir.x, 0.35, dir.z)));
      // Where it rains, a cloud hides most of the blue.
      above = mix(above, vec3(dot(above, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.02, 1.0, 1.04), 0.75);
      vec3 seen = mix(above * 1.05, uAmbientUp * 0.16, smoothstep(-0.55, 0.65, up));
      float rim = smoothstep(0.55, 1.0, length(drop.xy));
      seen *= 1.0 - 0.45 * rim;
      seen += above * 0.9 * smoothstep(0.30, 0.0, length(drop.xy - vec2(-0.35, 0.45)));
      rain = vec4(seen, 0.82) * drop.z;
    }
  }
  if (rain.a <= 0.0) discard;
  color = rain;
}`;
