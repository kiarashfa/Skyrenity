import { GRID } from '../../world/tiles.ts';
import { GLSL_AIRPORT } from './airport-paint.ts';
import { GLSL_GROUND, GLSL_PHOTO } from './ground.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_WATER } from './water.ts';
import { GLSL_ROADS } from '../roads/shaders.ts';
import { GLSL_LAND } from './land-shadow.ts';
import { GLSL_AIRCRAFT_SHADOW } from './aircraft-shadow.ts';

export { GRID };

export const TERRAIN_VERTEX = /* glsl */ `
precision highp sampler2DArray;
in vec4 aTile;
in vec2 aMorph;
uniform sampler2DArray uHeights;
uniform float uMapQ[6];
uniform float uMapP[6];
/** Distance from the earth's axis, sine and cosine of the anchor's latitude, scale of v. */
uniform vec4 uMapFrame;
uniform vec2 uMapBend;
uniform vec3 uCamera;
uniform vec2 uNoiseOrigin;
uniform vec2 uGroundOrigin;
uniform vec4 uLandAt;
out vec2 vLand;
out vec3 vPos;
out vec3 vUvLayer;
out vec2 vGround;
out vec2 vScan;
out float vHeight;

vec3 groundPoint(vec2 d, float height) {
  float t = d.y * uMapFrame.w;
  float dq = 0.0;
  float dp = 0.0;
  for (int i = 5; i >= 0; i--) {
    dq = (dq + uMapQ[i]) * t;
    dp = (dp + uMapP[i]) * t;
  }
  float q = uMapFrame.x + dq;
  float u2 = d.x * d.x;
  float x = q * d.x * (1.0 - u2 / 6.0 * (1.0 - u2 / 20.0));
  float o = dq - q * u2 * (0.5 - u2 / 24.0);
  float y = uMapFrame.z * o + uMapFrame.y * dp;
  float z = uMapFrame.y * o - uMapFrame.z * dp;
  return vec3(x * (1.0 + height * uMapBend.x), y + height, z * (1.0 + height * uMapBend.y));
}
float heightAt(vec2 g) {
  return texelFetch(uHeights, ivec3(ivec2(g) * 2 + 1, int(aTile.w)), 0).r;
}
void main() {
  // position holds the grid column, the grid row and 1 for the skirt.
  vec2 g = position.xy;
  float cell = aTile.z / ${GRID}.0;
  float h = heightAt(g);
  vec3 p = groundPoint(aTile.xy + vec2(g.x, -g.y) * cell, h);
  // Near the outer limit of a level, odd points slide onto even ones: the shape of the next level.
  float m = clamp((distance(p, uCamera) - aMorph.x) * aMorph.y, 0.0, 1.0);
  vec2 odd = mod(g, 2.0);
  if (m > 0.0 && odd.x + odd.y > 0.0) {
    h = mix(h, heightAt(g - odd), m);
    g -= odd * m;
    p = groundPoint(aTile.xy + vec2(g.x, -g.y) * cell, h);
  }
  vGround = p.xz + uNoiseOrigin;
  vScan = p.xz + uGroundOrigin;
  vHeight = h;
  vec2 map = (aTile.xy + vec2(g.x, -g.y) * cell) * uLandAt.xy + uLandAt.zw;
  // The picture of the land starts in the north.
  vLand = vec2(map.x, 1.0 - map.y);
  // Deep enough for a neighbor that is several levels coarser.
  p.y -= position.z * cell * 6.0e6 * 2.0;
  vPos = p - uCamera;
  vUvLayer = vec3(g / ${GRID}.0, aTile.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

export const TERRAIN_FRAGMENT = /* glsl */ `
#define LAMPS_IN_ROADS
precision highp sampler2DArray;
in vec3 vPos;
in vec3 vUvLayer;
in vec2 vGround;
in vec2 vScan;
in float vHeight;
in vec2 vLand;
out vec4 color;
uniform sampler2DArray uSurface;
uniform sampler2DArray uPicture;
uniform sampler2D uNoise;
uniform float uTime;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_PHOTO}
${GLSL_AIRPORT}
${GLSL_GROUND}
${GLSL_ROADS}
${GLSL_LAND}
${GLSL_AIRCRAFT_SHADOW}

void main() {
  float dist = length(vPos);
  vec4 s = texture(uSurface, vUvLayer);
  // Water is drawn over this by a pass of its own.
  if (s.b >= 0.65) {
    color = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 photo = texture(uPicture, vUvLayer).rgb;
  photo = fromPhoto(photo);
  // The pictures are warm. Pavement and roofs are gray.
  vec4 kinds = texture(uKinds, vUvLayer);
  float town = kinds.b;
  /** Gardens and other soft ground between houses. */
  float yards = 0.0;
  photo = mix(photo, dot(photo, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.96, 0.95, 0.93), 0.75 * town);
  // The pictures of yards and parking lots are full of cars, shadows and roofs that lean over. There the
  // ground takes the even color of its surroundings, and pavement never leaves the range of asphalt.
  float even = smoothstep(0.25, 0.7, town) * (1.0 - smoothstep(2200.0, 5200.0, dist));
  if (even > 0.0) {
    vec2 step_ = max(abs(dFdx(vUvLayer.xy)), abs(dFdy(vUvLayer.xy)));
    float meters = length(fwidth(vPos)) / max(length(step_) * 512.0, 1.0e-6);
    vec3 soft = fromPhoto(textureLod(uPicture, vUvLayer, clamp(log2(26.0 / meters), 2.0, 7.0)).rgb);
    float light = max(dot(soft, vec3(0.2126, 0.7152, 0.0722)), 0.002);
    float tint = (max(soft.r, max(soft.g, soft.b)) - min(soft.r, min(soft.g, soft.b))) / max(max(soft.r, soft.g), 0.002);
    yards = smoothstep(0.16, 0.34, tint) * even;
    vec3 lot = mix(vec3(light), soft, 0.25) * clamp(light * 0.7, 0.092, 0.126) / light;
    vec3 yard = soft * clamp(light, 0.07, 0.15) / light;
    photo = mix(photo, mix(lot, yard, yards), even * 0.92);
  }
  vec4 a = texture(uNoise, vGround * 0.13);
  vec4 b = texture(uNoise, vGround * 0.011);
  float near = 1.0 - smoothstep(600.0, 3000.0, dist);
  // A second, turned copy at another size: together they do not show their repetition.
  const mat2 turn = mat2(0.80, 0.60, -0.60, 0.80);
  vec4 e = texture(uNoise, turn * vGround * 0.049);
  float paved = 0.0;
  vec2 field = uToAirport * vPos.xz + uAirportEye;
  vec2 fieldX = dFdx(field);
  vec2 fieldY = dFdy(field);
  vec2 scanX = dFdx(vScan);
  vec2 scanY = dFdy(vScan);
  if (uAirport == 1) {
    paved = groundPaint(photo, field, fieldX, fieldY, dist, (b.y - 0.5) * near, (a.x - 0.5) * near);
  }
  // Service roads on an apron are only lines on the same concrete.
  if (paved < 0.5) paved = max(paved, groundRoads(photo, vPos, dist, e.x));
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos) * aircraftShadow(vPos) * sceneShadow(vPos, vec3(0.0));
  vec2 tilt = s.xy * 2.0 - 1.0;
  if (near > 0.0) {
    float close = 1.0 - smoothstep(12.0, 130.0, dist);
    if (close * paved > 0.0) {
      // Stones in the asphalt, from its scan.
      // Two turned copies: one alone would show its repetition as stripes.
      const mat2 other = mat2(0.6, 0.8, -0.8, 0.6);
      vec2 q = vScan * uScanScale[6];
      float stones = texture(uScanColor, vec3(q * 5.0, 6.0)).a + texture(uScanColor, vec3(other * q * 7.0, 6.0)).a;
      photo *= 1.0 + (stones - 1.0) * 0.22 * (1.0 - smoothstep(8.0, 50.0, dist)) * paved;
    }
    photo *= mix(1.0 + (b.y - 0.5) * 0.35 * near, 1.0, paved);
    tilt += (a.yz - 0.5) * 0.2 * near * (1.0 - 0.75 * paved);
    scannedGround(photo, tilt, vUvLayer, vScan, scanX, scanY, dist, vHeight,
      length(s.xy * 2.0 - 1.0), vec3(e.xy, b.z), paved, max(fieldEdge, yards * 0.8));
  }
  // Under trees little light arrives.
  photo *= 1.0 - 0.25 * smoothstep(0.35, 0.9, kinds.g) * (1.0 - paved) * (1.0 - smoothstep(2600.0, 4400.0, dist));
  // Ground that the water has just left is darker.
  photo *= 1.0 - 0.45 * smoothstep(0.02, 0.35, s.b) * (1.0 - paved);
  vec3 n = normalize(vec3(tilt.x, sqrt(max(0.05, 1.0 - dot(tilt, tilt))), -tilt.y));
  float open = land.y * aircraftCover(vPos);
  float white = 0.0;
  if (uWeather.y > 0.0) {
    // Snow stays on level ground, leaves steep slopes and is cleared from pavement.
    float steep = 1.0 - n.y;
    white = smoothstep(0.30, 0.75, uWeather.y * 1.35 - (e.x - 0.5) * 0.5 - steep * 1.6) * (1.0 - 0.72 * paved);
    white *= 1.0 - 0.45 * smoothstep(0.35, 0.9, kinds.g) * (1.0 - paved);
    photo = mix(photo, vec3(0.78, 0.82, 0.88) * (0.94 + 0.12 * a.x), white);
  }
  float wet = uWeather.x * (1.0 - white);
  photo *= 1.0 - wet * mix(0.26, 0.42, paved);
  vec3 lamps = lampLight(vPos, 0.0);
  vec3 c = photo * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * open + lamps + beamLight(vPos, n));
  if (wet > 0.0) {
    // Wet pavement mirrors the sky, puddles more than the rest; soil and plants hardly do.
    vec3 dir = vPos / dist;
    float pool = smoothstep(0.50, 0.62, b.x * 0.55 + e.y * 0.45);
    // Drops ruffle the puddles close by.
    float ruffle = uWeather.z * (1.0 - smoothstep(8.0, 60.0, dist));
    vec2 rings = ruffle > 0.0 ? texture(uNoise, vGround * 1.7 + vec2(uTime * 0.9, -uTime * 0.7)).yz - 0.5 : vec2(0.0);
    vec3 m = normalize(vec3(rings.x * ruffle * 0.10, 1.0, rings.y * ruffle * 0.10));
    float edge = pow(1.0 - max(dot(-dir, m), 0.0), 5.0);
    float mirror = (0.02 + 0.75 * edge) * wet * mix(0.07, mix(0.45, 1.0, pool), paved) * open;
    vec3 ray = reflect(dir, m);
    ray.y = max(ray.y, 0.02);
    c = mix(c, skyColor(normalize(ray)), mirror);
    c += uSunColor * sun * paved * wet * 1.5 * pow(max(dot(ray, uSunDir), 0.0), 60.0);
    // Lamps draw long bright patches on it.
    c += lamps * paved * wet * (0.05 + 0.5 * edge) * (0.4 + pool);
  }
  color = vec4(c, 1.0);
}`;

/** The water of the same tiles, blended over the ground at the shore. */
export const WATER_FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
in vec3 vPos;
in vec3 vUvLayer;
in vec2 vGround;
in float vHeight;
in vec2 vLand;
out vec4 color;
uniform sampler2DArray uSurface;
uniform sampler2D uNoise;
uniform float uTime;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_PHOTO}
${GLSL_LAND}
${GLSL_WATER}
${GLSL_AIRCRAFT_SHADOW}

void main() {
  float share = texture(uSurface, vUvLayer).b;
  if (share <= 0.35) discard;
  float dist = length(vPos);
  vec4 slow = vec4(texture(uNoise, vGround * 0.00083).x, texture(uNoise, vGround * 0.0031).y, texture(uNoise, vGround * 0.013).z, 0.0);
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos) * aircraftShadow(vPos) * sceneShadow(vPos, vec3(0.0));
  vec3 c = water(vPos / dist, dist, vGround, vLand, vHeight, share, sun, land.y, slow);
  color = vec4(c, smoothstep(0.35, 0.65, share));
}`;
