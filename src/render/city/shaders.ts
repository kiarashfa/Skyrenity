import { PLANS } from '../../world/facade-plan.ts';
import { HEIGHTS, TURNS } from '../../world/city.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_TOWN, GLSL_TOWN_WALLS } from '../lamps/light.ts';
import { GLSL_PHOTO } from '../terrain/ground.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';
import { GLSL_ROOMS, ROOMS } from './rooms.ts';

const COUNT = PLANS.length;

/** With PARTS it draws what stands out of walls and roofs, without it the buildings themselves. */
export const CITY_VERTEX = /* glsl */ `
#ifdef PARTS
in vec3 aPlace;
in vec4 aStuff;
in vec4 aHide;
/** Ways at which large, middle and small parts are gone, m. */
uniform vec3 uPartReach;
flat out vec4 vStuff;
#else
in vec4 aPlace;
/** Way at which a building of no height would vanish, how much farther each meter of height is seen,
    the farthest of all; closer than the last one something finer stands there. In meters. */
uniform vec4 uReach;
#endif
in vec2 aWall;
in vec4 aLook;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec2 vWall;
out vec3 vSpot;
out vec2 vLand;
flat out vec4 vLook;
flat out vec2 vAxis;
${GLSL_TOWN}
void main() {
  vWall = aWall / 64.0;
  vLook = aLook;
#ifdef PARTS
  vec3 p = aPlace;
#else
  vec3 p = vec3(aPlace.x * 0.25, aPlace.z * 0.1, aPlace.y * 0.25);
#endif
  vSpot = p;
  // The square is flat, the earth is not.
  p.y -= dot(p.xz, p.xz) / 1.2742e7;
  vec3 q = (modelMatrix * vec4(p, 1.0)).xyz;
  float way = length(q.xz);
#ifdef PARTS
  // Before a part vanishes it draws back into its building.
  int size = int(aHide.w + 0.5);
  float gone = size == 0 ? uPartReach.x : size == 1 ? uPartReach.y : uPartReach.z;
  q += mat3(modelMatrix) * aHide.xyz * 0.1 * smoothstep(0.82 * gone, 0.98 * gone, length(q));
  vStuff = aStuff;
  vAxis = vec2(1.0, 0.0);
#else
  float code = aPlace.w + 32200.0;
  float turn = floor((code + 0.5) / ${HEIGHTS}.0);
  float tall = (code - turn * ${HEIGHTS}.0) * 0.25;
  turn *= ${(Math.PI / 2 / TURNS).toFixed(8)};
  vAxis = vec2(cos(turn), -sin(turn));
  // Before a building vanishes it sinks into the ground, where the aerial picture shows its roof.
  float reach = min(uReach.z, uReach.x + tall * uReach.y);
  float sunk = smoothstep(0.78 * reach, reach, way);
  if (uReach.w > 0.0) sunk = max(sunk, 1.0 - smoothstep(0.72 * uReach.w, 0.9 * uReach.w, way));
  q.y -= sunk * (aWall.y > 0.0 ? tall * 1.2 + 1.0 : 1.0);
#endif
  vPos = q;
  vLand = uLandEye + q.xz * uLandMeter;
  vTown = townAround(q.xz);
  gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
}`;

export const CITY_FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
in vec3 vPos;
in vec2 vWall;
in vec3 vSpot;
in vec2 vLand;
flat in vec4 vLook;
flat in vec2 vAxis;
in float vTown;
#ifdef PARTS
flat in vec4 vStuff;
#endif
out vec4 color;
uniform sampler2D uNoise;
uniform sampler2DArray uFacades;
/** Width of a field of the facade, height of the ground floor and of the others, m. */
uniform vec3 uFacadeSize[${COUNT}];
/** Paint of houses. */
uniform vec3 uPaint[8];
/** Share of homes with a bright color. */
uniform float uPainted;
uniform vec3 uBright[8];
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_PHOTO}
${GLSL_LAND}
${GLSL_TOWN_WALLS}
float chance(vec3 v) { return fract(sin(dot(v, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
/** The same number wherever the same building is drawn. */
float luckOf(vec4 look) {
  uvec4 b = uvec4(look + 0.5);
  uint h = (b.r * 73856093u) ^ (b.g * 19349663u) ^ (b.b * 83492791u) ^ (b.a * 2654435761u);
  h ^= h >> 13;
  h *= 0x5bd1e995u;
  h ^= h >> 15;
  return float(h & 0xffffu) / 65536.0;
}

vec3 paintOf(int plan, float luck) {
  int style = plan / 2;
  vec3 paint = uPaint[int(luck * 7.99)];
  float share = style == 1 ? 1.0 : style == 0 ? 0.6 : 0.15;
  if (style < 3 && fract(luck * 17.0) < uPainted * share) paint = uBright[int(fract(luck * 43.0) * 7.99)];
  paint *= 0.86 + 0.28 * fract(luck * 61.0);
  vec3 brick = mix(vec3(0.26, 0.125, 0.09), vec3(0.38, 0.26, 0.18), fract(luck * 29.0));
  if (plan == 5) paint = mix(brick, paint, step(0.62, fract(luck * 53.0)));
  else if (plan == 13) paint = mix(brick * 1.1, vec3(0.46, 0.40, 0.32), step(0.6, luck));
  else if (plan == 6) paint = mix(vec3(0.46, 0.44, 0.41), vec3(0.30, 0.27, 0.24), step(0.6, luck));
  else if (plan == 7) paint = luck < 0.35 ? vec3(0.47, 0.42, 0.34) : luck < 0.6 ? brick : luck < 0.85 ? vec3(0.50, 0.48, 0.44) : vec3(0.34, 0.30, 0.26);
  else if (style == 5) paint = mix(vec3(0.47, 0.47, 0.45), vec3(0.30, 0.34, 0.37), step(0.62, luck));
  else if (plan == 14) paint = mix(vec3(0.34, 0.36, 0.38), vec3(0.16, 0.17, 0.18), step(0.5, luck));
  else if (plan == 15) paint = mix(vec3(0.50, 0.47, 0.42), vec3(0.36, 0.31, 0.26), step(0.55, luck));
  else if (style == 6) paint = mix(paint, vec3(0.47, 0.42, 0.34), 0.6);
  return paint;
}
/** Wood around windows, bands and gutters: mostly white, dark on some houses. */
vec3 trimOf(int plan, vec3 paint, float luck) {
  if (plan >= 6 && plan != 9 && plan != 12) return mix(paint, vec3(0.50, 0.49, 0.46), 0.5);
  return fract(luck * 97.0) < 0.22 ? paint * 0.45 : vec3(0.60, 0.59, 0.56);
}

${GLSL_ROOMS}
/** Lamps in homes are warm, a screen now and then is blue. */
vec3 homeLight(float a) {
  float b = fract(a * 91.0);
  vec3 c = mix(vec3(1.0, 0.56, 0.22), vec3(1.0, 0.76, 0.46), fract(a * 23.0));
  if (b > 0.93) c = vec3(0.45, 0.62, 1.0) * 0.6;
  return c * (0.25 + 0.75 * fract(a * 57.0));
}
#ifndef PARTS
/** Light behind the windows of a wall; "high" is the height within the opening. */
vec3 windowLight(int style, bool low, float luck, float high) {
  vec2 px = fwidth(vWall);
  // Every building has its own corner of the table.
  vec2 own = floor(vec2(fract(luck * 91.0), fract(luck * 53.0)) * ${ROOMS}.0);
  float many;
  float share;
  vec3 c;
  if (low && (style == 3 || style == 4 || style == 7)) {
    // Shops and entrances: bright, some of them closed.
    vec4 r = roomsAt(vec2(vWall.x / 4.0, 0.5) + own, vec2(px.x / 4.0, 0.0), many);
    share = litShare(r.r, 0.25 + 0.75 * uWindows.x, many);
    c = mix(vec3(1.0, 0.80, 0.55), vec3(0.95, 0.97, 1.0), r.g) * (0.8 + 0.9 * r.b);
  } else if (style == 3 || style == 7 || style == 6) {
    // Offices go by tenant: a run of three to ten fields on a floor belongs together and has one tone.
    float run = 3.0 + floor(fract(luck * 7.0) * 8.0);
    float floor_ = mix(floor(vWall.y), vWall.y, smoothstep(0.35, 1.1, px.y));
    vec4 r = roomsAt(vec2(vWall.x / run + floor_ * 0.37, vWall.y) + own, vec2(px.x / run, px.y), many);
    float want = clamp(uWindows.y * (style == 6 ? 0.5 : 0.5 + 0.9 * fract(luck * 11.0)), 0.0, 0.95);
    share = litShare(r.r, want, many);
    // Where nobody works any more a lamp stays on in the corridor.
    share = max(share, 0.10 * litShare(r.a, 0.45, many));
    vec3 tone = mix(mix(vec3(1.0, 0.66, 0.36), vec3(1.0, 0.86, 0.66), smoothstep(0.25, 0.45, r.g)), vec3(0.86, 0.94, 1.0), smoothstep(0.68, 0.88, r.g));
    c = tone * (0.35 + 0.5 * r.b);
  } else {
    vec4 r = roomsAt(vWall + own, px, many);
    float want = clamp(uWindows.x * (style > 3 ? 0.35 : 1.0) * (0.5 + fract(luck * 19.0)), 0.0, 0.95);
    share = litShare(r.r, want, many);
    c = mix(homeLight(r.g), vec3(0.62, 0.40, 0.20), many);
  }
  // Ceilings are brighter than floors, curtains hide a part.
  float in_ = clamp((high - 0.27) / 0.73, 0.0, 1.0);
  c *= mix(0.35 + 0.95 * in_ * in_, 0.8, max(many, smoothstep(150.0, 400.0, length(vPos))));
  return c * share;
}
#endif

/** Shingles, tiles, sheets and gravel, on the color that the roof has from above. */
vec3 roof(vec3 seen, vec3 n, float dist, float luck, vec4 stain, vec4 fine) {
  float close = 1.0 - smoothstep(120.0, 420.0, dist);
  float wide = 1.0 - smoothstep(500.0, 1500.0, dist);
  vec3 c = seen * (1.0 + ((fine.x - 0.5) * 0.30 * close + (stain.y - 0.5) * 0.28 * wide));
  if (n.y < 0.985) {
    float up = vSpot.y / sqrt(1.0 - n.y * n.y);
    vec2 down = normalize(n.xz);
    float along = dot(vSpot.xz, vec2(-down.y, down.x));
    if (seen.r > seen.b * 1.55 && luck < 0.75) {
      // Clay tiles: rounded ribs down the slope.
      float rib = abs(fract(along / 0.36) - 0.5) * 2.0;
      float step_ = fract(up / 0.42);
      c *= mix(1.0, (0.62 + 0.62 * rib) * (0.82 + 0.26 * step_), close);
    } else {
      float row = floor(up / 0.30);
      float tab = chance(vec3(row, floor(along / 0.45 + 0.5 * mod(row, 2.0)), luck));
      float edge = smoothstep(0.0, 0.18, fract(up / 0.30));
      c *= mix(1.0, (0.80 + 0.36 * tab) * (0.72 + 0.28 * edge), close);
    }
    return c;
  }
  vec2 q = vec2(dot(vSpot.xz, vAxis), dot(vSpot.xz, vec2(-vAxis.y, vAxis.x)));
  float bright = dot(seen, vec3(0.33));
  float kind = fract(luck * 31.0);
  if (bright > 0.22 || kind < 0.45) {
    // Sheets of foil, welded in lines.
    float sheet = chance(vec3(floor(q.y / 1.9), floor(q.x / 14.0 + 0.37 * floor(q.y / 1.9)), luck));
    float seam = 1.0 - smoothstep(0.03, 0.10, abs(fract(q.y / 1.9 + 0.5) - 0.5) * 1.9);
    c *= 1.0 + ((sheet - 0.5) * 0.10 - seam * 0.20) * mix(close, wide, 0.35);
  } else {
    // Tar and gravel.
    c *= 1.0 + (chance(vec3(floor(q * 9.0), luck)) - 0.5) * 0.34 * close;
  }
  // Places that were mended, and water that has stood and dried.
  vec2 cell = floor(q / vec2(6.0, 4.5));
  vec2 in_ = fract(q / vec2(6.0, 4.5));
  float mended = step(0.90, chance(vec3(cell, luck + 2.0)));
  vec2 rim = step(vec2(0.18, 0.22), in_) * step(in_, vec2(0.80, 0.74));
  c *= 1.0 - 0.17 * mended * rim.x * rim.y * wide;
  c *= 1.0 - 0.20 * smoothstep(0.60, 0.68, stain.x) * wide;
  return c;
}

void main() {
  vec3 px = dFdx(vPos);
  vec3 py = dFdy(vPos);
  vec3 n = normalize(cross(px, py));
  if (dot(n, vPos) > 0.0) n = -n;
  float dist = length(vPos);
  vec3 dir = vPos / dist;
  int mark = int(vLook.a + 0.5);
  int style = mark & 7;
  int plan = style * 2 + ((mark >> 5) & 1);
  float luck = luckOf(vLook);
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos) * sceneShadow(vPos, n);
  vec3 c;
  float glass = 0.0;
  float blind = 0.0;
  /** Light from inside. */
  vec3 shine = vec3(0.0);
  float open = land.y;
  vec4 stain = texture(uNoise, vSpot.xz * 0.043);
  vec4 fine = texture(uNoise, vSpot.xz * 0.31);
  vec3 paint = paintOf(plan, luck);
  vec3 trim = trimOf(plan, paint, luck);
  vec3 seen = fromPhoto(pow(vLook.rgb / 255.0, vec3(2.2)));
#ifdef PARTS
  float over = 5.0;
  int kind = int(vStuff.a + 0.5);
  float light = vStuff.r / 128.0;
  float fade = 1.0 - smoothstep(90.0, 300.0, dist);
  if (kind == 0) c = paint * light;
  else if (kind == 1) c = trim * light;
  else if (kind == 2) c = roof(seen, n, dist, luck, stain, fine) * light;
  else if (kind == 4) {
    // A pane in its frame: 0 with a bar across, 1 without, 2 the glass of a railing.
    vec2 rim = min(vWall, 1.0 - vWall);
    float edge = vStuff.g > 1.5 ? 0.0 : 0.07;
    float frame = 1.0 - step(edge, rim.x) * step(edge * 0.7, rim.y);
    if (vStuff.g < 0.5) frame = max(frame, step(abs(vWall.y - 0.5), 0.02));
    c = trim;
    glass = vStuff.g > 1.5 ? 0.55 : 1.0 - frame;
    blind = vStuff.g > 0.5 ? 0.0 : step(0.55 + 0.4 * chance(floor(vSpot * 0.4) + luck), vWall.y) * 0.8;
    float here = chance(floor(vSpot * vec3(0.27, 0.34, 0.27)) + luck);
    if (vStuff.g < 1.5) shine = homeLight(here) * step(fract(here * 7.0), uWindows.x) * (0.6 + 0.4 * vWall.y) * (1.0 - 0.4 * blind);
  } else {
    c = pow(vStuff.rgb / 255.0, vec3(2.2));
    if (kind == 5) {
      // One or two fans behind their grilles.
      vec2 at = vec2(fract(vWall.x * 2.0), vWall.y) - 0.5;
      float r = length(at);
      float disk = 1.0 - smoothstep(0.36, 0.40, r);
      float blades = 0.6 + 0.35 * step(0.5, fract(atan(at.y, at.x) * 0.7958));
      blades = mix(0.75, blades, fade);
      c *= mix(1.0, mix(blades, 1.3, step(r, 0.08)) * 0.62, disk);
    } else if (kind == 6) {
      float slat = fract(vWall.y * 9.0);
      float in_ = step(0.08, vWall.x) * step(vWall.x, 0.92);
      c *= mix(0.86, mix(1.05, 0.45, smoothstep(0.35, 0.8, slat)), in_ * fade);
    } else if (kind == 7) {
      vec2 cell = abs(fract(vWall) - 0.5);
      float frame = step(0.47, max(cell.x, cell.y));
      vec2 grid = abs(fract(vWall * vec2(6.0, 10.0)) - 0.5);
      c = mix(vec3(0.012, 0.018, 0.040), vec3(0.45), frame);
      c += 0.02 * step(0.45, max(grid.x, grid.y)) * fade;
      glass = 0.35 * (1.0 - frame);
    }
  }
  c *= 1.0 - 0.18 * smoothstep(0.45, 0.75, stain.z);
#else
  float over = vWall.y * 3.2;
  if (n.y > 0.35) c = roof(seen, n, dist, luck, stain, fine);
  else {
    vec3 size = uFacadeSize[plan];
    bool low = vWall.y < 1.0;
    float layer = float(plan + (low ? ${COUNT} : 0));
    vec2 scale = vec2(0.25, low ? 1.0 : ${(1 / 3).toFixed(6)});
    vec2 uv = (vWall - vec2(0.0, low ? 0.0 : 1.0)) * scale;
    if (low) uv.y = clamp(uv.y, 0.004, 0.996);
    vec2 wx = dFdx(vWall) * scale;
    vec2 wy = dFdy(vWall) * scale;
    vec4 f = textureGrad(uFacades, vec3(uv, layer), wx, wy);
    float near = 1.0 - smoothstep(140.0, 260.0, dist);
    if (near > 0.0 && f.a > 0.15) {
      // Windows and gates lie deeper than the wall: the eye sees another place of the picture there,
      // or the side of the opening.
      const float DEEP = 0.20;
      vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), n));
      vec2 meter = scale / vec2(size.x, low ? size.y : size.z);
      vec2 slide = vec2(dot(dir, side), dir.y) / max(-dot(dir, n), 0.25) * DEEP * near;
      vec4 g = textureGrad(uFacades, vec3(uv + slide * meter, layer), wx, wy);
      if (g.a > 0.15) {
        f = g;
        float facing = dot(uSunDir, n);
        if (facing > 0.05) {
          slide += vec2(dot(uSunDir, side), uSunDir.y) / max(facing, 0.2) * DEEP * near;
          float free = textureGrad(uFacades, vec3(uv + slide * meter, layer), wx, wy).a;
          sun *= mix(1.0, smoothstep(0.02, 0.2, free), near);
        }
      } else f = vec4(0.36 + 0.2 * step(0.0, -slide.y), 0.0, f.b, 0.0);
    }
    glass = f.g;
    c = mix(paint, trim, f.b) * f.r * 2.0;
    // Behind each window something else: curtains, blinds, a dark room.
    float room = chance(vec3(floor(vWall), luck));
    blind = smoothstep(0.26, 0.3, f.a) * step(1.02 - 0.75 * max(0.0, room - 0.35), (f.a - 0.27) / 0.73);
    blind *= style == 7 || style == 4 ? 0.0 : 0.75 * (1.0 - smoothstep(300.0, 700.0, dist));
    if (uWindows.z > 0.0 && glass > 0.0) shine = windowLight(style, low, luck, f.a);
    // Rain leaves its marks below the roof, streets theirs at the foot.
    c *= 1.0 - (0.18 * smoothstep(0.5, 0.75, stain.z) + 0.20 * exp(-vWall.y * 3.0));
    // Down between the houses less of the sky is open.
    open *= mix(0.5, 1.0, smoothstep(0.0, 2.8, vWall.y));
  }
#endif
  vec3 lit = uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * open;
  // Light that comes back from the street and the houses across.
  lit += (uSunColor * max(uSunDir.y, 0.0) * sun * 0.10) * (1.0 - n.y) * open;
  // Lamps of the street light the walls from a little way before them.
  lit += townOnWalls(vTown, over, n.y) * open;
  lit += lampLight(vPos + vec3(n.x, 0.0, n.z) * 3.5, over) * (n.y > 0.35 ? 1.0 : 0.62) + beamLight(vPos, n);
  c = inWeather(c, n.y) * lit;
  if (glass > 0.0) {
    vec3 ray = reflect(dir, n);
    // Seen from above, a wall of glass mirrors streets and houses; only flat views show the sky.
    float down = smoothstep(0.02, -0.14, ray.y);
    vec3 street = vec3(0.13, 0.125, 0.115) * (uSunColor * max(uSunDir.y, 0.0) * sun * 0.7 + uAmbientUp * 0.5);
    street *= 0.55 + 0.9 * stain.w;
    // Low walls of glass, as terminals have them, stand before wide and bright pavement.
    float hall = style == 7 ? exp(-max(vWall.y - 2.0, 0.0) * 0.25) : 0.0;
    street *= 1.0 + 1.6 * hall;
    ray.y = max(ray.y, 0.0) + 0.02;
    float edge = pow(1.0 - max(dot(-dir, n), 0.0), 5.0);
    float mirror = (style == 7 || style == 3 ? 0.30 : 0.10) + 0.75 * edge;
    // Glass is tinted: gray, green or bronze.
    vec3 tone = luck < 0.4 ? vec3(0.030, 0.036, 0.042) : luck < 0.7 ? vec3(0.026, 0.040, 0.038) : vec3(0.048, 0.038, 0.028);
    tone *= 1.0 + 1.4 * hall;
    tone = mix(tone, vec3(0.30, 0.285, 0.25), blind);
    vec3 pane = tone * lit + mix(skyColor(normalize(ray)), street, down) * mirror * open;
    // The sun flashes in windows that face it.
    float flash = pow(max(dot(reflect(dir, n), uSunDir), 0.0), 900.0);
    pane += uSunColor * sun * flash * 6.0;
    c = mix(c, pane + shine * uWindows.z, glass);
  }
  color = vec4(c, 1.0);
}`;
