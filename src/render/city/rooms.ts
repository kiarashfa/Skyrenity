import * as THREE from 'three';

/** Rooms along each edge of the table; it repeats. */
export const ROOMS = 256;

/**
 * Four numbers by chance for each room: whether it is lit, the tone of its light, how bright it is, and one more.
 * The smaller copies hold averages. A pixel that sees many rooms reads how many of just these are lit, so towers
 * neither flicker from afar nor turn into even gray.
 */
export function roomTable(): THREE.DataTexture {
  const data = new Uint8Array(ROOMS * ROOMS * 4);
  let seed = 11;
  for (let k = 0; k < data.length; k++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[k] = seed >>> 24;
  }
  const t = new THREE.DataTexture(data, ROOMS, ROOMS);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export const GLSL_ROOMS = /* glsl */ `
uniform sampler2D uRooms;
/** Rooms at a place, given in rooms. px is how many of them a pixel holds; many is 0 where each is seen alone. */
vec4 roomsAt(vec2 at, vec2 px, out float many) {
  float most = max(px.x, px.y);
  many = smoothstep(0.35, 1.1, most);
  vec2 uv = mix(floor(at) + 0.5, at, many) / ${ROOMS}.0;
  return textureLod(uRooms, uv, many > 0.0 ? max(log2(most), 0.0) : 0.0);
}
/** Share of these rooms that is lit, when "want" of all are. An average of n numbers strays from 0.5 as far as n rooms do. */
float litShare(float r, float want, float many) {
  float spread = sqrt(12.0 * want * (1.0 - want));
  return mix(step(r, want), clamp(want + (0.5 - r) * spread, 0.0, 1.0), many);
}
`;
