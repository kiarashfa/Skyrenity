import * as THREE from 'three';

const SIZE = 1024;
/** Edge length on the ground, m. */
export const GRIT_METERS = 9;

/** Asphalt within a few steps: small stones in tar. Repeats without a seam; its middle value is one half. */
export function gritTexture(anisotropy: number): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE);
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const wrap = SIZE - 1;

  // Every pixel is a grain; stones of two or three pixels lie among them.
  const stone = new Float32Array(SIZE * SIZE);
  for (let k = 0; k < stone.length; k++) stone[k] = (random() - 0.5) * 0.5;
  for (let n = 0; n < 90_000; n++) {
    const [x, y, r] = [random() * SIZE, random() * SIZE, 0.8 + random() * 1.3];
    // Most stones are gray, some are light.
    const light = random() < 0.2 ? 0.25 + random() * 0.5 : (random() - 0.55) * 0.5;
    for (let j = Math.floor(y - r); j <= y + r; j++) {
      for (let i = Math.floor(x - r); i <= x + r; i++) {
        if ((i - x) ** 2 + (j - y) ** 2 <= r * r) {
          const k = (j & wrap) * SIZE + (i & wrap);
          stone[k] = stone[k]! * 0.3 + light;
        }
      }
    }
  }

  const middle = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;
  const ms = middle(stone);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(127.5 + v * 127.5)));
  for (let k = 0; k < stone.length; k++) {
    data[k] = byte(stone[k]! - ms);
  }
  const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
