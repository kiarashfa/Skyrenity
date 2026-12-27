import * as THREE from 'three';
import { forgetPixels } from '../forget.ts';

const SIZE = 256;
/** Kinds of buildings in the order of scripts/pipeline/city.py. */
const STYLES = 8;

/** Draws boxes in meters from the lower left corner of a facade. */
class Pen {
  constructor(
    private readonly c: OffscreenCanvasRenderingContext2D,
    readonly wide: number,
    readonly high: number,
  ) {}

  /** Light: 1 is the wall's own brightness. */
  box(x: number, y: number, w: number, h: number, light: number): void {
    const v = Math.round(Math.max(0, Math.min(255, light * 128)));
    this.c.fillStyle = `rgb(${v} ${v} ${v})`;
    const [sx, sy] = [SIZE / this.wide, SIZE / this.high];
    this.c.fillRect(x * sx, SIZE - (y + h) * sy, w * sx, h * sy);
  }
}

/** Two pictures of the same facade: how bright the wall is, and where there is glass (2 is all glass). */
type Draw = (wall: Pen, glass: Pen) => void;

/** A window with frame, sill, bars and the shadow of its lintel. */
function pane(p: Pen, g: Pen, x: number, y: number, w: number, h: number, bars = 0): void {
  p.box(x - 0.1, y - 0.12, w + 0.2, h + 0.24, 1.3);
  p.box(x - 0.16, y - 0.24, w + 0.32, 0.12, 0.62);
  p.box(x, y, w, h, 0.8);
  g.box(x, y, w, h, 2);
  p.box(x, y + h - 0.16, w, 0.16, 0.25);
  for (let k = 1; k <= bars; k++) {
    const at = x + (w * k) / (bars + 1) - 0.035;
    p.box(at, y, 0.07, h, 1.25);
    g.box(at, y, 0.07, h, 0);
  }
  p.box(x, y + h * 0.5 - 0.035, w, 0.07, 1.2);
  g.box(x, y + h * 0.5 - 0.035, w, 0.07, 0);
}

const boards = (p: Pen, step: number, light = 0.9): void => {
  for (let y = 0; y < p.high; y += step) p.box(0, y, p.wide, step * 0.18, light);
};
const ribs = (p: Pen): void => {
  for (let x = 0; x < p.wide; x += 0.5) p.box(x, 0, 0.16, p.high, 0.86);
};

/** Upper floors, which repeat upward. */
const UPPER: { size: [number, number]; draw: Draw }[] = [
  {
    // House: boards, few windows.
    size: [12, 9],
    draw(p, g) {
      boards(p, 0.28);
      const at: [number, number][] = [
        [1.2, 0.9],
        [7.0, 0.9],
        [4.1, 3.9],
        [9.8, 3.9],
        [1.2, 6.9],
        [7.0, 6.9],
      ];
      for (const [x, y] of at) pane(p, g, x, y, 1.5, 1.3, 1);
    },
  },
  {
    // Houses in a row: bays, tall windows, a band above each floor.
    size: [12, 9.6],
    draw(p, g) {
      boards(p, 0.22, 0.93);
      for (let f = 0; f < 3; f++) {
        const y = f * 3.2;
        p.box(0, y + 2.85, p.wide, 0.22, 1.35);
        p.box(0, y + 2.75, p.wide, 0.1, 0.55);
        for (const x of [0.5, 6.5]) {
          p.box(x, y, 0.12, 2.75, 1.25);
          p.box(x + 3.0, y, 0.12, 2.75, 0.6);
          pane(p, g, x + 0.35, y + 0.75, 0.75, 1.75);
          pane(p, g, x + 1.3, y + 0.75, 0.95, 1.75);
          pane(p, g, x + 2.4, y + 0.75, 0.5, 1.75);
          pane(p, g, x + 4.0, y + 0.85, 0.95, 1.6);
        }
      }
    },
  },
  {
    // Flats: even windows, balconies.
    size: [12.8, 9.3],
    draw(p, g) {
      for (let f = 0; f < 3; f++) {
        const y = f * 3.1;
        p.box(0, y, p.wide, 0.14, 0.82);
        for (let b = 0; b < 4; b++) {
          const x = b * 3.2;
          if (b % 2 === 0) {
            pane(p, g, x + 0.75, y + 0.95, 1.6, 1.35, 1);
            continue;
          }
          pane(p, g, x + 0.5, y + 0.15, 1.9, 2.2, 1);
          p.box(x + 0.25, y, 2.5, 0.95, 0.7);
          g.box(x + 0.25, y, 2.5, 0.95, 0);
          for (let k = 0; k < 11; k++) p.box(x + 0.3 + k * 0.23, y + 0.1, 0.06, 0.85, 1.25);
          p.box(x + 0.25, y + 0.92, 2.5, 0.08, 1.35);
        }
      }
    },
  },
  {
    // Offices: bands of windows between floors of concrete.
    size: [12.8, 10.8],
    draw(p, g) {
      for (let f = 0; f < 3; f++) {
        const y = f * 3.6;
        p.box(0, y, p.wide, 1.0, 1.05);
        p.box(0, y + 0.92, p.wide, 0.1, 0.6);
        p.box(0, y + 1.0, p.wide, 2.1, 0.6);
        g.box(0, y + 1.0, p.wide, 2.1, 2);
        p.box(0, y + 2.92, p.wide, 0.18, 0.25);
        for (let k = 0; k < 8; k++) {
          const wide = k % 2 ? 0.12 : 0.45;
          p.box(k * 1.6, y + 1.0, wide, 2.1, k % 2 ? 0.7 : 1.08);
          g.box(k * 1.6, y + 1.0, wide, 2.1, 0);
        }
      }
    },
  },
  {
    // Shops: plain above.
    size: [15.9, 5],
    draw(p) {
      p.box(0, 0, p.wide, 0.5, 0.8);
      p.box(0, 4.4, p.wide, 0.35, 0.75);
      for (let k = 0; k < 3; k++) p.box(k * 5.3 + 0.05, 0, 0.1, p.high, 0.85);
    },
  },
  {
    // Sheds and halls: ribbed metal, a strip of light under the roof.
    size: [12, 8],
    draw(p, g) {
      ribs(p);
      p.box(1, 6.6, p.wide - 2, 0.8, 1.1);
      g.box(1, 6.6, p.wide - 2, 0.8, 1);
    },
  },
  {
    // Schools, churches, town halls: large windows between pilasters.
    size: [13.8, 8.8],
    draw(p, g) {
      for (let f = 0; f < 2; f++) {
        const y = f * 4.4;
        p.box(0, y + 4.05, p.wide, 0.35, 1.25);
        p.box(0, y + 3.95, p.wide, 0.1, 0.6);
        for (let b = 0; b < 3; b++) {
          p.box(b * 4.6, y, 0.6, 4.0, 1.18);
          p.box(b * 4.6 + 0.6, y, 0.12, 4.0, 0.7);
          pane(p, g, b * 4.6 + 1.25, y + 0.9, 1.3, 2.6, 1);
          pane(p, g, b * 4.6 + 2.9, y + 0.9, 1.3, 2.6, 1);
        }
      }
    },
  },
  {
    // Towers: glass from floor to floor.
    size: [12, 11.7],
    draw(p, g) {
      p.box(0, 0, p.wide, p.high, 0.7);
      g.box(0, 0, p.wide, p.high, 1.9);
      for (let f = 0; f < 3; f++) {
        p.box(0, f * 3.9, p.wide, 0.55, 0.55);
        g.box(0, f * 3.9, p.wide, 0.55, 1);
      }
      for (let x = 0; x < p.wide; x += 1.5) {
        p.box(x, 0, 0.1, p.high, 1.1);
        g.box(x, 0, 0.1, p.high, 0);
      }
    },
  },
];

/** Ground floors of the same kinds, with their height in meters. */
const LOWER: { high: number; draw: Draw }[] = [
  {
    high: 3.0,
    draw(p, g) {
      boards(p, 0.28);
      p.box(0, 0, p.wide, 0.35, 0.6);
      p.box(0.7, 0.05, 5.0, 2.35, 1.35);
      for (let k = 0; k < 4; k++) p.box(0.75, 0.1 + k * 0.58, 4.9, 0.06, 0.95);
      p.box(7.0, 0.1, 1.05, 2.2, 0.5);
      pane(p, g, 9.2, 0.95, 1.9, 1.3, 1);
    },
  },
  {
    high: 3.2,
    draw(p) {
      p.box(0, 0, p.wide, p.high, 0.94);
      for (const x of [0, 6]) {
        p.box(x + 0.5, 0.05, 2.7, 2.3, 0.62);
        for (let k = 0; k < 4; k++) p.box(x + 0.55, 0.1 + k * 0.57, 2.6, 0.05, 0.45);
        p.box(x + 3.9, 0.05, 1.05, 2.3, 0.42);
        p.box(x + 3.75, 2.4, 1.4, 0.16, 1.3);
      }
      p.box(0, 2.85, p.wide, 0.22, 1.35);
      p.box(0, 2.75, p.wide, 0.1, 0.55);
    },
  },
  {
    high: 3.1,
    draw(p, g) {
      p.box(0, 0, p.wide, 0.5, 0.75);
      for (let b = 0; b < 4; b++) {
        if (b === 1) {
          p.box(b * 3.2 + 0.3, 0.05, 2.6, 2.5, 0.7);
          g.box(b * 3.2 + 0.3, 0.05, 2.6, 2.5, 1.6);
        } else pane(p, g, b * 3.2 + 0.7, 0.9, 1.7, 1.5, 1);
      }
    },
  },
  {
    high: 3.6,
    draw(p, g) {
      p.box(0, 0.1, p.wide, 3.0, 0.6);
      g.box(0, 0.1, p.wide, 3.0, 2);
      for (let k = 0; k < 4; k++) {
        p.box(k * 3.2, 0, 0.55, p.high, 1.08);
        g.box(k * 3.2, 0, 0.55, p.high, 0);
      }
    },
  },
  {
    high: 3.7,
    draw(p, g) {
      p.box(0, 0, p.wide, 0.45, 0.6);
      for (let k = 0; k < 3; k++) {
        const x = k * 5.3 + 0.5;
        p.box(x, 0.45, 4.3, 2.2, 0.7);
        g.box(x, 0.45, 4.3, 2.2, 2);
        for (const d of [1.4, 2.85]) {
          p.box(x + d, 0.45, 0.08, 2.2, 1.2);
          g.box(x + d, 0.45, 0.08, 2.2, 0);
        }
        p.box(x - 0.2, 2.75, 4.7, 0.75, [0.55, 1.5, 0.8][k]!);
      }
    },
  },
  {
    high: 4.0,
    draw(p) {
      ribs(p);
      p.box(1.5, 0, 4.0, 3.4, 0.7);
      for (let k = 0; k < 8; k++) p.box(1.5, k * 0.43, 4.0, 0.05, 0.5);
      p.box(9, 0, 1.0, 2.1, 0.5);
    },
  },
  {
    high: 4.4,
    draw(p, g) {
      p.box(0, 0, p.wide, 0.7, 0.75);
      for (let b = 0; b < 3; b++) {
        p.box(b * 4.6, 0, 0.6, p.high, 1.18);
        if (b === 1) {
          p.box(b * 4.6 + 1.5, 0, 2.2, 3.0, 0.5);
          g.box(b * 4.6 + 1.5, 0, 2.2, 3.0, 1.2);
        } else {
          pane(p, g, b * 4.6 + 1.25, 1.1, 1.3, 2.4, 1);
          pane(p, g, b * 4.6 + 2.9, 1.1, 1.3, 2.4, 1);
        }
      }
    },
  },
  {
    high: 4.2,
    draw(p, g) {
      p.box(0, 0, p.wide, p.high, 0.6);
      g.box(0, 0, p.wide, p.high, 2);
      for (let x = 0; x < p.wide; x += 3) {
        p.box(x, 0, 0.5, p.high, 1.0);
        g.box(x, 0, 0.5, p.high, 0);
      }
    },
  },
];

/** All facades as one stack of pictures: brightness of the wall, and the share of glass in green. */
export function facadeTexture(): THREE.DataArrayTexture {
  const make = () =>
    new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true })!;
  const [wall, glass] = [make(), make()];
  const layers = STYLES * 2;
  const data = new Uint8Array(SIZE * SIZE * 2 * layers);
  for (let k = 0; k < layers; k++) {
    const { size, draw: upper } = UPPER[k % STYLES]!;
    const lower = LOWER[k % STYLES]!;
    const [high, draw] = k < STYLES ? [size[1], upper] : [lower.high, lower.draw];
    const pens = [new Pen(wall, size[0], high), new Pen(glass, size[0], high)] as const;
    pens[0].box(0, 0, size[0], high, 1);
    pens[1].box(0, 0, size[0], high, 0);
    draw(...pens);
    const [a, b] = [wall, glass].map((c) => c.getImageData(0, 0, SIZE, SIZE).data);
    const at = k * SIZE * SIZE * 2;
    // Pictures start at the top, walls at the ground.
    for (let j = 0; j < SIZE; j++) {
      for (let i = 0; i < SIZE; i++) {
        const from = ((SIZE - 1 - j) * SIZE + i) * 4;
        data[at + (j * SIZE + i) * 2] = a![from]!;
        data[at + (j * SIZE + i) * 2 + 1] = b![from]!;
      }
    }
  }
  const t = new THREE.DataArrayTexture(data, SIZE, SIZE, layers);
  t.format = THREE.RGFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.unpackAlignment = 1;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return forgetPixels(t);
}

/** One over the size of the upper pictures, and the height of the ground floor. */
export const facadeSizes = (): THREE.Vector3[] =>
  UPPER.map(({ size: [w, h] }, k) => new THREE.Vector3(1 / w, 1 / h, LOWER[k]!.high));
