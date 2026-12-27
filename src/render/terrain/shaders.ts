import { GLSL_AIRPORT } from './airport-paint.ts';
import { GRIT_METERS } from './grit.ts';
import { GLSL_GROUND, GLSL_PHOTO } from './ground.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAND } from './land-shadow.ts';
import { GLSL_AIRCRAFT_SHADOW } from './aircraft-shadow.ts';

export const GRID = 64;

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
uniform sampler2D uGrit;
uniform float uTime;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_PHOTO}
${GLSL_AIRPORT}
${GLSL_GROUND}
${GLSL_LAND}
${GLSL_AIRCRAFT_SHADOW}

vec3 water(vec3 dir, float dist, vec3 photo, float sun) {
  // Two sets of waves that fade out before they get smaller than a pixel.
  float fine = 1.0 / (1.0 + dist * dist * 1.5e-6);
  float wide = 1.0 / (1.0 + dist * dist * 2.0e-8);
  vec4 a = texture(uNoise, vGround * 0.021 + uTime * vec2(0.011, 0.006));
  vec4 b = texture(uNoise, vGround * vec2(0.0017, 0.0021) - uTime * vec2(0.0006, 0.0011));
  vec2 slope = (a.xy - 0.5) * 0.20 * fine + (b.zw - 0.5) * 0.10 * wide;
  vec3 n = normalize(vec3(slope.x, 1.0, slope.y));
  float facing = max(dot(n, -dir), 0.0);
  float mirror = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
  // Rough water seen at a low angle mirrors less than a flat mirror would.
  mirror = mix(mirror, min(mirror, 0.42), 1.0 - 0.35 * fine);
  vec3 r = reflect(dir, n);
  r.y = abs(r.y) + 0.03;
  vec3 deep = mix(vec3(0.010, 0.040, 0.050), photo * 0.35, 0.12);
  vec3 body = deep * (uSunColor * max(uSunDir.y, 0.0) * sun + ambient(vec3(0.0, 1.0, 0.0)));
  vec3 halfway = normalize(uSunDir - dir);
  float rough = mix(0.10, 0.045, fine);
  float nh = max(dot(n, halfway), 0.0);
  float spread = nh * nh * (rough * rough - 1.0) + 1.0;
  float glint = rough * rough / (3.14159 * spread * spread) * 0.25;
  return body + skyColor(normalize(r)) * mirror * mix(0.75, 1.0, sun)
    + uSunColor * sun * min(glint, 12.0) * (0.04 + 0.96 * pow(1.0 - max(dot(-dir, halfway), 0.0), 5.0));
}

void main() {
  float dist = length(vPos);
  vec3 dir = vPos / dist;
  vec3 photo = texture(uPicture, vUvLayer).rgb;
  photo = fromPhoto(photo);
  vec4 s = texture(uSurface, vUvLayer);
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
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos) * aircraftShadow(vPos);
  float wet = smoothstep(0.35, 0.65, s.b);
  vec3 c = vec3(0.0);
  if (wet < 1.0) {
    vec2 tilt = s.xy * 2.0 - 1.0;
    if (near > 0.0) {
      float close = 1.0 - smoothstep(12.0, 130.0, dist);
      if (close * paved > 0.0) {
        vec4 f = texture(uGrit, vGround * ${(1 / GRIT_METERS).toFixed(6)});
        photo *= 1.0 + (f.r - 0.5) * 0.75 * close * paved;
      }
      photo *= mix(1.0 + (b.y - 0.5) * 0.35 * near, 1.0, paved);
      tilt += (a.yz - 0.5) * 0.2 * near * (1.0 - 0.75 * paved);
      scannedGround(photo, tilt, vUvLayer, vScan, scanX, scanY, dist, vHeight,
        length(s.xy * 2.0 - 1.0), vec3(e.xy, b.z), paved);
    }
    vec3 n = normalize(vec3(tilt.x, sqrt(max(0.05, 1.0 - dot(tilt, tilt))), -tilt.y));
    c = photo * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + ambient(n) * land.y * aircraftCover(vPos));
  }
  if (wet > 0.0) c = mix(c, water(dir, dist, photo, sun), wet);
  color = vec4(c, 1.0);
}`;
