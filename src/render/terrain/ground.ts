import * as THREE from 'three';
import { type Files, getData } from '../../platform/data.ts';
import { forgetPixels } from '../forget.ts';
import type { GroundJob, GroundLevels } from '../../world/ground-worker.ts';

const COUNT = 8;
/** Edge length on which every material and its turned copy fit in whole numbers, m. */
export const GROUND_REPEAT = 67_320;

/** Scanned materials as two stacks of pictures, see scripts/pipeline/materials.py. */
export interface GroundScans {
  color: THREE.Texture;
  slope: THREE.Texture;
  /** One over the edge length of each material, 1/m. */
  scale: number[];
  /** Average color of each material, linear. */
  own: THREE.Vector3[];
}

interface Index {
  size: number;
  materials: { name: string; meters: number; color: [number, number, number] }[];
}

/** Without both kinds of packed textures the chip gets plain pixels, four times as large. */
export function canPackGround(gl: WebGL2RenderingContext): boolean {
  return (
    gl.getExtension('WEBGL_compressed_texture_s3tc') !== null &&
    gl.getExtension('EXT_texture_compression_rgtc') !== null
  );
}

function stack(levels: Uint8Array<ArrayBuffer>[], size: number, packed: false | number) {
  const mips = levels.map((data, k) => ({ data, width: size >> k, height: size >> k }));
  let t: THREE.Texture;
  if (packed) {
    t = new THREE.CompressedArrayTexture(
      mips,
      size,
      size,
      COUNT,
      packed as THREE.CompressedPixelFormat,
      THREE.UnsignedByteType,
    );
  } else {
    t = new THREE.DataArrayTexture(levels[0]!, size, size, COUNT);
    t.format = THREE.RGBAFormat;
    t.generateMipmaps = true;
  }
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return forgetPixels(t);
}

export async function loadGround(files: Files, packed: boolean): Promise<GroundScans> {
  const reply = await getData(files('index.json'));
  const { size, materials } = (await reply.json()) as Index;
  const worker = new Worker(new URL('../../world/ground-worker.ts', import.meta.url), {
    type: 'module',
  });
  // The worker ends with its answer, so the page loads for it: nothing is cut off on the way.
  const [color, surface] = await Promise.all(
    ['color.webp', 'surface.webp'].map(async (n) => (await getData(files(n))).blob()),
  );
  const job: GroundJob = {
    color: color!,
    surface: surface!,
    size,
    count: COUNT,
    packed,
  };
  const levels = await new Promise<GroundLevels>((ok, no) => {
    worker.onmessage = (e: MessageEvent<GroundLevels | { error: string }>) =>
      'error' in e.data ? no(new Error(e.data.error)) : ok(e.data);
    worker.onerror = (e) => no(new Error(e.message));
    worker.postMessage(job);
  }).finally(() => worker.terminate());
  return {
    color: stack(levels.color, size, packed && THREE.RGBA_S3TC_DXT5_Format),
    slope: stack(levels.slope, size, packed && THREE.RED_GREEN_RGTC2_Format),
    scale: materials.map((m) => 1 / m.meters),
    own: materials.map((m) => new THREE.Vector3(...m.color)),
  };
}

export function groundUniforms(scans: GroundScans, kinds: THREE.Texture) {
  return {
    uKinds: { value: kinds },
    uScanColor: { value: scans.color },
    uScanSlope: { value: scans.slope },
    uScanScale: { value: scans.scale },
    uScanOwn: { value: scans.own },
    /** Light of the air in the aerial pictures, brightness, contrast, strength of color. */
    uPhotoLook: { value: new THREE.Vector4(0.01, 0.56, 1.08, 1.08) },
  };
}

/** Brings an aerial picture back to the color of the surface itself. */
export const GLSL_PHOTO = /* glsl */ `
uniform vec4 uPhotoLook;
vec3 fromPhoto(vec3 p) {
  // Air between camera and ground adds a blue veil.
  p = max(p - uPhotoLook.x * vec3(0.7, 1.0, 1.6), 0.0005);
  float l = dot(p, vec3(0.2126, 0.7152, 0.0722));
  vec3 c = mix(vec3(l), p, uPhotoLook.w);
  return max(c, 0.0) * uPhotoLook.y * pow(l, uPhotoLook.z - 1.0);
}
`;

/** Color of the pavement without its details, from the picture of its tone. */
export const GLSL_PAVEMENT = /* glsl */ `
/** cement tells concrete from asphalt. The picture is blurred and holds shadows and haze: only a little of it stays. */
vec3 pavement(vec3 tone, float pale, out float cement) {
  // The same step from picture to surface color as for the aerial picture.
  vec3 own = fromPhoto(tone);
  float bright = dot(own, vec3(0.2126, 0.7152, 0.0722));
  cement = smoothstep(0.19, 0.225, bright - pale);
  vec3 even = mix(vec3(0.128, 0.127, 0.126), vec3(0.252, 0.243, 0.226), cement);
  return mix(even, own * mix(1.0, dot(even, vec3(0.2126, 0.7152, 0.0722)) / max(bright, 0.02), 0.5), 0.34);
}
/** Share of the fine lines at a place of the airport: 1 close by. */
float fineLines(vec2 p, vec4 lines) {
  vec2 far = abs(p - lines.xy) / max(lines.z, 1.0);
  return lines.z > 0.0 ? 1.0 - smoothstep(0.8, 0.95, max(far.x, far.y)) : 0.0;
}
`;

export const GLSL_GROUND = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uKinds;
uniform sampler2DArray uScanColor;
uniform sampler2DArray uScanSlope;
uniform float uScanScale[${COUNT}];
uniform vec3 uScanOwn[${COUNT}];

struct Scan { vec3 ratio; vec2 tilt; float rise; };

/** One material: the scan itself and a turned, larger copy that hides its repetition. */
Scan scan(int k, vec2 at, vec2 atX, vec2 atY) {
  float s = uScanScale[k];
  const mat2 turn = mat2(0.6, 0.8, -0.8, 0.6);
  vec3 near = vec3(at * s, float(k));
  vec4 a = textureGrad(uScanColor, near, atX * s, atY * s);
  float w = s * 0.2;
  vec3 c = textureGrad(uScanColor, vec3(turn * at * w, float(k)), turn * atX * w, turn * atY * w).rgb;
  Scan r;
  r.ratio = a.rgb * a.rgb * 4.0 * mix(vec3(1.0), c * c * 4.0, 0.75);
  // Pictures run south, slopes count north.
  r.tilt = textureGrad(uScanSlope, near, atX * s, atY * s).xy * 2.0 - 1.0;
  r.rise = a.a;
  return r;
}

/**
 * Puts scanned ground over the color of the aerial picture. height is above the sea, steep the slope
 * of the land, noise three slow values around one half, beside whether painted pavement is near.
 * Changes color and tilt.
 */
void scannedGround(inout vec3 color, inout vec2 tilt, vec3 uvLayer, vec2 at, vec2 atX, vec2 atY,
  float dist, float height, float steep, vec3 noise, float paved, float beside) {
  float fade = (1.0 - smoothstep(500.0, 1500.0, dist)) * (1.0 - paved);
  if (fade <= 0.0) return;
  // The map is coarse: borders wander by a cell, so that they do not look like one.
  vec4 k = texture(uKinds, vec3(uvLayer.xy + (noise.xy - 0.5) * 0.03, uvLayer.z));
  float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float most = max(color.r, max(color.g, color.b));
  float gray = 1.0 - smoothstep(0.12, 0.32, (most - min(color.r, min(color.g, color.b))) / max(most, 0.01));
  // In the shadows of a town the color of the picture says little about the ground.
  gray = max(gray, (1.0 - smoothstep(0.02, 0.05, light)) * smoothstep(0.35, 0.7, k.b));
  float shore = 1.0 - smoothstep(4.0, 14.0, height);
  float cliff = smoothstep(0.62, 0.82, steep);
  float w[${COUNT}];
  // Beside runways the coarse map mixes pavement into the grass.
  float man = k.b * mix(0.75, 1.0, gray) * (1.0 - 0.9 * beside);
  w[1] = k.r * (1.0 - k.g);
  w[2] = k.g;
  w[5] = cliff * 2.0;
  w[4] = k.a * shore * 1.4;
  w[3] = k.a * (1.0 - shore) + smoothstep(0.55, 0.8, noise.z) * 0.5 * (1.0 - man);
  w[6] = man * (1.0 - smoothstep(0.10, 0.20, light)) * 1.3;
  w[7] = man * smoothstep(0.10, 0.20, light) * 1.3;
  w[0] = max(0.0, 1.0 - k.r - k.g - man - k.a) + 0.05;
  int first = 0;
  int second = 1;
  if (w[1] > w[0]) { first = 1; second = 0; }
  for (int n = 2; n < ${COUNT}; n++) {
    if (w[n] > w[first]) { second = first; first = n; }
    else if (w[n] > w[second]) second = n;
  }
  Scan a = scan(first, at, atX, atY);
  vec3 own = uScanOwn[first];
  float lead = w[first] / (w[first] + w[second]);
  if (lead < 0.8) {
    Scan b = scan(second, at, atX, atY);
    // Where two meet, the higher parts of either stay visible.
    float m = smoothstep(-0.18, 0.18, (lead - 0.5) * 1.6 + (a.rise - b.rise) * 0.5);
    a.ratio = mix(b.ratio, a.ratio, m);
    a.tilt = mix(b.tilt, a.tilt, m);
    a.rise = mix(b.rise, a.rise, m);
    own = mix(uScanOwn[second], own, m);
  }
  // Its own color. Its brightness meets that of the picture halfway: trees and their shadows are
  // dark spots there, and close up the ground between them is not that dark.
  float mine = max(dot(own, vec3(0.2126, 0.7152, 0.0722)), 0.01);
  vec3 hue = own * pow(max(light, 0.004) / mine, 0.45);
  float lift = mix(0.92, 0.55, smoothstep(0.02, 0.09, light));
  // Pavement is smoother than any wild ground.
  float calm = smoothstep(0.3, 0.75, man);
  vec3 c = mix(color, hue, lift) * pow(max(a.ratio, 0.02), vec3(mix(1.35, 0.42, calm)));
  a.tilt *= 1.0 - 0.7 * calm;
  // Farther away the same slopes would repeat side by side, which a low sun shows.
  tilt += a.tilt * 1.4 * fade * (1.0 - smoothstep(50.0, 320.0, dist));
  color = mix(color, max(c, 0.0), fade);
}
`;
