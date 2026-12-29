import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_FRAMES } from './frames.ts';
import { GLSL_PANEL_LIGHT } from './panel-light.ts';
import { GLSL_TRIM } from './trim.ts';

/** Number of parts that can move on their own. */
export const PARTS = 128;

/** What surfaces are made of, in the order of the model file. */
const KINDS = [
  ...['PAINT', 'PLASTIC', 'METAL', 'VINYL', 'CLOTH', 'CARPET', 'PRINT', 'LAMP'],
  ...['SEAT', 'HOOD', 'HAND', 'BELT', 'BAND', 'WALL', 'SCREEN'],
];
/** Repeats of the grain per meter, how much it bends the light, and which grain: paint, leather, cloth. */
const FEEL: Record<string, [number, number, number]> = {
  PAINT: [14, 0.4, 1],
  PLASTIC: [15, 0.1, 0],
  METAL: [15, 0, 0],
  VINYL: [11, 0.8, 1],
  CLOTH: [16, 1.1, 2],
  CARPET: [9, 1.4, 2],
  PRINT: [1, 0, 0],
  LAMP: [1, 0, 0],
  SEAT: [13, 0.6, 1],
  HOOD: [11, 0.8, 1],
  HAND: [11, 0.8, 1],
  BELT: [26, 0.5, 2],
  BAND: [11, 0.8, 1],
  WALL: [15, 0.1, 0],
  SCREEN: [1, 0, 0],
};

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
/** The normal in the axes of the aircraft, after the part has moved. */
out vec3 vTurned;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vSun;
out vec4 vTint;
out vec2 vLight;
out vec2 vPrint;
out float vWear;
flat out ivec2 vInfo;
flat out vec3 vFeel;
flat out float vCloud;
flat out float vGlow;
const vec3 FEEL[${KINDS.length}] = vec3[](${KINDS.map((k) => `vec3(${FEEL[k]!.map((v) => v.toFixed(2)).join(', ')})`).join(', ')});
void main() {
  vInfo = ivec2(aInfo.xy + 0.5);
  vFeel = FEEL[vInfo.y];
  mat4 part = uPart[vInfo.x];
  // A place of the matrix that is always zero carries how much the part is lit up.
  vGlow = part[0].w;
  part[0].w = 0.0;
  // The last number says how much of a point stays behind: the end of a cord does not follow.
  float stay = aInfo.w / 255.0 * part[3].w;
  vec4 p = mix(part * vec4(position, 1.0), vec4(position, 1.0), stay);
  vec3 n = mix(mat3(part) * normal, normal, stay);
  vRest = position;
  vRestNormal = normal;
  vTurned = n;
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
in vec3 vTurned;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vSun;
in vec4 vTint;
in vec2 vLight;
in vec2 vPrint;
in float vWear;
flat in ivec2 vInfo;
flat in vec3 vFeel;
flat in float vCloud;
/** Lit up for the hand from 0 to 1; below zero it shines by itself, as a warning lamp. */
flat in float vGlow;
out vec4 color;
uniform mat4 modelMatrix;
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
/** Brightness of the displays, and of the moving map. */
uniform vec2 uLamp;
uniform sampler2D uScreen;
${GLSL_SKY}
${GLSL_LIGHT}
/** Eyes that look into the cabin open up: it is drawn brighter than the world outside. */
const float INSIDE = 3.3;
const float SUN_INSIDE = 1.25;
${KINDS.map((name, k) => `const int ${name} = ${k};`).join('\n')}
${GLSL_TRIM}
${GLSL_PANEL_LIGHT}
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
  if (kind == PRINT) {
    base = texture(uPrint, vPrint, -0.6).rgb * 1.8;
  } else if (kind == LAMP) {
    base = texture(uPrint, vPrint, -0.6).rgb;
    rough = 0.15;
  } else if (kind == SCREEN) {
    base = texture(uScreen, vPrint, -0.5).rgb;
    rough = 0.15;
  } else {
    float wear = uUse.y;
    vec4 g = texture(uGrain, at * vFeel.x);
    // Four patterns that know nothing of each other: smudges, chips, creases, slow changes.
    vec4 mark = texture(uNoise, at * 2.1);
    float up = max(rest.y, 0.0);

    // The middle of a seat is sewn into folds, with a seam and its thread on each side.
    bool lying = rest.y > 0.55;
    float side = kind == SEAT ? abs(abs(vRest.x) - 0.25) : 0.0;
    float middle = kind == SEAT ? 1.0 - smoothstep(0.107, 0.110, side) : 0.0;
    float woven = middle * uUse.x;

    // The grain bends the light where it can be seen, and only darkens or lightens beyond that.
    vec4 pick = vFeel.z < 0.5 ? vec4(1, 0, 0, 0) : vFeel.z < 1.5 ? vec4(0, 1.0 - woven, woven, 0) : vec4(0, 0, 1, 0);
    float height = dot(g, pick);
    float bump = vFeel.y * (1.0 - smoothstep(0.7, 2.2, dist));
    // Without a sun nothing shows it.
    if (bump > 0.01 && max(uSunColor.r, uSunColor.b) > 0.02) {
      const float e = 1.5 / 512.0;
      float du = dot(texture(uGrain, at * vFeel.x + vec2(e, 0.0)), pick) - height;
      float dv = dot(texture(uGrain, at * vFeel.x + vec2(0.0, e)), pick) - height;
      vec3 a = abs(rest);
      vec3 slope = a.z > a.x && a.z > a.y ? vec3(du, dv, 0.0) : (a.y > a.x ? vec3(du, 0.0, dv) : vec3(0.0, dv, du));
      // The grain looks alike in every direction, so the turn of a part does not matter to it.
      slope = mat3(modelMatrix) * slope;
      n = normalize(n - (slope - n * dot(slope, n)) * bump);
    }

    if (kind == PAINT) {
      base = (base * 1.45 + 0.005) * (0.66 + 0.5 * height) * (0.85 + 0.3 * mark.w);
      // Hands polish the row of switches and what lies around it.
      float hand = exp(-pow((vRest.y + 0.19) / 0.07, 2.0)) * smoothstep(0.35, 0.75, mark.y);
      rough = mix(rough + 0.04, 0.36, hand * (0.2 + 0.8 * wear));
      // Paint breaks off at edges: a ring of primer, bare metal in the middle.
      float bite = vWear * (0.55 + 0.75 * wear) + (mark.y - 0.5) * 0.75 + (mark.z - 0.5) * 0.45 + (g.r - 0.4) * 0.3;
      float shown = step(0.04, vWear) * min(1.0, wear * 1.4);
      float bare = smoothstep(1.0 - wear * 0.3, 1.05 - wear * 0.3, bite) * shown;
      base = mix(base, vec3(0.15, 0.155, 0.135), smoothstep(0.92 - wear * 0.3, 0.96 - wear * 0.3, bite) * shown);
      base = mix(base, vec3(0.42, 0.42, 0.43), bare);
      metal = bare * 0.85;
      rough = mix(rough, 0.34, bare);
      base += 0.10 * g.a * g.a * wear;
    } else if (kind == PLASTIC) {
      float worn = smoothstep(0.35, 0.75, vWear * (0.45 + 1.1 * mark.x) + (g.a - 0.4) * 0.25 * vWear);
      base = mix(base, base * 1.8 + 0.018, worn * 0.7) * (1.0 + 0.15 * g.a);
      // The sun turns red knobs into orange. The switches at the left lie in the shade.
      if (base.r > 0.2 && base.g < 0.06 && vRest.x > -0.1) base = mix(base, vec3(0.46, 0.085, 0.045), smoothstep(0.0, 0.9, wear) * (0.5 + 0.5 * mark.x));
      else if (base.r < 0.05) {
        base = base * 1.4 + 0.003;
        rough = mix(rough, 0.30, vWear * wear);
      }
    } else if (kind == METAL) {
      base *= 1.0 + 0.56 * g.a;
      // Plating wears down to brass.
      if (vTint.r > 0.2) base = mix(base, vec3(0.42, 0.31, 0.15), vWear * smoothstep(0.0, 0.9, wear) * smoothstep(0.35, 0.65, mark.y));
    } else if (kind == SEAT) {
      base = mix(uTrim[T_SEAT], uTrim[T_INSERT], middle) * (0.80 + 0.36 * height);
      rough = mix(0.50, 0.95, woven);
      float along = lying ? vRest.z : vRest.y;
      float d = (fract(along / 0.058) - 0.5) * 0.058;
      float edge_ = 0.029 - abs(d);
      base *= 1.0 - 0.62 * middle * exp(-edge_ * edge_ / 0.000022);
      vec3 axis = lying ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      n = normalize(n + mat3(modelMatrix) * axis * sign(d) * middle * 0.42 * exp(-edge_ * edge_ / 0.00012));
      base *= 1.0 - 0.7 * exp(-pow((side - 0.1085) / 0.0014, 2.0));
      float thread = (1.0 - smoothstep(0.0007, 0.0012, abs(side - 0.1145))) * step(0.35, fract(along / 0.0068));
      base = mix(base, uTrim[T_THREAD], thread * (1.0 - smoothstep(0.9, 1.7, dist)));
      // Where people sit the skin creases, darkens and gets a shine.
      float crease = 1.0 - smoothstep(0.0, 0.045, abs(mark.z - 0.5));
      float used = 0.48 * wear;
      base *= 1.0 - used * 0.55 * crease * (0.2 + 0.8 * mark.y);
      base *= 1.0 - used * 0.55 * smoothstep(0.45, 0.8, mark.x);
      rough -= used * 0.3 * smoothstep(0.4, 0.8, mark.y) * (1.0 - woven);
    } else if (kind == HOOD) {
      // The sun takes the black out of the shield, more where it lies flat, and splits it at last.
      float gone = (0.05 + 0.75 * wear) * smoothstep(-0.1, 0.8, rest.y) * (0.75 + 0.4 * mark.w);
      base = mix(base * (0.72 + 0.5 * height), vec3(0.066, 0.068, 0.073), clamp(gone, 0.0, 1.0));
      if (wear > 0.3) {
        float line = 1.0 - smoothstep(0.05, 0.30, texture(uGrain, at * 2.3).g);
        base = mix(base, vec3(0.012), line * wear * wear * 0.85 * up * smoothstep(0.50, 0.75, mark.w));
      }
    } else if (kind == HAND) {
      base *= 1.25 * (0.72 + 0.5 * height);
      rough = mix(rough, 0.27, (0.2 + 0.8 * wear) * smoothstep(0.25, 0.7, mark.w));
    } else if (kind == CARPET) {
      vec4 pile = texture(uNoise, at * 11.3);
      base = uTrim[T_CARPET] * (0.45 + 0.6 * pile.z + 0.5 * pile.x) * (0.8 + 0.4 * mark.y);
    } else {
      int own = kind == BELT ? T_BELT : kind == BAND ? T_BAND : kind == VINYL ? T_LINING : T_WALL;
      // Dark cloth and leather keep their color: the stitches of the shield, for one.
      if ((kind != CLOTH && kind != VINYL) || vTint.r > 0.12) base = uTrim[own];
      if (kind != WALL) base *= 0.72 + 0.5 * height;
      base *= 1.0 - 0.3 * wear * smoothstep(0.48, 0.85, mark.x * 0.6 + mark.y * 0.4);
    }
    // Dust lies on what faces up.
    base = mix(base, vec3(0.20, 0.185, 0.16), (0.02 + 0.24 * wear) * up * (0.35 + 0.65 * mark.w) * (0.7 + 0.6 * mark.z) * (kind == METAL ? 0.3 : 1.0));
    rough = clamp(rough + (mark.x - 0.5) * 0.08, 0.12, 1.0);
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

  soft *= INSIDE;
  float nv = max(dot(n, -dir), 0.02);
  vec3 first = mix(vec3(0.04), base, metal);
  vec3 light = base * (1.0 - metal) * soft;
  float nl = max(dot(n, uSunDir), 0.0);
  // What faces away from the sun needs no look at its shadow, and gets no shine.
  if (nl * max(uSunColor.r, uSunColor.b) > 1e-5) {
    float shadow = 0.0;
    for (int k = 0; k < 4; k++) {
      vec2 o = vec2(float(k & 1) - 0.5, float(k >> 1) - 0.5) * 0.0011;
      shadow += textureLod(uShadow, vec3(vSun.xy + o, vSun.z), 0.0);
    }
    vec3 sun = uSunColor * nl * shadow * 0.25 * vCloud * 0.86 * SUN_INSIDE;
    vec3 h = normalize(uSunDir - dir);
    float nh = max(dot(n, h), 0.0);
    float r2 = rough * rough;
    float dd = nh * nh * (r2 * r2 - 1.0) + 1.0;
    float shine = r2 * r2 / (3.14159 * dd * dd) / (4.0 * mix(r2, 1.0, nl) * mix(r2, 1.0, nv) + 1e-3);
    float edge = pow(1.0 - max(dot(h, -dir), 0.0), 5.0);
    light += sun * (base * (1.0 - metal) + min(shine, 14.0) * mix(first, vec3(1.0), edge) * 0.8);
  }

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

  if (uLamps.x + uLamps.y + uLamps.z > 0.0 && kind != LAMP && kind != SCREEN) {
    // Letters and pointers are lit from within, dark faces and the caps of switches are not.
    float printed = kind == PRINT || (kind == PLASTIC && vRest.y > -0.17) ? smoothstep(0.05, 0.5, max(base.r, base.g)) : 0.0;
    light += base * (1.0 - 0.6 * metal) * panelLamps(vRest, normalize(vTurned), printed);
  }
  if (kind == LAMP) light = light * 0.5 + base * uLamp.x;
  // Behind its glass a picture throws little light back.
  if (kind == SCREEN) light = light * 0.12 + base * uLamp.y;
  if (vGlow > 0.0) {
    float around = dot(uAround[1], vec3(0.3)) * 1.7 + 0.014;
    float facing = 0.35 + 0.65 * pow(1.0 - nv, 1.5);
    light = mix(light, light * 0.6 + vec3(0.06, 0.55, 1.0) * around * (0.4 + facing), min(1.0, vGlow));
  } else if (vGlow < 0.0) light += vTint.rgb / max(vTint.r, 0.01) * -vGlow * (0.5 + 0.5 * nv);
  color = vec4(light, 1.0);
}`;

/** Only the depth, for the shadow inside the cabin. */
export const CABIN_DEPTH = /* glsl */ `
in vec4 aInfo;
uniform mat4 uPart[${PARTS}];
void main() {
  mat4 part = uPart[int(aInfo.x + 0.5)];
  part[0].w = 0.0;
  vec4 p = mix(part * vec4(position, 1.0), vec4(position, 1.0), aInfo.w / 255.0 * part[3].w);
  gl_Position = projectionMatrix * viewMatrix * p;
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
uniform vec3 uSunInside;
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
    // What the glass mirrors lies behind the pilot: side windows, the rear one, and the dark cabin.
    vec3 q = transpose(mat3(modelMatrix)) * r;
    vec2 beside = vec2(q.z, q.y) / max(abs(q.x), 1e-3);
    float side = smoothstep(0.30, 0.36, abs(q.x))
      * smoothstep(-0.16, -0.10, beside.y) * smoothstep(0.62, 0.54, beside.y) * smoothstep(0.03, 0.07, abs(beside.x - 1.05));
    vec2 behind = q.xy / max(q.z, 1e-3);
    float rear = step(0.0, q.z) * smoothstep(0.20, 0.16, abs(behind.x)) * smoothstep(0.02, 0.05, behind.y) * smoothstep(0.17, 0.14, behind.y);
    // Seen from the seat the glass mirrors what lies below: a lap, bright when the sun reaches it.
    vec3 lap = uAround[1] * 0.10 + uSunColor * max(uSunInside.y, 0.0) * 0.035;
    vec3 seen = mix(lap * smoothstep(0.1, -0.35, q.y) + uAround[4] * 0.05, mix(uAround[0], uAround[3], step(q.x, 0.0)), max(side, rear * 0.8));
    vec4 g = texture(uGrain, vRest.xy * 9.0);
    // Wiped with a sleeve: a thin veil that shows where a window is mirrored.
    float veil = texture(uNoise, vRest.xy * 5.0).x;
    color = vec4(seen * (0.085 + 0.9 * f) * (0.8 + 0.4 * veil + 0.6 * g.a) + uSunColor * 0.0006 * g.a, 0.03 + 0.5 * f);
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

/** Rain and frost on the windows alone. They are laid over the world after haze and clouds. */
export const PANE_RAIN_FRAGMENT = /* glsl */ `
in vec3 vRest;
in vec3 vWorld;
flat in int vKind;
out vec4 color;
uniform float uTime;
/** How wet the windows are, and how far the air has driven the drops, m. */
uniform vec2 uPane;
/** Frost on the windows, 0 to 1. */
uniform float uFrost;
uniform sampler2D uNoise;
uniform vec3 uSunDir;
${GLSL_SKY}
${GLSL_LIGHT}
${GLSL_FRAMES}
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
/** A dark line where a pattern passes its middle: the veins of ferns made of ice. */
float vein(float v, float wide) { return 1.0 - smoothstep(0.0, wide, abs(v - 0.5)); }
/** Ice grows in from the frame of each window. A patch before the eyes stays clear longest. */
vec4 frost(vec3 dir) {
  vec3 w = inWindow(vRest);
  vec2 at = w.xy * 0.62;
  vec4 broad = texture(uNoise, at * 2.3);
  vec4 fern = texture(uNoise, at * 6.0 + broad.xy * 0.22);
  vec4 fine = texture(uNoise, at * 19.0 + fern.zw * 0.10);
  // The rim runs ahead along its veins.
  float veins = max(vein(fern.x, 0.10), 0.8 * vein(fine.y, 0.13));
  float rim = uFrost * 0.52 * (0.55 + 0.9 * broad.z) + veins * 0.035 * min(1.0, uFrost * 4.0);
  float inside = rim - w.z;
  float ice = smoothstep(-0.004, 0.05, inside) * (0.50 + 0.26 * veins + 0.24 * smoothstep(0.02, 0.12, inside));
  float sun = pow(max(dot(dir, uSunDir), 0.0), 10.0);
  float glint = smoothstep(0.72, 0.92, texture(uNoise, at * 47.0).w) * 0.6;
  vec3 white = (uAmbientUp * 0.72 + uSunColor * (0.05 + 0.30 * sun)) * (0.72 + 0.45 * veins + 0.30 * fine.z + glint);
  ice = min(ice, 0.95);
  return vec4(white * ice, ice);
}
void main() {
  if (vKind == 1) discard;
  vec3 dir = normalize(vWorld);
  vec4 rain = vec4(0.0);
  vec3 flat_ = normalize(cross(dFdx(vRest), dFdy(vRest)));
  bool aside = abs(flat_.x) > 0.6;
  if (uPane.x > 0.003) {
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
  if (uFrost > 0.002) {
    vec4 ice = frost(dir);
    rain = rain * (1.0 - ice.a) + ice;
  }
  if (rain.a <= 0.0) discard;
  color = rain;
}`;
