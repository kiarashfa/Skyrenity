import * as THREE from 'three';

/** Where the windows are seen from, in the axes of the shape, m. */
const MIDDLE = [0, 0.3, 2.65] as const;
const [WIDE, TALL] = [320, 128];
/** Heights that the picture covers and the largest distance in it, rad. */
const [LOW, HIGH] = [-0.9, 1.3];
const FAR = 0.5;

/** Direction of a place around the middle of the cabin: around, 0 ahead, and up. */
export function around(x: number, y: number, z: number): [number, number] {
  const [dx, dy, dz] = [x - MIDDLE[0], y - MIDDLE[1], z - MIDDLE[2]];
  return [Math.atan2(dx, -dz), Math.atan2(dy, Math.hypot(dx, dz))];
}

type Segment = [number, number, number, number];

/** Edges that belong to one triangle only are the rims of the panes. */
export function rims(glass: THREE.BufferGeometry): Segment[] {
  const [place, info] = [glass.getAttribute('position'), glass.getAttribute('aInfo')];
  const index = glass.getIndex()!.array;
  const name = (i: number) =>
    [place.getX(i), place.getY(i), place.getZ(i)].map((v) => Math.round(v * 2000)).join();
  const edges = new Map<string, { a: number; b: number; count: number }>();
  for (let t = 0; t < index.length; t += 3) {
    // Kind 1 is the glass of the instruments.
    if (info.getY(index[t]!) > 0.5) continue;
    for (let k = 0; k < 3; k++) {
      const [a, b] = [index[t + k]!, index[t + ((k + 1) % 3)]!];
      const key = [name(a), name(b)].toSorted().join('|');
      const edge = edges.get(key);
      if (edge) edge.count++;
      else edges.set(key, { a, b, count: 1 });
    }
  }
  const at = (i: number) => around(place.getX(i), place.getY(i), place.getZ(i));
  return [...edges.values()]
    .filter((e) => e.count === 1)
    .map(({ a, b }) => [...at(a), ...at(b)] as Segment);
}

/** Distance of a direction to the nearest rim, rad. */
export function toRim(segments: Segment[], a: number, e: number): number {
  let best = FAR * FAR;
  for (const [a0, e0, a1, e1] of segments) {
    const turn = 2 * Math.PI;
    const x0 = a0 - a - turn * Math.round((a0 - a) / turn);
    const x1 = x0 + (a1 - a0 - turn * Math.round((a1 - a0) / turn));
    const [y0, y1] = [e0 - e, e1 - e];
    const [dx, dy] = [x1 - x0, y1 - y0];
    const t = Math.max(0, Math.min(1, -(x0 * dx + y0 * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, (x0 + dx * t) ** 2 + (y0 + dy * t) ** 2);
  }
  return Math.sqrt(best);
}

/** Draws once how far every direction is from the frame of its window. */
export function drawFrames(glass: THREE.BufferGeometry): THREE.DataTexture {
  const segments = rims(glass);
  const data = new Uint8Array(WIDE * TALL);
  for (let j = 0; j < TALL; j++) {
    for (let i = 0; i < WIDE; i++) {
      const a = ((i + 0.5) / WIDE) * 2 * Math.PI - Math.PI;
      const e = LOW + ((j + 0.5) / TALL) * (HIGH - LOW);
      data[j * WIDE + i] = Math.round((toRim(segments, a, e) / FAR) * 255);
    }
  }
  const t = new THREE.DataTexture(data, WIDE, TALL, THREE.RedFormat);
  t.wrapS = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const f = (v: number) => v.toFixed(4);

export const GLSL_FRAMES = /* glsl */ `
uniform sampler2D uFrames;
/** Around, up, and the distance to the frame of the window, rad. */
vec3 inWindow(vec3 p) {
  vec3 d = p - vec3(${MIDDLE.map(f).join(', ')});
  vec2 at = vec2(atan(d.x, -d.z), atan(d.y, length(d.xz)));
  vec2 uv = vec2(at.x / ${f(2 * Math.PI)} + 0.5, (at.y - ${f(LOW)}) / ${f(HIGH - LOW)});
  return vec3(at, textureLod(uFrames, uv, 0.0).r * ${f(FAR)});
}
`;
