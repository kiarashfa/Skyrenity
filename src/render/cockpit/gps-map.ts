import { EARTH_A, type Geo } from '../../sim/math/geo.ts';
import { latToV, vToLat } from '../../sim/math/mercator.ts';

/** Heights and water as the ground around the aircraft has them; places in radians on the map. */
export interface MapGround {
  at(u: number, v: number): number;
  water(u: number, v: number): boolean;
}

/** Cells along one side of a picture. */
const SIDE = 352;
/** Longest time that one look at the ground may take, ms. */
const SLICE = 0.7;
/** Height above the sea in m, and the color of the land there: green lowland, tan hills, brown peaks. */
const LAND: [number, number, number, number][] = [
  [0, 58, 78, 50],
  [60, 72, 88, 52],
  [250, 98, 96, 58],
  [600, 116, 98, 64],
  [1200, 124, 92, 66],
  [2500, 150, 132, 118],
];
const WATER = [20, 42, 66] as const;

interface Sheet {
  picture: OffscreenCanvas;
  /** Middle in radians on the map, and half of its side. */
  u: number;
  v: number;
  half: number;
}

export function landColor(height: number, out: [number, number, number]): void {
  let k = 0;
  while (k < LAND.length - 2 && height > LAND[k + 1]![0]) k++;
  const [a, b] = [LAND[k]!, LAND[k + 1]!];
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
  private readonly heights = new Float32Array(2 * (SIDE + 1));
  private wanted = 0;

  constructor(private readonly ground: MapGround) {}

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
      this.next = { u, v, half, row: 0, data: new ImageData(SIDE, SIDE) };
    }
    if (this.next) this.draw(this.next);
  }

  /** Finer ground may have arrived since: look again. */
  again(): void {
    this.wanted = 1;
  }

  private draw(n: NonNullable<GpsMap['next']>): void {
    const end = performance.now() + SLICE;
    const cell = (2 * n.half) / SIDE;
    const meters = cell * EARTH_A * Math.cos(vToLat(n.v));
    const color: [number, number, number] = [0, 0, 0];
    const { heights } = this;
    const row = (j: number, to: number) => {
      const v = n.v + n.half - (j + 0.5) * cell;
      for (let i = 0; i <= SIDE; i++) {
        heights[to + i] = this.ground.at(n.u - n.half + (i + 0.5) * cell, v);
      }
    };
    do {
      const above = (n.row % 2) * (SIDE + 1);
      const below = SIDE + 1 - above;
      if (n.row === 0) row(0, above);
      row(n.row + 1, below);
      const v = n.v + n.half - (n.row + 0.5) * cell;
      for (let i = 0; i < SIDE; i++) {
        const k = 4 * (n.row * SIDE + i);
        const h = heights[above + i]!;
        n.data.data[k + 3] = 255;
        if (this.ground.water(n.u - n.half + (i + 0.5) * cell, v)) {
          n.data.data.set(WATER, k);
          continue;
        }
        landColor(h, color);
        // Light from the northwest, as on paper maps.
        const slope = (heights[above + i + 1]! - h - (heights[below + i]! - h)) / meters;
        const light = Math.max(0.45, Math.min(1.5, 1 - slope * 1.5));
        for (let c = 0; c < 3; c++) n.data.data[k + c] = color[c]! * light;
      }
      n.row++;
    } while (n.row < SIDE && performance.now() < end);
    if (n.row < SIDE) return;
    const picture = new OffscreenCanvas(SIDE, SIDE);
    picture.getContext('2d')!.putImageData(n.data, 0, 0);
    this.sheet = { picture, u: n.u, v: n.v, half: n.half };
    this.next = null;
  }
}
