import * as THREE from 'three';

/** Dark plains of the moon as ovals: longitude east, latitude north, half width, half height (degrees), depth. */
const PLAINS = [
  [-16, 33, 19, 17, 1],
  [18, 27, 11, 10, 1],
  [31, 8, 13, 12, 1],
  [59, 17, 7, 6, 1],
  [52, -4, 9, 12, 0.9],
  [35, -15, 6, 6, 0.85],
  [-17, -21, 12, 10, 0.8],
  [-39, -24, 7, 7, 0.95],
  [-57, 18, 15, 24, 0.85],
  [-23, -10, 13, 8, 0.8],
  [-31, 7, 12, 9, 0.7],
  [3, 13, 6, 4, 0.7],
  [0, 56, 40, 4, 0.6],
  [-3, 3, 6, 4, 0.6],
] as const;
/** Young craters with bright rays: longitude, latitude, reach of the rays (degrees). */
const RAYS = [
  [-11, -43, 34],
  [-20, 10, 13],
  [-38, 8, 9],
  [-47, 24, 6],
  [61, -9, 9],
] as const;

/** Brightness of the side of the moon that we see, as a small picture with north up. */
export function moonFace(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size);
  const deg = Math.PI / 180;
  // Seen from the northern half of the earth, the moon's east is on the right.
  const at = (lon: number, lat: number) => [
    Math.cos(lat * deg) * Math.sin(lon * deg),
    Math.sin(lat * deg),
    Math.cos(lat * deg) * Math.cos(lon * deg),
  ];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) / size) * 2 - 1;
      const y = ((j + 0.5) / size) * 2 - 1;
      const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
      const lat = Math.asin(Math.max(-1, Math.min(1, y))) / deg;
      const lon = Math.atan2(x, z) / deg;
      const wobble =
        0.13 * Math.sin(lon * 0.31 + lat * 0.17) + 0.1 * Math.sin(lat * 0.43 - lon * 0.23);
      let plain = 0;
      for (const [a, b, w, h, deep] of PLAINS) {
        const d = Math.hypot(((lon - a) * Math.cos(lat * deg)) / w, (lat - b) / h) + wobble;
        plain = Math.max(plain, deep * Math.max(0, Math.min(1, (1.15 - d) / 0.35)));
      }
      let ray = 0;
      for (const [a, b, reach] of RAYS) {
        const c = at(a, b);
        const way = Math.acos(Math.min(1, x * c[0]! + y * c[1]! + z * c[2]!)) / deg;
        ray = Math.max(ray, Math.max(0, 1 - way / reach) ** 2);
      }
      const v = 0.9 - 0.42 * plain + 0.2 * ray * (1 - 0.4 * plain);
      data[j * size + i] = Math.round(255 * Math.min(1, v));
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
