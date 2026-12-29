import * as THREE from 'three';
import { DEG, EARTH_A, type Geo } from '../../sim/math/geo.ts';
import { latToV, vToLat } from '../../sim/math/mercator.ts';
import type { GpsMap } from './gps-map.ts';
import type { MapPlace } from './gps-screen.ts';

/** Size of the picture, pixels. */
export const TABLET = { width: 900, height: 630 } as const;
const [W, H] = [TABLET.width, TABLET.height];
/** Height of the bar above, and of the strip below that shows the ground ahead. */
const BAR = 62;
const AHEAD = 116;
const LOW = H - AHEAD;
const FONT = "'Hanken Grotesk', 'Segoe UI', Arial, sans-serif";
const DARK = '#14202a';
const CREAM = '#fff8ec';
const SOFT = '#b9c4ca';
const WAY = '#c2188f';
const AMBER = '#ffcf87';

/** Something to touch. `icon` is drawn instead of the text. */
export interface TabletKey {
  id: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  lit?: boolean;
}

export interface TabletSpace {
  kind: 'B' | 'C' | 'D' | 'R';
  /** Longitudes and latitudes in turn, degrees. */
  ring: readonly number[];
  lowFt: number;
  highFt: number;
}

export interface TabletView {
  /** Name of the place that is flown to, and what is known about the way. */
  title: string;
  fields: [name: string, text: string][];
  map: TabletMap;
  /** The ground along the way that comes, or null while the aircraft stands. */
  ahead: {
    nm: number;
    slices: { nm: number; groundFt: number }[];
    altitudeFt: number;
    /** Climb for each nautical mile, ft. */
    slope: number;
    bands: { from: number; to: number; lowFt: number; highFt: number; kind: TabletSpace['kind'] }[];
    marks: { nm: number; id: string }[];
  } | null;
  list: {
    rows: { name: string; text: string; side: string; lit: boolean }[];
    empty: string;
    foot: string;
  } | null;
  card: { name: string; text: string; lines: [string, string][] } | null;
  keys: TabletKey[];
}

export interface TabletMap {
  here: Geo;
  /** True direction of the nose and of the upper edge, rad. */
  heading: number;
  up: number;
  /** The map has been pushed so far from the aircraft, m to the right and down on the screen. */
  pushed: { x: number; y: number };
  /** From the middle to the upper edge, nautical miles. */
  range: number;
  /** Those with a name are written out, the others go by their letters. */
  places: readonly (MapPlace & { name?: string })[];
  runways: readonly (readonly [number, number, number, number])[];
  plan: readonly (MapPlace & { name?: string })[];
  next: number;
  from: { lat: number; lon: number } | null;
  spaces: readonly TabletSpace[];
}

/** Lines of the list. */
export const ROWS = 8;
export const rowBox = (k: number) => ({ x: 16, y: BAR + 52 + k * 56, w: W - 32, h: 52 });
/** The card about a place. */
export const CARD = { x: 16, y: BAR + 14, w: 372, h: 330 } as const;

const MIDDLE = { x: W / 2, y: (BAR + LOW) / 2 } as const;

/** Meters on the ground for a pixel of the map. */
export const meterOf = (range: number) => (range * 1852) / (MIDDLE.y - BAR);

/** From degrees to the picture and back. */
export function project(m: Pick<TabletMap, 'here' | 'up' | 'range' | 'pushed'>) {
  const pixel = 1 / meterOf(m.range);
  // Pixels for one radian of the map.
  const scale = pixel * EARTH_A * Math.cos(m.here.lat);
  const [u, v] = [m.here.lon, latToV(m.here.lat)];
  const [cos, sin] = [Math.cos(m.up), Math.sin(m.up)];
  const [x0, y0] = [MIDDLE.x + m.pushed.x * pixel, MIDDLE.y + m.pushed.y * pixel];
  return {
    ...{ x0, y0, u, v, scale },
    at(lat: number, lon: number): [number, number] {
      const [dx, dy] = [(lon * DEG - u) * scale, (v - latToV(lat * DEG)) * scale];
      return [x0 + dx * cos + dy * sin, y0 - dx * sin + dy * cos];
    },
    /** The place under a pixel, rad. */
    under(x: number, y: number): { lat: number; lon: number } {
      const [a, b] = [x - x0, y - y0];
      return {
        lat: vToLat(v - (a * sin + b * cos) / scale),
        lon: u + (a * cos - b * sin) / scale,
      };
    },
  };
}

type Pen = OffscreenCanvasRenderingContext2D;
type Projection = ReturnType<typeof project>;

const INK = { B: '#2457c5', C: '#a83279', D: '#2b7fb8', R: '#c0392b' } as const;

/** Draws the tablet: a light chart, the ground ahead, lists and cards. */
export class TabletScreen {
  readonly canvas = new OffscreenCanvas(W, H);
  readonly texture: THREE.CanvasTexture<OffscreenCanvas>;
  private readonly pen: Pen;

  constructor(readonly map: GpsMap) {
    // Drawn by the processor, like the GPS: the graphics chip would have to wait for every redraw.
    this.pen = this.canvas.getContext('2d', { willReadFrequently: true })!;
    this.pen.fillStyle = DARK;
    this.pen.fillRect(0, 0, W, H);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.anisotropy = 8;
  }

  /** What the relief below the map has to cover: its middle, and meters from there to a corner. */
  static reach(m: Pick<TabletMap, 'here' | 'up' | 'range' | 'pushed'>): {
    at: Geo;
    meters: number;
  } {
    const { lat, lon } = project(m).under(MIDDLE.x, MIDDLE.y);
    const meters = meterOf(m.range) * Math.hypot(W / 2, (LOW - BAR) / 2);
    return { at: { lat, lon, height: 0 }, meters };
  }

  draw(view: TabletView): void {
    const c = this.pen;
    c.save();
    if (view.list) this.drawList(view.list);
    else {
      this.drawMap(view.map);
      this.drawAhead(view.ahead);
      if (view.card) this.drawCard(view.card);
    }
    c.fillStyle = DARK;
    c.fillRect(0, 0, W, BAR);
    write(c, 'Next', 18, 17, 14, SOFT, 500);
    write(c, fitted(c, view.title, 330, 25), 18, 41, 25, CREAM, 600);
    view.fields.forEach(([name, text], k) => {
      const x = 372 + k * 106;
      write(c, name, x, 17, 14, SOFT, 500);
      write(c, text, x, 41, 25, CREAM, 600);
    });
    for (const key of view.keys) drawKey(c, key);
    c.restore();
    this.texture.needsUpdate = true;
  }

  private drawMap(m: TabletMap): void {
    const c = this.pen;
    const p = project(m);
    c.save();
    c.beginPath();
    c.rect(0, BAR, W, LOW - BAR);
    c.clip();
    c.fillStyle = '#b9d3e0';
    c.fillRect(0, BAR, W, LOW - BAR);
    const { sheet } = this.map;
    if (sheet) {
      c.save();
      c.translate(p.x0, p.y0);
      c.rotate(-m.up);
      const side = 2 * sheet.half * p.scale;
      const [dx, dy] = [(sheet.u - p.u) * p.scale, (p.v - sheet.v) * p.scale];
      c.drawImage(sheet.picture, dx - side / 2, dy - side / 2, side, side);
      c.restore();
    }
    const said: [number, number][] = [];
    for (const s of m.spaces) this.drawSpace(s, p, said);
    this.drawRunways(m, p);
    this.drawWay(m, p);
    this.drawPlaces(m, p);
    drawCraft(c, p.x0, p.y0, m.heading - m.up);
    this.drawScale(m);
    c.restore();
  }

  private drawSpace(s: TabletSpace, p: Projection, said: [number, number][]): void {
    const c = this.pen;
    let [w, e, n, b] = [Infinity, -Infinity, Infinity, -Infinity];
    c.beginPath();
    for (let k = 0; k < s.ring.length; k += 2) {
      const [x, y] = p.at(s.ring[k + 1]!, s.ring[k]!);
      c.lineTo(x, y);
      [w, e, n, b] = [Math.min(w, x), Math.max(e, x), Math.min(n, y), Math.max(b, y)];
    }
    c.closePath();
    if (e < 0 || w > W || b < BAR || n > LOW) return;
    c.save();
    c.strokeStyle = INK[s.kind];
    c.lineWidth = s.kind === 'D' ? 2 : 2.6;
    if (s.kind === 'D' || s.kind === 'R') c.setLineDash([8, 6]);
    c.globalAlpha = 0.1;
    c.fillStyle = INK[s.kind];
    if (s.lowFt === 0) c.fill();
    c.globalAlpha = 0.8;
    c.stroke();
    c.restore();
    // Ceiling over floor in hundreds of feet, as charts have it.
    if (e - w < 84 || b - n < 60) return;
    const [x, y] = [(w + e) / 2, (n + b) / 2];
    if (said.some(([a, d]) => Math.abs(a - x) < 44 && Math.abs(d - y) < 42)) return;
    said.push([x, y]);
    const low = s.lowFt === 0 ? 'SFC' : String(Math.round(s.lowFt / 100));
    const high = String(Math.round(s.highFt / 100));
    halo(c, high, x, y - 9, 15, INK[s.kind], 'center');
    halo(c, low, x, y + 9, 15, INK[s.kind], 'center');
    c.strokeStyle = INK[s.kind];
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x - 13, y);
    c.lineTo(x + 13, y);
    c.stroke();
  }

  private drawRunways(m: TabletMap, p: Projection): void {
    if (m.range > 12) return;
    const c = this.pen;
    for (const [a, b, d, e] of m.runways) {
      const ends = [p.at(a, b), p.at(d, e)] as const;
      stroke(c, ends, '#fffdf6', 9);
      stroke(c, ends, '#2b3338', 5);
    }
  }

  private drawWay(m: TabletMap, p: Projection): void {
    const c = this.pen;
    c.lineCap = 'round';
    m.plan.forEach((to, k) => {
      const before = k === m.next ? m.from : m.plan[k - 1];
      if (!before) return;
      const ends = [p.at(before.lat, before.lon), p.at(to.lat, to.lon)] as const;
      const past = k < m.next;
      stroke(c, ends, 'rgba(255, 253, 246, 0.85)', past ? 4 : 9);
      stroke(c, ends, past ? '#8f8a86' : WAY, k === m.next ? 5.5 : 3);
    });
  }

  private drawPlaces(m: TabletMap, p: Projection): void {
    const c = this.pen;
    const taken: [number, number][] = [];
    const known = new Set(m.places.map((x) => x.id));
    const nameOf = (x: MapPlace & { name?: string }) => (x.kind === 'point' && x.name) || x.id;
    const own = m.plan.filter((x) => !known.has(x.id));
    const inPlan = new Set(m.plan.map((x) => x.id));
    const all = [...m.places, ...own].toSorted(
      (a, b) => Number(inPlan.has(b.id)) - Number(inPlan.has(a.id)),
    );
    for (const place of all) {
      const [x, y] = p.at(place.lat, place.lon);
      if (x < -20 || x > W + 20 || y < BAR - 10 || y > LOW + 20) continue;
      const mine = inPlan.has(place.id);
      const ink = mine ? WAY : place.kind === 'airport' ? '#1d3f8f' : '#3a4a3e';
      c.fillStyle = '#fffdf6';
      c.strokeStyle = ink;
      c.lineWidth = 2.6;
      c.beginPath();
      if (place.kind === 'airport') c.arc(x, y, 8, 0, 7);
      else if (place.kind === 'vor') {
        for (let k = 0; k < 6; k++) {
          c.lineTo(x + Math.cos((k * Math.PI) / 3) * 8, y + Math.sin((k * Math.PI) / 3) * 8);
        }
        c.closePath();
      } else {
        for (let k = 0; k < 4; k++) {
          c.lineTo(x + Math.sin((k * Math.PI) / 2) * 7, y - Math.cos((k * Math.PI) / 2) * 7);
        }
        c.closePath();
      }
      c.fill();
      c.stroke();
      // Names give way to each other; those of the plan come first.
      if (!mine && taken.some(([a, b]) => Math.abs(a - x) < 74 && Math.abs(b - y) < 19)) continue;
      taken.push([x, y]);
      halo(c, nameOf(place), x + 13, y, 18, ink, 'left');
    }
  }

  private drawScale(m: TabletMap): void {
    const c = this.pen;
    // An arrow to the north, and how far half of the way up is.
    c.save();
    c.translate(34, LOW - 36);
    c.fillStyle = 'rgba(20, 32, 42, 0.86)';
    c.beginPath();
    c.arc(0, 0, 21, 0, 7);
    c.fill();
    c.rotate(-m.up);
    c.fillStyle = AMBER;
    c.beginPath();
    c.moveTo(0, -17);
    c.lineTo(6, -4);
    c.lineTo(-6, -4);
    c.fill();
    write(c, 'N', 0, 6, 15, CREAM, 700, 'center');
    c.restore();
    const nice = m.range >= 4 ? Math.round(m.range / 4) : 1;
    const long = (nice * 1852) / meterOf(m.range);
    const [x, y] = [68, LOW - 20];
    stroke(
      c,
      [
        [x, y],
        [x + long, y],
      ],
      '#fffdf6',
      6,
    );
    stroke(
      c,
      [
        [x, y],
        [x + long, y],
      ],
      DARK,
      2.5,
    );
    halo(c, `${nice} nm`, x + long / 2, y - 14, 15, DARK, 'center');
  }

  /** The ground along the way that comes, with the height of the aircraft over it. */
  private drawAhead(a: TabletView['ahead']): void {
    const c = this.pen;
    c.fillStyle = '#1b2a35';
    c.fillRect(0, LOW, W, AHEAD);
    c.fillStyle = '#0d161d';
    c.fillRect(0, LOW, W, 2);
    if (!a) {
      write(
        c,
        'The ground ahead is shown in the air.',
        W / 2,
        LOW + AHEAD / 2,
        18,
        SOFT,
        500,
        'center',
      );
      return;
    }
    const [left, right, foot] = [62, W - 16, H - 22];
    const end = a.altitudeFt + a.slope * a.nm;
    const ground = Math.max(...a.slices.map((s) => s.groundFt));
    const most = Math.max(2000, a.altitudeFt * 1.3, Math.min(end, 12_000) * 1.1, ground * 1.15);
    const x = (nm: number) => left + (nm / a.nm) * (right - left);
    const y = (ft: number) => foot - (Math.max(0, Math.min(ft, most)) / most) * (AHEAD - 34);
    c.save();
    c.beginPath();
    c.rect(left, LOW + 2, right - left, AHEAD);
    c.clip();
    for (const b of a.bands) {
      const box = [x(b.from), y(b.highFt), x(b.to) - x(b.from), y(b.lowFt) - y(b.highFt)] as const;
      c.fillStyle = INK[b.kind];
      c.globalAlpha = 0.35;
      c.fillRect(...box);
      c.globalAlpha = 0.9;
      c.strokeStyle = { B: '#7db4ff', C: '#ff8fd0', D: '#9fe3ff', R: '#ff6a4d' }[b.kind];
      c.lineWidth = 1.5;
      c.strokeRect(...box);
    }
    c.globalAlpha = 1;
    const land = (color: string, only: (ft: number, at: number) => boolean) => {
      c.fillStyle = color;
      a.slices.forEach((s, k) => {
        const after = a.slices[k + 1];
        if (!after || !only(s.groundFt, s.nm)) return;
        c.beginPath();
        c.moveTo(x(s.nm), foot);
        c.lineTo(x(s.nm), y(s.groundFt));
        c.lineTo(x(after.nm) + 0.6, y(after.groundFt));
        c.lineTo(x(after.nm) + 0.6, foot);
        c.fill();
      });
    };
    const flown = (nm: number) => a.altitudeFt + a.slope * nm;
    land('#8d7c5d', () => true);
    land('#d9a03a', (ft, nm) => ft > flown(nm) - 500);
    land('#e5533a', (ft, nm) => ft > flown(nm) - 100);
    for (const mark of a.marks) {
      stroke(
        c,
        [
          [x(mark.nm), LOW + 6],
          [x(mark.nm), foot],
        ],
        'rgba(255, 248, 236, 0.5)',
        1.5,
      );
      write(c, mark.id, x(mark.nm) + 5, LOW + 14, 14, CREAM, 600);
    }
    c.setLineDash([9, 6]);
    stroke(
      c,
      [
        [left, y(a.altitudeFt)],
        [x(a.nm), y(end)],
      ],
      AMBER,
      2.5,
    );
    c.setLineDash([]);
    c.restore();
    c.fillStyle = CREAM;
    c.beginPath();
    c.moveTo(left + 13, y(a.altitudeFt));
    c.lineTo(left - 3, y(a.altitudeFt) - 6);
    c.lineTo(left - 3, y(a.altitudeFt) + 6);
    c.fill();
    const nice = (ft: number) => (Math.round(ft / 100) * 100).toLocaleString('en-US');
    write(c, nice(a.altitudeFt), left - 9, y(a.altitudeFt), 15, CREAM, 600, 'right');
    for (let k = 1; k <= 3; k++) {
      const nm = (a.nm * k) / 3;
      const align = k === 3 ? 'right' : 'center';
      write(c, `${+nm.toFixed(1)} nm`, x(nm), H - 10, 13.5, SOFT, 500, align);
    }
  }

  private drawList({ rows, empty, foot }: NonNullable<TabletView['list']>): void {
    const c = this.pen;
    c.fillStyle = '#0f1a22';
    c.fillRect(0, 0, W, H);
    write(c, 'Route', 20, BAR + 27, 24, CREAM, 600);
    write(c, foot, 110, BAR + 28, 17, SOFT, 500);
    if (!rows.length) write(c, empty, 20, BAR + 84, 19, SOFT, 500);
    rows.forEach((r, k) => {
      const { x, y, w, h } = rowBox(k);
      c.fillStyle = r.lit ? '#4a2340' : '#1b2a35';
      round(c, x, y, w, h, 9);
      const middle = y + h / 2 + 1;
      write(c, fitted(c, r.name, 300, 21), x + 16, middle, 21, CREAM, 600);
      write(c, r.text, x + 340, middle, 18, SOFT, 500);
      write(c, r.side, x + w - 78, middle, 18, CREAM, 600, 'right');
    });
  }

  private drawCard({ name, text, lines }: NonNullable<TabletView['card']>): void {
    const c = this.pen;
    c.fillStyle = 'rgba(20, 32, 42, 0.94)';
    round(c, CARD.x, CARD.y, CARD.w, CARD.h, 13);
    write(c, fitted(c, name, CARD.w - 84, 24), CARD.x + 18, CARD.y + 29, 24, CREAM, 600);
    write(c, text, CARD.x + 18, CARD.y + 59, 17, SOFT, 500);
    lines.slice(0, 6).forEach(([a, b], k) => {
      const y = CARD.y + 94 + k * 28;
      write(c, a, CARD.x + 18, y, 18, CREAM, 600);
      write(c, b, CARD.x + CARD.w - 18, y, 17, SOFT, 500, 'right');
    });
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
  weight = 600,
  align: CanvasTextAlign = 'left',
): void {
  c.font = `${weight} ${px}px ${FONT}`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillStyle = color;
  c.fillText(text, x, y);
}

/** Words on the chart have a light rim. */
function halo(
  c: Pen,
  text: string,
  x: number,
  y: number,
  px: number,
  color: string,
  align: CanvasTextAlign,
): void {
  c.font = `700 ${px}px ${FONT}`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineWidth = 4.5;
  c.strokeStyle = 'rgba(255, 253, 246, 0.92)';
  c.strokeText(text, x, y);
  c.fillStyle = color;
  c.fillText(text, x, y);
}

/** Shortens words that are too long for their place. */
function fitted(c: Pen, text: string, most: number, px: number): string {
  c.font = `600 ${px}px ${FONT}`;
  if (c.measureText(text).width <= most) return text;
  let short = text;
  while (short && c.measureText(`${short}…`).width > most) short = short.slice(0, -1).trimEnd();
  return `${short}…`;
}

function stroke(
  c: Pen,
  ends: readonly [readonly [number, number], readonly [number, number]],
  color: string,
  wide: number,
): void {
  c.strokeStyle = color;
  c.lineWidth = wide;
  c.beginPath();
  c.moveTo(...ends[0]);
  c.lineTo(...ends[1]);
  c.stroke();
}

function round(c: Pen, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}

function drawKey(c: Pen, k: TabletKey): void {
  c.fillStyle = k.lit ? AMBER : 'rgba(36, 53, 66, 0.95)';
  round(c, k.x, k.y, k.w, k.h, 10);
  const px = k.text.length < 2 ? 30 : 17;
  const ink = k.lit ? '#1c1508' : CREAM;
  write(c, k.text, k.x + k.w / 2, k.y + k.h / 2 + 1, px, ink, 600, 'center');
}

function drawCraft(c: Pen, x: number, y: number, turn: number): void {
  c.save();
  c.translate(x, y);
  c.rotate(turn);
  const half = [
    ...[0, -21, 3.4, -14, 4, -5, 21, 0, 21, 5, 3.8, 4.4, 2.8, 14, 9, 17.5, 9, 21, 0, 19.4],
  ];
  c.beginPath();
  for (let k = 0; k < half.length; k += 2) c.lineTo(half[k]!, half[k + 1]!);
  for (let k = half.length - 2; k >= 0; k -= 2) c.lineTo(-half[k]!, half[k + 1]!);
  c.closePath();
  c.lineWidth = 5;
  c.lineJoin = 'round';
  c.strokeStyle = '#fffdf6';
  c.stroke();
  c.fillStyle = '#10191d';
  c.fill();
  c.restore();
}
