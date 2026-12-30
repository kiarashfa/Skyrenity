import { EARTH_A, type Geo } from '../../sim/math/geo.ts';
import { latToV, vToLat } from '../../sim/math/mercator.ts';

/** Heights and water as the ground around the aircraft has them; places in radians on the map. */
export interface MapGround {
  at(u: number, v: number): number;
  water(u: number, v: number): boolean;
}

/** Cells along one side of a picture, unless another size is wanted. */
const CELLS = 352;
/** Longest time that one look at the ground may take, ms; longer while there is no picture at all. */
const SLICE = 0.7;
const FIRST = 3;
/** Height above the sea in m, and the color of the land there. */
type Ramp = readonly (readonly [height: number, red: number, green: number, blue: number])[];
export interface Inks {
  land: Ramp;
  water: readonly [number, number, number];
  /** How deep the shade on the hills is. */
  shade: number;
}
/** Dark, for a small screen in the sun: green lowland, tan hills, brown peaks. */
const LAND: Ramp = [
  [0, 58, 78, 50],
  [60, 72, 88, 52],
  [250, 98, 96, 58],
  [600, 116, 98, 64],
  [1200, 124, 92, 66],
  [2500, 150, 132, 118],
];
const SCREEN_INKS: Inks = { land: LAND, water: [20, 42, 66], shade: 1.5 };
/** Light, like a chart on paper. */
export const PAPER_INKS: Inks = {
  land: [
    [0, 206, 218, 184],
    [60, 216, 222, 186],
    [250, 226, 214, 172],
    [600, 215, 188, 142],
    [1200, 193, 156, 116],
    [2500, 170, 140, 120],
  ],
  water: [170, 205, 222],
  shade: 1.15,
};

interface Sheet {
  picture: OffscreenCanvas;
  /** Middle in radians on the map, and half of its side. */
  u: number;
  v: number;
  half: number;
}

export function landColor(height: number, out: [number, number, number], ramp = LAND): void {
  let k = 0;
  while (k < ramp.length - 2 && height > ramp[k + 1]![0]) k++;
  const [a, b] = [ramp[k]!, ramp[k + 1]!];
  const t = Math.max(0, Math.min(1, (height - a[0]) / (b[0] - a[0])));
  for (let c = 0; c < 3; c++) out[c] = a[c + 1]! + (b[c + 1]! - a[c + 1]!) * t;
}

/**
 * Relief of the ground around the aircraft, north up. It is looked at a few rows at a time, so that no
 * picture has to wait, and drawn anew when the aircraft leaves its middle or the range changes.
 */
export class GpsMap {
  sheet: Sheet | null = null;
  private next: { u: number; v: number; half: number; row: number; data: ImageData } | null = null;
  private readonly heights: Float32Array;
  private wanted = 0;

  constructor(
    private readonly ground: MapGround,
    private readonly inks: Inks = SCREEN_INKS,
    private readonly side = CELLS,
  ) {
    this.heights = new Float32Array(2 * (side + 1));
  }

  /** `reach` is the distance from the aircraft that has to be covered, m. */
  look(p: Geo, reach: number): void {
    const [u, v] = [p.lon, latToV(p.lat)];
    const half = (reach * 1.35) / (EARTH_A * Math.cos(p.lat));
    const { sheet } = this;
    const near = (s: { u: number; v: number; half: number }) =>
      Math.abs(s.half / half - 1) < 0.02 && Math.hypot(s.u - u, s.v - v) < half * 0.22;
    if (this.next && Math.abs(this.next.half / half - 1) > 0.02) this.next = null;
    if (!this.next && (!sheet || !near(sheet) || this.wanted > 0)) {
      this.wanted = 0;
      this.next = { u, v, half, row: 0, data: new ImageData(this.side, this.side) };
    }
    if (this.next) this.draw(this.next);
  }

  /** Finer ground may have arrived since: look again. */
  again(): void {
    this.wanted = 1;
  }

  private draw(n: NonNullable<GpsMap['next']>): void {
    const { side, inks } = this;
    const end = performance.now() + (this.sheet ? SLICE : FIRST);
    const cell = (2 * n.half) / side;
    const meters = cell * EARTH_A * Math.cos(vToLat(n.v));
    const color: [number, number, number] = [0, 0, 0];
    const { heights } = this;
    const row = (j: number, to: number) => {
      const v = n.v + n.half - (j + 0.5) * cell;
      for (let i = 0; i <= side; i++) {
        heights[to + i] = this.ground.at(n.u - n.half + (i + 0.5) * cell, v);
      }
    };
    do {
      const above = (n.row % 2) * (side + 1);
      const below = side + 1 - above;
      if (n.row === 0) row(0, above);
      row(n.row + 1, below);
      const v = n.v + n.half - (n.row + 0.5) * cell;
      for (let i = 0; i < side; i++) {
        const k = 4 * (n.row * side + i);
        const h = heights[above + i]!;
        n.data.data[k + 3] = 255;
        if (this.ground.water(n.u - n.half + (i + 0.5) * cell, v)) {
          n.data.data.set(inks.water, k);
          continue;
        }
        landColor(h, color, inks.land);
        // Light from the northwest, as on paper maps.
        const slope = (heights[above + i + 1]! - h - (heights[below + i]! - h)) / meters;
        const light = Math.max(0.45, Math.min(1.5, 1 - slope * inks.shade));
        for (let c = 0; c < 3; c++) n.data.data[k + c] = color[c]! * light;
      }
      n.row++;
    } while (n.row < side && performance.now() < end);
    if (n.row < side) return;
    const picture = new OffscreenCanvas(side, side);
    // Kept by the processor, which draws the screens. From the graphics chip it would have to be
    // fetched back for every redraw, and that waits until the chip has nothing else to do.
    picture.getContext('2d', { willReadFrequently: true })!.putImageData(n.data, 0, 0);
    this.sheet = { picture, u: n.u, v: n.v, half: n.half };
    this.next = null;
  }
}
