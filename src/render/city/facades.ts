import * as THREE from 'three';
import { type FacadePlan, FIELDS, FLOORS, PLANS } from '../../world/facade-plan.ts';
import { forgetPixels } from '../forget.ts';

/** Pixels of a picture. */
const [ACROSS, UP] = [512, 256];

/** What a spot is made of: brightness (1 is the wall's own), share of glass, share of trim color. */
type Stuff = readonly [light: number, glass?: number, trim?: number];

/** Draws boxes in meters from the lower left corner of a facade. */
class Pen {
  private readonly wall: OffscreenCanvasRenderingContext2D;
  private readonly holes: OffscreenCanvasRenderingContext2D;
  wide = 1;
  high = 1;

  constructor() {
    const make = () =>
      new OffscreenCanvas(ACROSS, UP).getContext('2d', { willReadFrequently: true })!;
    [this.wall, this.holes] = [make(), make()];
  }

  begin(wide: number, high: number): void {
    Object.assign(this, { wide, high });
    this.box(0, 0, wide, high, [1]);
    this.holes.fillStyle = '#000';
    this.holes.fillRect(0, 0, ACROSS, UP);
  }

  private place(x: number, y: number, w: number, h: number): [number, number, number, number] {
    const [sx, sy] = [ACROSS / this.wide, UP / this.high];
    return [x * sx, UP - (y + h) * sy, w * sx, h * sy];
  }

  box(x: number, y: number, w: number, h: number, [light, glass = 0, trim = 0]: Stuff): void {
    const byte = (v: number) => Math.round(Math.max(0, Math.min(255, v)));
    this.wall.fillStyle = `rgb(${byte(light * 128)} ${byte(glass * 255)} ${byte(trim * 255)})`;
    this.wall.fillRect(...this.place(x, y, w, h));
  }

  /** An opening in the wall: what is drawn there lies deeper. It knows how high up each spot is. */
  hole(x: number, y: number, w: number, h: number): void {
    const [px, py, pw, ph] = this.place(x, y, w, h);
    const g = this.holes.createLinearGradient(0, py + ph, 0, py);
    g.addColorStop(0, 'rgb(70 70 70)');
    g.addColorStop(1, 'rgb(255 255 255)');
    this.holes.fillStyle = g;
    this.holes.fillRect(px, py, pw, ph);
  }

  /** Writes the picture from the ground up into four bytes a pixel. */
  into(data: Uint8Array, at: number): void {
    const [a, b] = [this.wall, this.holes].map((c) => c.getImageData(0, 0, ACROSS, UP).data);
    for (let j = 0; j < UP; j++) {
      for (let i = 0; i < ACROSS; i++) {
        const from = ((UP - 1 - j) * ACROSS + i) * 4;
        const to = at + (j * ACROSS + i) * 4;
        for (let k = 0; k < 3; k++) data[to + k] = a![from + k]!;
        data[to + 3] = b![from]!;
      }
    }
  }
}

const GLASS: Stuff = [0.8, 1];
const FRAME: Stuff = [1.0, 0, 1];
const SHADE: Stuff = [0.5];

interface WindowShape {
  /** Bars across and upright, m between them is what the pane allows. */
  bars?: number;
  rails?: number;
  /** Width of the trim around it, m. */
  trim?: number;
  sill?: boolean;
}

/** A window in its opening, with frame, sill and trim. */
function pane(p: Pen, x: number, y: number, w: number, h: number, shape: WindowShape = {}): void {
  const { bars = 0, rails = 1, trim = 0.11, sill = true } = shape;
  if (trim) p.box(x - trim, y - trim, w + 2 * trim, h + 2 * trim + 0.05, FRAME);
  if (sill) {
    p.box(x - trim - 0.06, y - trim - 0.05, w + 2 * trim + 0.12, 0.1, [1.12, 0, 1]);
    p.box(x - trim - 0.02, y - trim - 0.17, w + 2 * trim + 0.04, 0.12, [0.66]);
  }
  p.hole(x, y, w, h);
  p.box(x, y, w, h, FRAME);
  p.box(x + 0.05, y + 0.05, w - 0.1, h - 0.1, GLASS);
  for (let k = 1; k <= bars; k++) p.box(x + (w * k) / (bars + 1) - 0.03, y, 0.06, h, FRAME);
  for (let k = 1; k <= rails; k++) p.box(x, y + (h * k) / (rails + 1) - 0.03, w, 0.06, FRAME);
}

/** A door in its frame, with a window beside or above it. */
function door(p: Pen, x: number, y: number, w: number, h: number, light = 0.4): void {
  p.box(x - 0.12, y, w + 0.24, h + 0.14, FRAME);
  p.hole(x, y, w, h);
  p.box(x, y, w, h, [light]);
  p.box(x + 0.12, y + h * 0.55, w - 0.24, h * 0.36, [light * 0.8, 0.8]);
  p.box(x + 0.12, y + 0.16, w - 0.24, h * 0.3, [light * 0.78]);
  p.box(x + w - 0.16, y + h * 0.48, 0.07, 0.1, [1.5]);
}

/** A gate of panels that rolls or folds up. */
function gate(p: Pen, x: number, w: number, h: number, light: number, rows = 4, lights = 0): void {
  p.box(x - 0.1, 0, w + 0.2, h + 0.12, FRAME);
  p.hole(x, 0.03, w, h);
  p.box(x, 0.03, w, h, [light, 0, light > 0.9 ? 0.7 : 0]);
  const step = h / rows;
  for (let k = 0; k < rows; k++) {
    p.box(x, 0.03 + k * step, w, 0.045, [light * 0.62]);
    p.box(x, 0.075 + k * step, w, 0.03, [light * 1.2]);
  }
  for (let k = 0; k < lights; k++) {
    const each = w / lights;
    p.box(x + k * each + 0.12, h - step + 0.16, each - 0.24, step - 0.28, [0.7, 0.9]);
  }
}

const boards = (p: Pen, step: number, dark = 0.86): void => {
  for (let y = 0; y < p.high; y += step) {
    p.box(0, y, p.wide, step * 0.16, [dark]);
    p.box(0, y + step * 0.16, p.wide, step * 0.2, [1.04]);
  }
};
const ribs = (p: Pen, step: number): void => {
  for (let x = 0; x < p.wide - 0.01; x += step) {
    p.box(x, 0, step * 0.24, p.high, [0.82]);
    p.box(x + step * 0.24, 0, step * 0.14, p.high, [1.1]);
  }
};
/** Courses of brick, each stone a little different. */
const bricks = (p: Pen): void => {
  const [w, h] = [0.42, 0.14];
  for (let j = 0; j * h < p.high; j++) {
    for (let i = -1; i * w < p.wide; i++) {
      const luck = (((i * 73 + j * 151) % 17) + 17) % 17;
      p.box((i + (j % 2) / 2) * w, j * h, w - 0.03, h - 0.025, [0.9 + luck * 0.014]);
    }
  }
};
/** A band of stone or wood that stands out of the wall, with its shadow below. */
const band = (p: Pen, y: number, h: number, light = 1.1, trim = 1): void => {
  p.box(0, y, p.wide, h, [light, 0, trim]);
  p.box(0, y - 0.12, p.wide, 0.12, SHADE);
};

/** Paints the ground floor and the floors above it, which repeat upward. */
interface Painter {
  lower(p: Pen, plan: FacadePlan): void;
  upper(p: Pen, plan: FacadePlan): void;
}

const each = (count: number, draw: (k: number) => void): void => {
  for (let k = 0; k < count; k++) draw(k);
};

/** In the order of PLANS. */
const PAINTERS: Painter[] = [
  {
    // House of boards.
    lower(p, { wide }) {
      boards(p, 0.24);
      p.box(0, 0, p.wide, 0.32, [0.62]);
      pane(p, 0.75, 0.95, 1.8, 1.3, { bars: 1, rails: 0 });
      door(p, wide + 1.15, 0.12, 1.0, 2.1);
      pane(p, 2 * wide + 1.05, 0.95, 1.2, 1.3);
      gate(p, 3 * wide + 0.35, 2.6, 2.2, 1.15, 4, 4);
    },
    upper(p, { wide, floor }) {
      boards(p, 0.24);
      each(FLOORS, (f) => {
        pane(p, 1.05, f * floor + 0.8, 1.2, 1.35);
        pane(p, wide + 1.2, f * floor + 1.05, 0.9, 0.95, { rails: 0 });
        pane(p, 2 * wide + 0.8, f * floor + 0.8, 1.7, 1.35, { bars: 1, rails: 0 });
        pane(p, 3 * wide + 1.05, f * floor + 0.8, 1.2, 1.35);
      });
    },
  },
  {
    // House of plaster.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, 0.28, [0.7]);
      pane(p, 0.7, 0.75, 2.2, 1.5, { bars: 2, rails: 0, trim: 0.05 });
      door(p, wide + 1.25, 0.12, 1.05, 2.1, 0.3);
      gate(p, 2 * wide + 0.35, 2.9, 2.2, 1.2, 4);
      pane(p, 3 * wide + 1.1, 0.95, 1.4, 1.2, { bars: 1, rails: 0, trim: 0.05 });
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        each(FIELDS, (b) => {
          const w = b % 2 ? 1.1 : 1.8;
          const x = b * wide + (wide - w) / 2;
          pane(p, x, f * floor + 0.85, w, 1.25, { bars: b % 2 ? 0 : 1, rails: 0, trim: 0.05 });
        });
      });
    },
  },
  {
    // Houses in a row, with bay windows and bands of wood.
    lower(p, { wide }) {
      boards(p, 0.2, 0.9);
      p.box(0, 0, p.wide, 0.35, [0.7]);
      for (const b of [0, 2]) {
        gate(p, b * wide + 0.5, 2.6, 2.15, 0.75, 5, b ? 5 : 0);
        door(p, (b + 1) * wide + 1.2, 0.45, 1.1, 2.1, 0.32);
        each(3, (k) => p.box((b + 1) * wide + 0.95, k * 0.15, 1.6, 0.13, [1.05 - k * 0.1]));
      }
      band(p, 2.86, 0.2);
    },
    upper(p, { wide, floor }) {
      boards(p, 0.2, 0.9);
      each(FLOORS, (f) => {
        const y = f * floor;
        for (const b of [0, 2]) {
          pane(p, b * wide + 0.75, y + 0.65, 0.65, 1.7);
          pane(p, b * wide + 1.55, y + 0.65, 0.95, 1.7);
          pane(p, b * wide + 2.62, y + 0.65, 0.4, 1.7);
          pane(p, (b + 1) * wide + 1.35, y + 0.75, 1.0, 1.65);
        }
        band(p, y + floor - 0.22, 0.2);
      });
    },
  },
  {
    // Plain houses in a row.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, 0.25, [0.72]);
      for (const b of [0, 2]) {
        gate(p, b * wide + 0.4, 2.6, 2.15, 1.1, 4);
        p.box((b + 1) * wide + 0.7, 0, 2.0, 2.45, [0.55]);
        door(p, (b + 1) * wide + 1.15, 0.2, 1.0, 2.05, 0.36);
      }
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        const y = f * floor;
        for (const b of [0, 2]) {
          pane(p, b * wide + 0.45, y + 0.7, 2.5, 1.45, { bars: 2, rails: 0, trim: 0.06 });
          pane(p, (b + 1) * wide + 1.05, y + 0.8, 1.3, 1.3, { bars: 1, rails: 0, trim: 0.06 });
        }
        p.box(0, y, p.wide, 0.07, [0.86]);
      });
    },
  },
  {
    // Flats with balconies.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, 0.45, [0.72]);
      for (const b of [0, 2, 3]) pane(p, b * wide + 0.8, 0.9, 1.9, 1.5, { bars: 1, rails: 0 });
      p.box(wide + 0.4, 0, 2.7, 2.7, [0.62]);
      p.hole(wide + 0.6, 0.05, 2.3, 2.45);
      p.box(wide + 0.6, 0.05, 2.3, 2.45, GLASS);
      each(4, (k) => p.box(wide + 0.6 + k * 0.75, 0.05, 0.07, 2.45, [0.7]));
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        const y = f * floor;
        p.box(0, y, p.wide, 0.16, [0.84]);
        p.box(0, y + 0.16, p.wide, 0.05, [1.1]);
        for (const b of [0, 2]) {
          pane(p, b * wide + 0.8, y + 0.85, 1.9, 1.4, { bars: 1, rails: 0, trim: 0.06 });
          const x = (b + 1) * wide + 0.55;
          p.box(x - 0.1, y + 0.16, 2.6, 2.45, [0.8]);
          pane(p, x, y + 0.2, 2.4, 2.2, { bars: 2, rails: 0, trim: 0.05, sill: false });
        }
      });
    },
  },
  {
    // Old flats of brick.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, p.high, [1.05, 0, 0.8]);
      each(5, (k) => p.box(0, k * 0.68, p.wide, 0.05, [0.72, 0, 0.8]));
      for (const b of [0, 2, 3]) pane(p, b * wide + 0.75, 1.0, 1.5, 1.8, { bars: 1 });
      door(p, wide + 0.8, 0.15, 1.4, 2.5, 0.3);
      band(p, 3.3, 0.3);
    },
    upper(p, { wide, floor }) {
      bricks(p);
      each(FLOORS, (f) => {
        each(FIELDS, (b) => {
          const [x, y] = [b * wide + 0.95, f * floor + 0.75];
          pane(p, x, y, 1.1, 1.75, { trim: 0.04 });
          p.box(x - 0.15, y + 1.82, 1.4, 0.24, [1.15, 0, 0.8]);
        });
      });
    },
  },
  {
    // Offices with bands of windows.
    lower(p, { wide }) {
      p.hole(0, 0.15, p.wide, 3.3);
      p.box(0, 0.15, p.wide, 3.3, GLASS);
      each(FIELDS, (b) => {
        p.box(b * wide - 0.3, 0, 0.6, p.high, [1.05]);
        p.box(b * wide + wide / 2 - 0.04, 0.15, 0.08, 3.3, [0.45]);
      });
      p.box(p.wide - 0.3, 0, 0.3, p.high, [1.05]);
      p.box(wide + 0.3, 2.5, 2.6, 0.08, [0.45]);
      p.box(0, 3.45, p.wide, 0.75, [1.05]);
      p.box(0, 3.33, p.wide, 0.12, SHADE);
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        const y = f * floor;
        p.box(0, y, p.wide, 1.0, [1.03]);
        p.box(0, y + 0.48, p.wide, 0.03, [0.78]);
        p.box(0, y + 0.92, p.wide, 0.08, [1.15]);
        p.hole(0, y + 1.0, p.wide, 2.1);
        p.box(0, y + 1.0, p.wide, 2.1, GLASS);
        p.box(0, y + 3.1, p.wide, 0.5, [1.0]);
        each(FIELDS * 2, (k) => p.box((k * wide) / 2 - 0.03, y + 1.0, 0.06, 2.1, [0.5]));
        each(FIELDS, (b) => p.box(b * wide - 0.03, y, 0.03, floor, [0.75]));
      });
    },
  },
  {
    // Offices with single windows between pillars.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, p.high, [1.05, 0, 0.5]);
      each(FIELDS, (b) => {
        p.hole(b * wide + 0.45, 0.3, wide - 0.9, 3.2);
        p.box(b * wide + 0.45, 0.3, wide - 0.9, 3.2, GLASS);
        p.box(b * wide + 0.45, 2.45, wide - 0.9, 0.12, [0.4]);
        p.box(b * wide + wide / 2 - 0.04, 0.3, 0.08, 3.2, [0.4]);
      });
      band(p, 4.1, 0.4, 1.12, 0.6);
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        const y = f * floor;
        each(FIELDS, (b) => {
          p.box(b * wide, y, 0.4, floor, [1.08]);
          p.box(b * wide + 0.4, y, 0.1, floor, [0.68]);
          p.box(b * wide + wide - 0.35, y, 0.35, floor, [1.08]);
          p.box(b * wide + 0.5, y, wide - 0.85, 0.85, [0.9]);
          pane(p, b * wide + 0.62, y + 0.95, wide - 1.12, 2.15, { bars: 1, trim: 0.03 });
        });
      });
    },
  },
  {
    // Shops with large panes; plain above.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, 0.4, [0.66]);
      each(FIELDS, (b) => {
        const x = b * wide + 0.4;
        const w = wide - 0.8;
        p.hole(x, 0.35, w, 2.3);
        p.box(x, 0.35, w, 2.3, GLASS);
        each(4, (k) => p.box(x + (k * (w - 0.07)) / 3, 0.35, 0.07, 2.3, [0.45]));
        if (b === 2) {
          p.box(x + w / 3, 0.05, w / 3, 0.4, GLASS);
          p.box(x + w / 2 - 0.04, 0.05, 0.08, 2.6, [0.45]);
        }
        p.box(x - 0.1, 2.85, w + 0.2, 0.75, [[0.5, 1.35, 0.8, 1.2][b]!, 0, b % 2 ? 1 : 0]);
        p.box(x - 0.1, 2.73, w + 0.2, 0.12, SHADE);
      });
    },
    upper(p, { wide }) {
      p.box(0, 0, p.wide, 0.05, [0.8]);
      each(FIELDS, (b) => p.box(b * wide, 0, 0.05, p.high, [0.84]));
    },
  },
  {
    // Shops in a street, with rooms above.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, 0.45, [0.55, 0, 0.4]);
      each(FIELDS, (b) => {
        const x = b * wide + 0.35;
        const w = wide - 0.7;
        p.hole(x, 0.4, w, 2.0);
        p.box(x, 0.4, w, 2.0, GLASS);
        each(3, (k) => p.box(x + (k * (w - 0.08)) / 2, 0.4, 0.08, 2.0, [1.1, 0, 1]));
        if (b === 1) door(p, x + 0.1, 0.1, 1.05, 2.2, 0.35);
        p.box(b * wide, 2.62, wide - 0.04, 0.75, [[0.45, 0.95, 1.3, 0.65][b]!, 0, b === 2 ? 1 : 0]);
      });
      band(p, 3.5, 0.22);
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        each(FIELDS, (b) => {
          pane(p, b * wide + 0.75, f * floor + 0.75, 1.1, 1.6);
          pane(p, b * wide + 2.35, f * floor + 0.75, 1.1, 1.6);
        });
      });
    },
  },
  {
    // Halls of ribbed metal, with a strip of light under the roof.
    lower(p, { wide }) {
      ribs(p, 0.5);
      p.box(0, 0, p.wide, 0.5, [0.75]);
      gate(p, 0.6, 3.8, 3.6, 0.7, 8);
      door(p, 2 * wide + 2.0, 0.05, 1.0, 2.1, 0.5);
    },
    upper(p, { floor }) {
      ribs(p, 0.5);
      each(FLOORS, (f) => p.box(0, f * floor + 2.3, p.wide, 0.75, [1.15, 0.45]));
    },
  },
  {
    // Halls of concrete slabs, with gates for trucks.
    lower(p, { wide }) {
      each(FIELDS, (b) => p.box(b * wide, 0, 0.06, p.high, [0.7]));
      for (const b of [0, 1]) {
        p.box(b * wide + 0.95, 0, 4.1, 3.9, [0.6]);
        gate(p, b * wide + 1.3, 3.4, 3.4, 1.05, 7);
        each(2, (k) => p.box(b * wide + 1.0 + k * 3.7, 0.3, 0.25, 1.0, [0.25]));
      }
      door(p, 3 * wide + 2.4, 0.05, 1.1, 2.2, 0.45);
    },
    upper(p, { wide, floor }) {
      each(FIELDS, (b) => p.box(b * wide, 0, 0.06, p.high, [0.7]));
      each(FLOORS, (f) => p.box(0, f * floor, p.wide, 0.05, [0.8]));
    },
  },
  {
    // Schools, churches, town halls: large windows between pilasters.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, 0.7, [0.75]);
      each(FIELDS, (b) => {
        p.box(b * wide, 0, 0.35, p.high, [1.14]);
        p.box(b * wide + wide - 0.35, 0, 0.35, p.high, [1.14]);
        if (b === 2) {
          p.box(b * wide + 0.75, 0, 2.3, 3.5, [1.1, 0, 1]);
          door(p, b * wide + 1.0, 0.1, 1.8, 3.0, 0.32);
        } else pane(p, b * wide + 1.1, 1.0, 1.6, 2.4, { bars: 1, rails: 2 });
      });
      band(p, 3.95, 0.25);
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        const y = f * floor;
        each(FIELDS, (b) => {
          p.box(b * wide, y, 0.35, floor, [1.14]);
          p.box(b * wide + 0.35, y, 0.08, floor, [0.72]);
          p.box(b * wide + wide - 0.35, y, 0.35, floor, [1.14]);
          pane(p, b * wide + 1.1, y + 0.7, 1.6, 2.5, { bars: 1, rails: 2 });
        });
        band(p, y + floor - 0.25, 0.25);
      });
    },
  },
  {
    // Newer ones: rows of windows in plaster and brick.
    lower(p, { wide }) {
      bricks(p);
      for (const b of [0, 2, 3]) pane(p, b * wide + 0.6, 1.0, 3.0, 1.7, { bars: 2, trim: 0.05 });
      p.hole(wide + 0.6, 0.05, 3.0, 2.8);
      p.box(wide + 0.6, 0.05, 3.0, 2.8, GLASS);
      each(5, (k) => p.box(wide + 0.6 + k * 0.73, 0.05, 0.08, 2.8, [1.1, 0, 1]));
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        const y = f * floor;
        p.box(0, y, p.wide, 0.3, [0.85]);
        each(FIELDS, (b) => pane(p, b * wide + 0.6, y + 0.9, 3.0, 1.75, { bars: 2, trim: 0.05 }));
      });
    },
  },
  {
    // Towers of glass.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, p.high, GLASS);
      each(FIELDS, (b) => p.box(b * wide - 0.25, 0, 0.5, p.high, [0.95]));
      p.box(p.wide - 0.25, 0, 0.25, p.high, [0.95]);
      p.box(0, 4.3, p.wide, 0.5, [0.8]);
    },
    upper(p, { wide, floor }) {
      p.box(0, 0, p.wide, p.high, GLASS);
      each(FLOORS, (f) => {
        p.box(0, f * floor, p.wide, 0.75, [0.5, 0.55]);
        p.box(0, f * floor + 0.75, p.wide, 0.06, [1.05]);
      });
      each(FIELDS * 2, (k) => p.box((k * wide) / 2 - 0.04, 0, 0.08, p.high, [1.05]));
      p.box(p.wide - 0.04, 0, 0.04, p.high, [1.05]);
    },
  },
  {
    // Towers with ribs of stone.
    lower(p, { wide }) {
      p.box(0, 0, p.wide, p.high, GLASS);
      each(FIELDS, (b) => p.box(b * wide - 0.35, 0, 0.7, p.high, [1.05]));
      p.box(p.wide - 0.35, 0, 0.35, p.high, [1.05]);
      p.box(0, 4.0, p.wide, 0.8, [1.05]);
    },
    upper(p, { wide, floor }) {
      each(FLOORS, (f) => {
        const y = f * floor;
        p.box(0, y, p.wide, 0.95, [0.62]);
        p.hole(0, y + 0.95, p.wide, floor - 0.95);
        p.box(0, y + 0.95, p.wide, floor - 0.95, GLASS);
      });
      each(FIELDS * 2, (k) => {
        p.box((k * wide) / 2 - 0.22, 0, 0.44, p.high, [1.05]);
        p.box((k * wide) / 2 + 0.22, 0, 0.07, p.high, [0.6]);
      });
      p.box(p.wide - 0.22, 0, 0.22, p.high, [1.05]);
    },
  },
];

/**
 * All facades as one stack of pictures, the upper floors first: brightness of the wall, share of glass,
 * share of trim, and how high up in its opening a spot lies (0 where the wall has none).
 */
export function facadeTexture(): THREE.DataArrayTexture {
  const pen = new Pen();
  const layers = PLANS.length * 2;
  const data = new Uint8Array(ACROSS * UP * 4 * layers);
  for (let k = 0; k < layers; k++) {
    const which = k % PLANS.length;
    const plan = PLANS[which]!;
    const lower = k >= PLANS.length;
    pen.begin(plan.wide * FIELDS, lower ? plan.first : plan.floor * FLOORS);
    PAINTERS[which]![lower ? 'lower' : 'upper'](pen, plan);
    pen.into(data, k * ACROSS * UP * 4);
  }
  const t = new THREE.DataArrayTexture(data, ACROSS, UP, layers);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return forgetPixels(t);
}

/** Width of a field, height of the ground floor and of the other floors, m. */
export const facadeSizes = (): THREE.Vector3[] =>
  PLANS.map((p) => new THREE.Vector3(p.wide, p.first, p.floor));
