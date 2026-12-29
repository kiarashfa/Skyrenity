import * as THREE from 'three';
import { DEG, EARTH_A, type Geo } from '../../sim/math/geo.ts';
import { latToV } from '../../sim/math/mercator.ts';
import type { GpsMap } from './gps-map.ts';

/** Size of the picture, pixels. */
export const SCREEN = { width: 640, height: 380 } as const;
const [W, H] = [SCREEN.width, SCREEN.height];
const BAR = 58;
/** Where the aircraft stands on the map, shares of the picture. */
const HERE = { x: 0.5, y: 0.66 };
const FONT = "'Helvetica Neue', Arial, sans-serif";
const INK = '#f2f3f4';
const QUIET = '#a5adb8';
const WAY = '#ea55ee';
/** Where the satellites stand: direction, degrees, and share of the way from overhead to the horizon. */
const SKY = [
  [40, 0.35],
  [205, 0.55],
  [310, 0.72],
  [120, 0.68],
  [262, 0.25],
  [75, 0.86],
  [170, 0.88],
  [345, 0.4],
] as const;
/** The strip that tells about a turn, right of the title of a list. */
const STRIP = { x: 200, y: BAR + 6, w: 380, h: 32 };

export interface MapPlace {
  id: string;
  /** Degrees. */
  lat: number;
  lon: number;
  kind: 'airport' | 'vor' | 'point';
}

/** Something to touch. */
export interface Key {
  id: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  lit?: boolean;
  dim?: boolean;
}

export interface Line {
  id: string;
  name: string;
  /** Distance and direction, already as text. */
  far: string;
  way: string;
  lit: boolean;
}

/** Everything the screen shows. */
export interface GpsView {
  on: boolean;
  fields: [name: string, text: string][];
  /** The map, or the lines of a list with its title. */
  list: { title: string; lines: Line[]; empty: string } | null;
  keys: Key[];
  /** While it looks for its position there is no map: how well each satellite is heard, 0 to 1. */
  search: { signals: number[]; count: number; needed: number } | null;
  /** A turn or the end of the plan is close. */
  alert: { text: string; lit: boolean } | null;
  map: {
    here: Geo;
    /** Direction at the top, true, rad. */
    up: number;
    /** From the aircraft to the upper edge, nautical miles. */
    range: number;
    places: readonly MapPlace[];
    runways: readonly (readonly [number, number, number, number])[];
    /** The plan; the leg to `next` is flown now. */
    plan: readonly { id: string; lat: number; lon: number; kind: MapPlace['kind'] }[];
    next: number;
    from: { lat: number; lon: number } | null;
  };
}

/** The place of a list line on the screen. */
export const lineBox = (k: number) => ({ x: 12, y: BAR + 42 + k * 45, w: W - 24, h: 41 });
export const LINES = 5;

type Pen = OffscreenCanvasRenderingContext2D;

/** Draws the moving map and the lists of the GPS. */
export class GpsScreen {
  readonly texture: THREE.CanvasTexture<OffscreenCanvas>;
  private readonly pen: Pen;
  private dark = false;

  constructor(readonly map: GpsMap) {
    const canvas = new OffscreenCanvas(W, H);
    // Drawn by the processor: on the graphics chip every redraw would cost a frame 3 ms.
    this.pen = canvas.getContext('2d', { willReadFrequently: true })!;
    this.pen.fillRect(0, 0, W, H);
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.anisotropy = 4;
  }

  /** Meters from the aircraft to the farthest corner that the map shows. */
  static reach(range: number): number {
    const scale = (range * 1852) / (H * HERE.y - BAR);
    return scale * Math.hypot(W * 0.5, H * HERE.y);
  }

  draw(view: GpsView): void {
    const c = this.pen;
    if (!view.on) {
      if (this.dark) return;
      this.dark = true;
      c.fillStyle = '#050607';
      c.fillRect(0, 0, W, H);
      this.texture.needsUpdate = true;
      return;
    }
    this.dark = false;
    c.save();
    if (view.list) this.drawList(view.list);
    else if (view.search) this.drawSearch(view.search);
    else this.drawMap(view.map, view.keys.length > 0);
    c.restore();
    c.fillStyle = view.list ? '#12161c' : 'rgba(9, 12, 16, 0.86)';
    c.fillRect(0, 0, W, BAR);
    view.fields.forEach(([name, text], k) => {
      const x = 14 + (k * (W - 20)) / view.fields.length;
      write(c, name, x, 15, 14, QUIET, false);
      write(c, text, x, 39, 27, INK);
    });
    for (const key of view.keys) drawKey(c, key);
    if (view.alert) {
      const { text, lit } = view.alert;
      c.fillStyle = lit ? WAY : 'rgba(9, 12, 16, 0.86)';
      round(c, STRIP.x, STRIP.y, STRIP.w, STRIP.h, 7);
      c.fill();
      const ink = lit ? '#14060f' : '#ff9bff';
      write(c, text, STRIP.x + STRIP.w / 2, STRIP.y + STRIP.h / 2 + 1, 22, ink, true, 'center');
    }
    this.texture.needsUpdate = true;
  }

  private drawList({ title, lines, empty }: NonNullable<GpsView['list']>): void {
    const c = this.pen;
    c.fillStyle = '#0c0f14';
    c.fillRect(0, 0, W, H);
    write(c, title, 16, BAR + 22, 20, QUIET);
    if (!lines.length) write(c, empty, 16, BAR + 66, 20, QUIET, false);
    lines.forEach((l, k) => {
      const { x, y, w, h } = lineBox(k);
      c.fillStyle = l.lit ? '#3a2340' : '#1a2029';
      round(c, x, y, w, h, 7);
      c.fill();
      const middle = y + h / 2 + 1;
      write(c, l.id, x + 12, middle, 23, l.lit ? '#ff9bff' : INK);
      c.save();
      c.beginPath();
      c.rect(x, y, 330, h);
      c.clip();
      write(c, l.name, x + 104, middle, 19, QUIET, false);
      c.restore();
      write(c, l.far, x + 420, middle, 20, INK, true, 'right');
      write(c, l.way, x + 486, middle, 20, QUIET, false, 'right');
    });
  }

  /** The sky with its satellites on the left, and how well each one is heard on the right. */
  private drawSearch({ signals, count, needed }: NonNullable<GpsView['search']>): void {
    const c = this.pen;
    c.fillStyle = '#0c0f14';
    c.fillRect(0, 0, W, H);
    write(c, 'Looking for satellites', 16, BAR + 24, 22, INK);
    write(c, `${count} of ${needed}`, W - 16, BAR + 24, 22, INK, true, 'right');
    const [x0, y0, r] = [130, 216, 92];
    c.strokeStyle = '#3d4754';
    c.lineWidth = 1.5;
    for (const share of [1, 0.5]) {
      c.beginPath();
      c.arc(x0, y0, r * share, 0, 7);
      c.stroke();
    }
    write(c, 'N', x0, y0 - r + 11, 14, QUIET, true, 'center');
    const color = (s: number) => (s >= 1 ? '#7fd88a' : s > 0 ? '#c9a94a' : '#3d4754');
    const [left, low, wide] = [272, 292, 44];
    signals.forEach((s, k) => {
      const [way, out] = SKY[k]!;
      const a = way * DEG;
      c.fillStyle = color(s);
      c.beginPath();
      c.arc(x0 + Math.sin(a) * out * r, y0 - Math.cos(a) * out * r, 7, 0, 7);
      c.fill();
      // Low ones are heard less well.
      const high = 4 + s * 150 * (1 - out * 0.45);
      c.fillRect(left + k * wide, low - high, wide - 12, high);
      write(c, String(k + 1), left + k * wide + 16, low + 14, 15, QUIET, false, 'center');
    });
  }

  private drawMap(m: GpsView['map'], keys: boolean): void {
    const c = this.pen;
    // Keys along the lower edge push the aircraft up a little.
    const [x0, y0] = [W * HERE.x, H * (keys ? HERE.y - 0.08 : HERE.y)];
    // Pixels for one radian of the map.
    const scale = ((y0 - BAR) / (m.range * 1852)) * EARTH_A * Math.cos(m.here.lat);
    const [u, v] = [m.here.lon, latToV(m.here.lat)];
    const [cos, sin] = [Math.cos(m.up), Math.sin(m.up)];
    const at = (lat: number, lon: number): [number, number] => {
      const [dx, dy] = [(lon * DEG - u) * scale, (v - latToV(lat * DEG)) * scale];
      return [x0 + dx * cos + dy * sin, y0 - dx * sin + dy * cos];
    };
    c.fillStyle = '#142a42';
    c.fillRect(0, 0, W, H);
    const { sheet } = this.map;
    if (sheet) {
      c.save();
      c.translate(x0, y0);
      c.rotate(-m.up);
      const side = 2 * sheet.half * scale;
      const [dx, dy] = [(sheet.u - u) * scale, (v - sheet.v) * scale];
      c.imageSmoothingQuality = 'high';
      c.drawImage(sheet.picture, dx - side / 2, dy - side / 2, side, side);
      c.restore();
    }
    // Rings at half of the range and at its end.
    c.strokeStyle = 'rgba(235, 240, 245, 0.28)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(x0, y0, (y0 - BAR) * 0.98, Math.PI * 1.04, Math.PI * 1.96);
    c.stroke();
    this.drawPlan(m, at);
    this.drawPlaces(m, at);
    drawAircraft(c, x0, y0);
    this.drawNorth(m);
    c.fillStyle = 'rgba(9, 12, 16, 0.75)';
    round(c, 12, BAR + 10, 74, 28, 6);
    c.fill();
    write(c, `${m.range} nm`, 49, BAR + 25, 18, INK, true, 'center');
  }

  private drawPlan(m: GpsView['map'], at: (lat: number, lon: number) => [number, number]): void {
    const c = this.pen;
    const line = (a: [number, number], b: [number, number], color: string, wide: number) => {
      c.strokeStyle = color;
      c.lineWidth = wide;
      c.beginPath();
      c.moveTo(...a);
      c.lineTo(...b);
      c.stroke();
    };
    c.lineCap = 'round';
    m.plan.forEach((p, k) => {
      const before = k === m.next ? m.from : k > m.next ? m.plan[k - 1] : null;
      if (p.kind === 'point' && k >= m.next) this.drawPoint(p.id, at(p.lat, p.lon));
      if (!before) return;
      const ends = [at(before.lat, before.lon), at(p.lat, p.lon)] as const;
      line(...ends, 'rgba(0, 0, 0, 0.55)', k === m.next ? 8 : 6);
      line(...ends, k === m.next ? WAY : '#f0f2f4', k === m.next ? 5 : 2.5);
    });
  }

  /** A point that is on no other map: a small star with its name. */
  private drawPoint(id: string, [x, y]: [number, number]): void {
    const c = this.pen;
    c.save();
    c.fillStyle = INK;
    c.strokeStyle = 'rgba(8, 11, 15, 0.8)';
    c.lineWidth = 3;
    c.beginPath();
    for (let k = 0; k < 8; k++) {
      const [a, r] = [(k * Math.PI) / 4, k % 2 ? 3.4 : 9];
      c.lineTo(x + Math.sin(a) * r, y - Math.cos(a) * r);
    }
    c.closePath();
    c.stroke();
    c.fill();
    c.font = `bold 17px ${FONT}`;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.lineWidth = 4;
    c.strokeText(id, x + 13, y);
    c.fillText(id, x + 13, y);
    c.restore();
  }

  private drawPlaces(m: GpsView['map'], at: (lat: number, lon: number) => [number, number]): void {
    const c = this.pen;
    if (m.range <= 10) {
      c.lineCap = 'butt';
      for (const [a, b, d, e] of m.runways) {
        const ends = [at(a, b), at(d, e)] as const;
        for (const [color, wide] of [
          ['#10151a', 6],
          ['#e8ebee', 3],
        ] as const) {
          c.strokeStyle = color;
          c.lineWidth = wide;
          c.beginPath();
          c.moveTo(...ends[0]);
          c.lineTo(...ends[1]);
          c.stroke();
        }
      }
    }
    const fields = m.places.filter((p) => p.kind === 'airport').map((p) => at(p.lat, p.lon));
    for (const p of m.places) {
      const [x, y] = at(p.lat, p.lon);
      if (x < -20 || x > W + 20 || y < BAR - 10 || y > H + 20) continue;
      const color = p.kind === 'airport' ? '#8fd2ff' : '#a6e6a8';
      c.strokeStyle = color;
      c.lineWidth = 2;
      c.beginPath();
      if (p.kind === 'airport') c.arc(x, y, 6.5, 0, 7);
      else {
        for (let k = 0; k <= 6; k++) {
          const a = (k * Math.PI) / 3;
          c.lineTo(x + Math.cos(a) * 7, y + Math.sin(a) * 7);
        }
      }
      c.stroke();
      c.lineWidth = 4;
      c.strokeStyle = 'rgba(8, 11, 15, 0.8)';
      c.font = `bold 17px ${FONT}`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      // A station on an airport has its name below the other one.
      const shared = p.kind === 'vor' && fields.some(([a, b]) => Math.hypot(a - x, b - y) < 34);
      const low = y + (shared ? 17 : -1);
      c.strokeText(p.id, x + 11, low);
      c.fillStyle = color;
      c.fillText(p.id, x + 11, low);
    }
  }

  private drawNorth({ up }: GpsView['map']): void {
    const c = this.pen;
    c.save();
    c.translate(W - 30, BAR + 30);
    c.fillStyle = 'rgba(9, 12, 16, 0.75)';
    c.beginPath();
    c.arc(0, 0, 20, 0, 7);
    c.fill();
    c.rotate(-up);
    c.fillStyle = INK;
    c.beginPath();
    c.moveTo(0, -17);
    c.lineTo(6, -5);
    c.lineTo(-6, -5);
    c.fill();
    write(c, 'N', 0, 5, 16, INK, true, 'center');
    c.restore();
  }

  dispose(): void {
    this.texture.dispose();
  }
}

function write(
  c: Pen,
  text: string,
  x: number,
  y: number,
  px: number,
  color: string,
  bold = true,
  align: CanvasTextAlign = 'left',
): void {
  c.font = `${bold ? 'bold ' : ''}${px}px ${FONT}`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillStyle = color;
  c.fillText(text, x, y);
}

function round(c: Pen, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}

function drawKey(c: Pen, k: Key): void {
  c.fillStyle = k.lit ? '#7a2f80' : 'rgba(32, 38, 47, 0.94)';
  round(c, k.x, k.y, k.w, k.h, 8);
  c.fill();
  c.strokeStyle = k.lit ? '#d27bd8' : '#4b5563';
  c.lineWidth = 1.5;
  c.stroke();
  write(c, k.text, k.x + k.w / 2, k.y + k.h / 2 + 1, 19, k.dim ? '#69717c' : INK, true, 'center');
}

function drawAircraft(c: Pen, x: number, y: number): void {
  c.save();
  c.translate(x, y);
  const half = [
    [0, -17],
    [3, -11],
    [3.4, -4],
    [17, 0],
    [17, 4],
    [3, 3.4],
    [2.2, 11],
    [7, 14],
    [7, 17],
    [0, 15.6],
  ];
  c.beginPath();
  for (const [a, b] of half) c.lineTo(a!, b!);
  for (const [a, b] of half.toReversed()) c.lineTo(-a!, b!);
  c.closePath();
  c.lineWidth = 4;
  c.strokeStyle = 'rgba(0, 0, 0, 0.8)';
  c.stroke();
  c.fillStyle = '#ffffff';
  c.fill();
  c.restore();
}
