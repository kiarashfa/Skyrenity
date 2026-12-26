import * as THREE from 'three';

const SIZE = 512;

/**
 * Close-up structure of the cabin's materials as heights, repeating without a seam. Red: wrinkled
 * paint. Green: grain of leather and vinyl. Blue: woven cloth. Alpha: scratches and smudges.
 */
export function grainTexture(anisotropy: number): THREE.DataTexture {
  let seed = 11;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const wrap = SIZE - 1;

  /** Distance to the nearest and the second nearest of many scattered points. */
  const cells = (across: number): { near: Float32Array; second: Float32Array } => {
    const points = Float32Array.from({ length: across * across * 2 }, random);
    const near = new Float32Array(SIZE * SIZE);
    const second = new Float32Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const [u, v] = [(x / SIZE) * across, (y / SIZE) * across];
        const [cu, cv] = [Math.floor(u), Math.floor(v)];
        let [a, b] = [9, 9];
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const k = ((cv + j + across) % across) * across + ((cu + i + across) % across);
            const d = Math.hypot(cu + i + points[2 * k]! - u, cv + j + points[2 * k + 1]! - v);
            if (d < a) [a, b] = [d, a];
            else if (d < b) b = d;
          }
        }
        near[y * SIZE + x] = a;
        second[y * SIZE + x] = b;
      }
    }
    return { near, second };
  };

  const coarse = cells(46);
  const fine = cells(90);
  const hide = cells(38);
  const marks = new Float32Array(SIZE * SIZE);
  // Scratches: many short, a few long, most of them faint.
  for (let n = 0; n < 240; n++) {
    let [x, y] = [random() * SIZE, random() * SIZE];
    let way = random() * Math.PI * 2;
    const long = 10 + random() ** 4 * 260;
    const strong = 0.12 + random() ** 3 * 0.88;
    const bend = (random() - 0.5) * 0.012;
    for (let s = 0; s < long; s++) {
      const k = (Math.floor(y) & wrap) * SIZE + (Math.floor(x) & wrap);
      marks[k] = Math.max(marks[k]!, strong * Math.sin((Math.PI * s) / long));
      x += Math.cos(way);
      y += Math.sin(way);
      way += bend;
    }
  }

  const data = new Uint8Array(SIZE * SIZE * 4);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const k = y * SIZE + x;
      const wrinkle = (coarse.second[k]! - coarse.near[k]!) * 0.75 + fine.near[k]! * 0.4;
      // Leather: round islands with folds between them.
      const fold = Math.min(1, (hide.second[k]! - hide.near[k]!) * 3.2);
      const leather = 0.8 * fold * (2 - fold) + 0.25 * (1 - fine.near[k]!);
      // Cloth: threads that pass over and under each other.
      const [u, v] = [(x / SIZE) * 64, (y / SIZE) * 64];
      const over = (Math.floor(u) + Math.floor(v)) % 2 === 0;
      const across = Math.sin(Math.PI * (u % 1));
      const along = Math.sin(Math.PI * (v % 1));
      const weave = (over ? across * (0.6 + 0.4 * along) : along * (0.6 + 0.4 * across)) * 0.8;
      data[4 * k] = byte(wrinkle);
      data[4 * k + 1] = byte(leather);
      data[4 * k + 2] = byte(weave + random() * 0.2);
      data[4 * k + 3] = byte(marks[k]!);
    }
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
