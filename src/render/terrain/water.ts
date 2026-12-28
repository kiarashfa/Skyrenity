import * as THREE from 'three';
import { LAND_LOW, type Land } from '../../world/land.ts';
import { forgetPixels } from '../forget.ts';
import { BIG_WAVES, SMALL_WAVES, waveTexture } from './waves.ts';

/** Seconds in which the sea turns into the waves of another wind. */
const TURNING = 9;
/** Meters of water that lagoons and ponds have at least. */
const LEAST_DEPTH = 1.1;

export class Water {
  readonly uniforms;
  private readonly own: THREE.Texture[];

  constructor(land: Land | null, heights: THREE.Texture | null) {
    const plain = (rgba: number[]) => {
      const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1);
      t.needsUpdate = true;
      return t;
    };
    let sea = plain([120, 255, 200, 0]);
    if (land?.sea) {
      sea = new THREE.DataTexture(land.sea.data, land.sea.width, land.sea.height);
      sea.minFilter = sea.magFilter = THREE.LinearFilter;
      sea.needsUpdate = true;
      forgetPixels(sea);
    }
    const picture = land?.color ? new THREE.Texture(land.color) : plain([90, 95, 80, 255]);
    picture.colorSpace = THREE.SRGBColorSpace;
    picture.flipY = false;
    picture.generateMipmaps = true;
    picture.minFilter = THREE.LinearMipmapLinearFilter;
    picture.needsUpdate = true;
    forgetPixels(picture);
    const big = waveTexture(512, {
      tile: BIG_WAVES,
      longest: 130,
      shortest: 5,
      spread: 5,
      seed: 11,
    });
    const small = waveTexture(512, {
      tile: SMALL_WAVES,
      longest: 11,
      shortest: 0.35,
      spread: 2,
      seed: 29,
    });
    this.own = [sea, picture, big, small];
    this.uniforms = {
      uSea: { value: sea },
      uLandColor: { value: picture },
      uLandHeights: { value: heights },
      uWaveBig: { value: big },
      uWaveSmall: { value: small },
      /** Direction in which the wind blows (east, south), and its speed. */
      uWind: { value: new THREE.Vector4(0.87, 0.5, 0, 0) },
      /** The wind before, while its waves still run: direction, and what is left of them. */
      uWindOld: { value: new THREE.Vector3(0.87, 0.5, 0) },
      /** Whitecaps, surf. */
      uFoam: { value: new THREE.Vector2() },
      /** Light that comes back out of deep water, in the ocean and in the Bay. */
      uOceanTint: { value: new THREE.Vector3(0.0055, 0.024, 0.038) },
      uBayTint: { value: new THREE.Vector3(0.029, 0.048, 0.04) },
      /** One meter on the ground as share of the region map; zero without a map. */
      uLandMeter: { value: new THREE.Vector2() },
    };
    this.setWind(0.87, 0.5, 7.5, Infinity);
  }

  /**
   * Where the wind goes, any length, and its speed in m/s. Waves cannot turn: those of a new direction grow
   * while the old ones die out. Below 4 m/s there are no whitecaps; at 11 m/s they are everywhere.
   */
  setWind(east: number, south: number, speed: number, dt: number): void {
    const now = this.uniforms.uWind.value;
    const old = this.uniforms.uWindOld.value;
    const size = Math.hypot(east, south);
    old.z = Math.max(0, old.z - dt / TURNING);
    if (size > 1e-3 && old.z === 0) {
      const [x, y] = [east / size, south / size];
      // Less than three degrees cannot be seen.
      if (x * now.x + y * now.y < 0.9986) {
        old.set(now.x, now.y, dt === Infinity ? 0 : 1);
        now.x = x;
        now.y = y;
      }
    }
    now.z = speed;
    this.uniforms.uFoam.value.set(Math.max(0, Math.min(1, (speed - 4) / 7)), 0.7 + speed * 0.075);
  }

  dispose(): void {
    for (const t of this.own) t.dispose();
  }
}

export const GLSL_WATER = /* glsl */ `
uniform sampler2D uSea;
uniform sampler2D uLandColor;
uniform highp sampler2D uLandHeights;
uniform sampler2D uWaveBig;
uniform sampler2D uWaveSmall;
uniform vec4 uWind;
uniform vec3 uWindOld;
uniform vec2 uFoam;
uniform vec3 uOceanTint;
uniform vec3 uBayTint;
uniform vec2 uLandMeter;

/** What a flat ray over the water meets on the land: color, and how much of the ray is stopped. */
vec4 mirroredLand(vec3 ray, vec2 land, float level, vec3 lightFlat) {
  float best = 0.0;
  float at = 0.0;
  float t = 70.0;
  for (int k = 0; k < 7; k++) {
    vec2 q = land + ray.xz * t * uLandMeter;
    float ground = textureLod(uLandHeights, q, max(0.0, log2(t * 0.004))).r + ${LAND_LOW.toFixed(1)};
    float over = ground - level - ray.y * t;
    float stop = smoothstep(0.0, 6.0 + t * 0.012, over);
    if (stop > best) { best = stop; at = t; }
    t *= 2.0;
  }
  if (best <= 0.0) return vec4(0.0);
  vec3 c = fromPhoto(textureLod(uLandColor, land + ray.xz * at * uLandMeter, 1.0).rgb) * lightFlat;
  float air = exp(-at / 22000.0);
  vec3 far = skyColor(normalize(vec3(ray.x, 0.04, ray.z)));
  return vec4(mix(far, c, air), best);
}

/**
 * Lamps of the towns in the mirror: each wave sends the eye along its own ray, and the ray gathers the lamps that it
 * passes at their height. spread is how far the slopes within a pixel scatter it.
 */
vec3 mirroredLamps(vec3 ray, vec2 land, float level, float spread) {
  if (uLampPower <= 0.0 || ray.y > 0.32) return vec3(0.0);
  vec2 way = normalize(ray.xz);
  float rise = ray.y / max(length(ray.xz), 0.1);
  vec3 sum = vec3(0.0);
  float left = 1.0;
  // Looks at the same distances from everywhere would show copies of the map: each wave begins with another one.
  float ripple = texture(uNoise, vGround * 0.23 + uTime * vec2(0.031, 0.022)).z - 0.5;
  // Far away only longer waves can still be told apart.
  ripple += texture(uNoise, vGround.yx * 0.029 - uTime * vec2(0.005, 0.007)).x - 0.5;
  float t = 46.0 * pow(1.75, clamp(ripple * 2.0 + 0.5, 0.0, 1.0));
  for (int k = 0; k < 9; k++) {
    // Too high above all lamps by now.
    if (rise * t > 60.0 + 260.0 * spread + t * (spread * 2.0 + 0.03)) break;
    vec2 q = (vPos.xz + way * t - uLampAt.zw) / uLampSize.y;
    if (max(abs(q.x), abs(q.y)) > 0.49) break;
    vec3 e = textureLod(uLampMap, vec3(q + 0.5, uLampLayer.y), 0.0).rgb;
    float bright = max(e.r, e.g);
    if (bright > 0.004) {
      float ground = textureLod(uLandHeights, land + way * t * uLandMeter, max(0.0, log2(t * 0.004))).r + ${LAND_LOW.toFixed(1)};
      // Lamps over the water hang on bridges, much higher than this.
      e *= smoothstep(0.4, 1.6, ground);
      bright = max(e.r, e.g);
      // How far above or below the lamps the ray goes by, against how blurred it is there.
      float off = rise * t + level - ground - 9.0;
      float wide = 7.0 + t * (0.012 + spread * 0.9);
      sum += left * e * exp(-off * off / (wide * wide)) * 9.0 / wide;
      // Houses of the first rows hide those behind.
      left *= exp(-bright * 2.2);
    }
    t *= 1.75;
  }
  // Many lamps side by side do not get brighter than a lamp.
  sum *= 13.0;
  return sum * uLampPower / (1.0 + 1.9 * max(sum.r, sum.g));
}

/** Clouds in the mirror: one look at the middle of their layer. */
vec4 mirroredCloud(vec3 ray) {
  if (ray.y < 0.04 || uCloudBox.x <= 0.0) return vec4(0.0);
  vec3 w = vPos + uCloudShift;
  float up = mix(uCloudBox.y, uCloudBox.z, 0.3) - w.y;
  float way = up / ray.y;
  vec4 v = textureLod(uCloudA, vec3((w.xz + ray.xz * way) * uCloudBox.x, 0.3), 1.0);
  float thick = smoothstep(0.08, 0.45, v.r) * exp(-way / 26000.0) * step(0.0, up);
  return vec4(uSunColor * v.g * 0.20 + uAmbientUp * 0.45, thick);
}

struct Waves {
  vec2 slope;
  /** What the pixel cannot show of them makes the surface rough instead. */
  float rough;
  /** Height of the long waves, and where they and the short ones stand up steeply. */
  float crest;
  float steep;
};

/** Waves that a wind has made. at are meters on the ground; big and small are how steep they are. */
Waves wavesOf(vec2 wind, vec2 at, float big, float small) {
  mat2 turn = mat2(wind.x, -wind.y, wind.y, wind.x);
  const mat2 side = mat2(0.94, 0.34, -0.34, 0.94);
  vec2 q = turn * at;
  const float B = ${(1 / BIG_WAVES).toFixed(7)};
  const float S = ${(1 / SMALL_WAVES).toFixed(7)};
  vec4 b1 = texture(uWaveBig, q * B - vec2(uTime * 9.5 * B, 0.0));
  vec4 b2 = texture(uWaveBig, side * q * B * 1.73 - vec2(uTime * 7.0 * B * 1.73, 0.37));
  vec4 s1 = texture(uWaveSmall, q * S - vec2(uTime * 2.9 * S, 0.0));
  vec4 s2 = texture(uWaveSmall, q * side * S * 2.9 - vec2(uTime * 1.7 * S * 2.9, 0.61));
  vec2 slope = (b1.xy + b2.xy * side * 0.7) * big * 0.82 + (s1.xy + side * s2.xy * 0.8) * small * 0.78;
  Waves w;
  w.slope = slope * turn;
  w.rough = big * big * 0.67 * (max(0.0, b1.w - dot(b1.xy, b1.xy)) + 0.49 * max(0.0, b2.w - dot(b2.xy, b2.xy)))
    + small * small * 0.61 * (max(0.0, s1.w - dot(s1.xy, s1.xy)) + 0.64 * max(0.0, s2.w - dot(s2.xy, s2.xy)));
  w.crest = (b1.z + b2.z * 0.7) * 0.5;
  // Whitecaps are short, wide across the wind, and sit on the crests.
  float torn = texture(uNoise, q * vec2(0.115, 0.042) - vec2(uTime * 0.35, 0.0)).z;
  w.steep = s1.z * 0.35 + w.crest * 0.75 + (torn - 0.5) * 3.4;
  return w;
}

/**
 * The surface of the water. at are meters on the ground, land the
 * place on the region map, level the height of the water, share how much of the cell is water, sun and open the light that arrives.
 */
vec3 water(vec3 dir, float dist, vec2 at, vec2 land, float level, float share, float sun, float open, vec4 slow) {
  vec4 sea = texture(uSea, land);
  vec2 inside = smoothstep(vec2(0.0), vec2(0.01), min(land, 1.0 - land));
  sea = mix(vec4(0.8, 1.0, 1.0, 1.0), sea, inside.x * inside.y);
  float depth = sea.r * sea.r * 100.0;
  float shore = sea.g * sea.g * 2000.0;
  float open2 = sea.b * sea.b;
  float ocean = clamp(max(sea.a, (sea.b - 0.80) * 4.0), 0.0, 1.0);

  // Steepness of the waves: long ones need a long way over open water, short ones hardly any.
  float gust = 0.65 + 0.7 * slow.x;
  float big = (0.0135 * uWind.z * open2 + 0.022 * sea.a) * mix(0.8, 1.2, slow.y);
  float small = (0.028 + 0.0195 * uWind.z) * mix(0.35, 1.0, sea.b) * gust;

  Waves w = wavesOf(uWind.xy, at, big, small);
  if (uWindOld.z > 0.0) {
    // Two seas at once: strengths whose squares add up to one keep it as rough as each of them.
    Waves o = wavesOf(uWindOld.xy, at, big, small);
    float t = uWindOld.z * uWindOld.z * (3.0 - 2.0 * uWindOld.z);
    vec2 k = sqrt(vec2(1.0 - t, t));
    w.slope = k.x * w.slope + k.y * o.slope;
    w.rough = mix(w.rough, o.rough, t);
    w.crest = k.x * w.crest + k.y * o.crest;
    w.steep = k.x * w.steep + k.y * o.steep;
  }
  vec2 slope = w.slope;
  float rough = 0.0006 + w.rough;
  float sigma = sqrt(rough);

  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  float facing = dot(n, -dir);
  // Sides of waves that turn away from the eye are hidden behind others.
  if (facing < 0.03) {
    n = normalize(n - dir * (0.03 - facing));
    facing = 0.03;
  }
  float mirror = 0.02 + 0.98 * pow(1.0 - facing, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));

  // Light that falls on level ground.
  vec3 flatLight = uSunColor * max(uSunDir.y, 0.0) * sun + ambient(vec3(0.0, 1.0, 0.0)) * open;

  vec3 ray = reflect(dir, n);
  ray.y = abs(ray.y) + sigma * 0.45 * (1.0 - facing);
  ray = normalize(ray);
  vec3 image = skyColor(ray);
  vec4 cloud = mirroredCloud(ray);
  image = mix(image, cloud.rgb, cloud.a);
  if (ray.y < 0.42 && uLandMeter.x > 0.0) {
    vec4 hill = mirroredLand(ray, land, level, flatLight * 0.55);
    image = mix(image, hill.rgb, hill.a);
  }
  image += mirroredLamps(ray, land, level, sigma);

  // Lagoons, canals and ponds are deeper than the map of the sea floor knows, except at their edge.
  depth = max(depth, ${LEAST_DEPTH.toFixed(2)} * (1.0 - ocean) * smoothstep(0.3, 0.75, share));
  // Into the water and back: red goes first, and in the Bay mud takes the rest.
  vec3 lost = mix(vec3(0.95, 0.60, 0.75), vec3(0.34, 0.085, 0.07), ocean);
  // Surf stirs up the sand: close to the open shore the water is cloudy.
  float stirred = ocean * exp(-depth / 7.0);
  lost += stirred * vec3(0.55, 0.42, 0.45);
  float bent = sqrt(1.0 - (1.0 - facing * facing) * 0.56);
  vec3 through = exp(-lost * depth * (1.0 + 1.0 / bent));
  vec3 ground = mix(vec3(0.155, 0.125, 0.080), vec3(0.27, 0.225, 0.15), ocean) * (0.85 + 0.3 * slow.y);
  vec3 tint = mix(uBayTint, uOceanTint, ocean) * (0.8 + 0.4 * slow.x);
  tint = mix(tint, vec3(0.060, 0.074, 0.058), 0.8 * stirred);
  vec3 body = mix(tint, ground, through);
  // Thin crests let light through.
  body += tint * max(0.0, w.crest) * big * 7.0;

  // The sun, spread over all slopes that a pixel holds.
  vec3 halfway = normalize(uSunDir - dir);
  vec2 need = -halfway.xz / max(halfway.y, 0.05) - slope;
  float glint = exp(-dot(need, need) / (2.0 * rough)) / (6.2832 * rough)
    / (4.0 * pow(max(halfway.y, 0.05), 4.0) * max(facing, 0.12));
  float bounce = 0.02 + 0.98 * pow(1.0 - max(dot(-dir, halfway), 0.0), 5.0);

  // Eyes and film take only so much of it.
  float glitter = glint * bounce;
  glitter = glitter / (1.0 + glitter / mix(0.35, 0.9, slow.x));

  // Foam: on the crests in strong wind, in lines that run to the shore, and at its very edge.
  float froth = texture(uNoise, at * 0.31).x * 0.55 + texture(uNoise, at * 0.071 + 0.3).y * 0.45;
  float close = 1.0 - smoothstep(700.0, 4000.0, dist);
  float steep = w.steep + (slow.x - 0.5) * 1.5;
  float caps = smoothstep(1.35, 2.1, steep) * smoothstep(0.34, 0.6, froth) * open2 * uFoam.x;
  caps = mix(0.03 * open2 * uFoam.x, caps, close);
  float wave = fract(shore / 46.0 + uTime * 0.11 + slow.y * 1.4 + slow.z * 0.7);
  float zone = smoothstep(290.0, 120.0, shore + slow.x * 90.0) * smoothstep(0.15, 0.7, sea.a) * uFoam.y;
  float breaker = smoothstep(0.55, 1.0, wave) * smoothstep(0.30, 0.62, froth + wave * 0.25) * zone;
  float edge = smoothstep(0.96, 0.66, share + (froth - 0.5) * 0.3 + 0.05 * sin(uTime * 0.6 + slow.y * 20.0))
    * smoothstep(0.3, 0.55, froth);
  float foam = clamp(caps + breaker + edge * mix(0.03 + 0.12 * open2, 0.9, sea.a) * uFoam.y, 0.0, 1.0);

  vec3 c = mix(body * flatLight, image, mirror) + uSunColor * sun * glitter;
  return mix(c, vec3(0.72) * flatLight, foam * 0.85);
}
`;
