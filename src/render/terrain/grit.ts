import * as THREE from 'three';

const SIZE = 1024;
/** Edge length on the ground, m. */
export const GRIT_METERS = 9;

/**
 * What the ground looks like within a few steps, repeating without a seam. Red: asphalt, small
 * stones in tar with a few cracks of sand. Green: grass, many single blades over dark soil. Blue and
 * alpha: which way the blades lean, for the light. The middle value of each channel is one half.
 */
export function gritTexture(anisotropy: number): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const wrap = SIZE - 1;

  // Asphalt: every pixel is a grain; stones of two or three pixels lie among them.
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

  // Grass: blades of 5 to 14 cm, drawn from the root to the lighter tip, later ones on top.
  const grass = new Float32Array(SIZE * SIZE).fill(-0.55);
  const lean = new Float32Array(SIZE * SIZE * 2);
  const perMeter = SIZE / GRIT_METERS;
  for (let n = 0; n < 110_000; n++) {
    let [x, y] = [random() * SIZE, random() * SIZE];
    const way = random() * 6.283;
    const long = (0.05 + random() * 0.09) * perMeter;
    const [dx, dy] = [Math.cos(way), Math.sin(way)];
    const shade = (random() - 0.5) * 0.7;
    for (let s = 0; s < long; s++) {
      const k = (Math.floor(y) & wrap) * SIZE + (Math.floor(x) & wrap);
      grass[k] = shade - 0.35 + (0.75 * s) / long;
      lean[2 * k] = dx;
      lean[2 * k + 1] = dy;
      x += dx;
      y += dy;
    }
  }

  const middle = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;
  const [ms, mg] = [middle(stone), middle(grass)];
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(127.5 + v * 127.5)));
  for (let k = 0; k < stone.length; k++) {
    data[4 * k] = byte(stone[k]! - ms);
    data[4 * k + 1] = byte(grass[k]! - mg);
    data[4 * k + 2] = byte(lean[2 * k]! * 0.8);
    data[4 * k + 3] = byte(lean[2 * k + 1]! * 0.8);
  }
  const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
