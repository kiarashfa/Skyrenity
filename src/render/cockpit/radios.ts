import type { Cells } from './dials.ts';

/**
 * Faces of the radios. Places are shares of the face from its lower left corner, sizes of letters
 * shares of its height, knobs have their radius in meters.
 */
export interface RadioFace {
  /** Width and height, m. */
  size: [number, number];
  words: [text: string, u: number, v: number, size: number][];
  /** Displays: corners, text, and whether it shines. */
  windows: [u0: number, v0: number, u1: number, v1: number, text: string, lit: boolean][];
  digits?: [u: number, v: number, text: string][];
  knobs: [u: number, v: number, radius: number, legend: string][];
  switches: [u: number, v: number, legend: string][];
  lamps: [u: number, v: number, color: string, letter: string][];
}
export type Radios = Record<string, RadioFace>;

/** What a radio shows now. */
export interface RadioState {
  /** Text of each display, in the order of the windows. */
  texts?: string[];
  /** Letters that a wheel brings up. */
  digits?: string;
  /** Lit words of a display: 0 is dark, 1 waits, 2 is on. */
  lights?: Record<string, number>;
}

type Pen = OffscreenCanvasRenderingContext2D;

const INK = '#d9d6ca';
const PLATE = '#1c1d1f';
const FONT = "'Helvetica Neue', Arial, sans-serif";

/** Which of the seven bars each digit lights: top, upper right, lower right, bottom, lower left, upper left, middle. */
const BARS: Record<string, string> = {
  '0': '1111110',
  '1': '0110000',
  '2': '1101101',
  '3': '1111001',
  '4': '0110011',
  '5': '1011011',
  '6': '1011111',
  '7': '1110000',
  '8': '1111111',
  '9': '1111011',
  '-': '0000001',
};

/** A row of light bars, as radios of the time showed their digits. Dark bars stay faintly visible. */
function sevenBars(c: Pen, text: string, x: number, y: number, tall: number): void {
  const wide = tall * 0.52;
  const gap = tall * 0.24;
  const bar = tall * 0.115;
  const digits = [...text].filter((d) => d !== '.').length;
  const dots = text.length - digits;
  let at = x - (digits * wide + (digits - 1) * gap + dots * gap * 0.5) / 2;
  c.save();
  c.lineWidth = bar;
  c.lineCap = 'round';
  c.transform(1, 0, -0.09, 1, y * 0.09, 0);
  for (const d of text) {
    if (d === '.') {
      c.fillStyle = '#ff5a26';
      c.beginPath();
      c.arc(at - gap * 0.35, y + tall / 2, bar * 0.75, 0, 7);
      c.fill();
      at += gap * 0.5;
      continue;
    }
    const [l, r, t, m, b] = [at, at + wide, y - tall / 2, y, y + tall / 2];
    const e = bar * 0.75;
    const lines = [
      [l + e, t, r - e, t],
      [r, t + e, r, m - e],
      [r, m + e, r, b - e],
      [l + e, b, r - e, b],
      [l, m + e, l, b - e],
      [l, t + e, l, m - e],
      [l + e, m, r - e, m],
    ];
    lines.forEach(([x0, y0, x1, y1], k) => {
      c.strokeStyle = BARS[d]?.[k] === '1' ? '#ff5a26' : '#1d0906';
      c.beginPath();
      c.moveTo(x0!, y0!);
      c.lineTo(x1!, y1!);
      c.stroke();
    });
    at += wide + gap;
  }
  c.restore();
}

function write(c: Pen, text: string, x: number, y: number, px: number): void {
  c.font = `bold ${px}px ${FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y + px * 0.05);
}

/** Words of a display with lamps behind them: a row of modes, and a second one below. */
function litWords(c: Pen, text: string, lights: Record<string, number>, at: Box): void {
  const [x0, y0, w, h] = at;
  const first = text.split(' ').filter((t) => t !== 'GS');
  const draw = (word: string, x: number, y: number) => {
    c.fillStyle = ['#2b1409', '#8a3d12', '#ff9a3c'][lights[word] ?? 0]!;
    write(c, word, x, y, h * 0.36);
  };
  first.forEach((word, k) => draw(word, x0 + w * (0.1 + 0.2 * k), y0 + h * 0.3));
  draw('AP', x0 + w * 0.1, y0 + h * 0.74);
  draw('GS', x0 + w * 0.5, y0 + h * 0.74);
}

type Box = [x: number, y: number, width: number, height: number];

export function drawRadio(c: Pen, cell: Box, r: RadioFace, state: RadioState = {}): void {
  const [x0, y0, w, h] = cell;
  const scale = w / r.size[0];
  const at = (u: number, v: number): [number, number] => [u * w, (1 - v) * h];
  c.save();
  c.beginPath();
  c.rect(x0, y0, w, h);
  c.clip();
  c.translate(x0, y0);
  c.fillStyle = PLATE;
  c.fillRect(0, 0, w, h);
  c.strokeStyle = c.fillStyle = INK;
  for (const [text, u, v, size] of r.words) write(c, text, ...at(u, v), size * h * 0.92);
  for (const [u, v, radius, legend] of r.knobs) {
    const [x, y] = at(u, v);
    const px = radius * scale;
    const choices = legend.split(' ').filter(Boolean);
    c.lineWidth = 2.2;
    if (choices.length > 1) {
      // A choice for each click, written around the knob.
      choices.forEach((word, k) => {
        const a = ((k / (choices.length - 1) - 0.5) * 150 * Math.PI) / 180;
        const [dx, dy] = [Math.sin(a), -Math.cos(a)];
        c.beginPath();
        c.moveTo(x + dx * px * 1.2, y + dy * px * 1.2);
        c.lineTo(x + dx * px * 1.4, y + dy * px * 1.4);
        c.stroke();
        write(c, word, x + dx * px * 1.78, y + dy * px * 1.75, h * 0.078);
      });
    } else {
      for (let k = -5; k <= 5; k++) {
        const a = (k * 27 * Math.PI) / 180;
        c.beginPath();
        c.moveTo(x + Math.sin(a) * px * 1.22, y - Math.cos(a) * px * 1.22);
        c.lineTo(x + Math.sin(a) * px * 1.34, y - Math.cos(a) * px * 1.34);
        c.stroke();
      }
      if (legend) write(c, legend, x, y + px * 1.62, Math.max(15, h * 0.05));
    }
  }
  for (const [u, v, legend] of r.switches) {
    if (!legend) continue;
    const [x, y] = at(u, v);
    write(c, legend, x, y - 0.0088 * scale, h * 0.092);
  }
  for (const [k, [u, v, text]] of (r.digits ?? []).entries()) {
    const [x, y] = at(u, v);
    c.fillStyle = '#050506';
    c.fillRect(x - h * 0.12, y - h * 0.13, h * 0.24, h * 0.26);
    c.fillStyle = INK;
    write(c, state.digits?.[k] ?? text, x, y, h * 0.23);
  }
  for (const [u, v, color, letter] of r.lamps) {
    const [x, y] = at(u, v);
    const px = 0.0034 * scale;
    const shade = c.createRadialGradient(x - px * 0.3, y - px * 0.4, 0, x, y, px * 1.2);
    shade.addColorStop(0, color);
    shade.addColorStop(1, '#15110c');
    c.fillStyle = shade;
    c.globalAlpha = 0.55;
    c.fillRect(x - px, y - px, 2 * px, 2 * px);
    c.globalAlpha = 1;
    c.fillStyle = '#0b0b0c';
    write(c, letter, x, y, px * 1.15);
    c.fillStyle = INK;
  }
  for (const [k, [u0, v0, u1, v1, text, lit]] of r.windows.entries()) {
    const [a, b] = [at(u0, v1), at(u1, v0)];
    c.fillStyle = lit ? '#080303' : '#0a0a0b';
    c.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    const [x, y, tall] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, b[1] - a[1]];
    if (lit && text.includes(' ')) {
      litWords(c, text, state.lights ?? {}, [a[0], a[1], b[0] - a[0], tall]);
    } else if (lit) sevenBars(c, state.texts?.[k] ?? text, x, y, tall * 0.56);
    else {
      c.fillStyle = '#5d5b54';
      c.save();
      c.font = `bold ${tall * 0.42}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(text, x, y, (b[0] - a[0]) * 0.94);
      c.restore();
    }
    c.fillStyle = INK;
  }
  c.restore();
}

export function drawRadios(c: Pen, cells: Cells, radios: Radios): void {
  for (const [name, face] of Object.entries(radios)) {
    const cell = cells[name];
    if (cell) drawRadio(c, cell, face);
  }
}

/** The card of the compass, unrolled. Read from the side of the pilot it grows to the left. */
export function drawCompass(c: Pen, cells: Cells): void {
  const cell = cells['compass'];
  if (!cell) return;
  const [x0, y0, w, h] = cell;
  c.save();
  c.beginPath();
  c.rect(x0, y0, w, h);
  c.clip();
  c.fillStyle = '#0a0a0b';
  c.fillRect(x0, y0, w, h);
  c.fillStyle = '#efece0';
  for (let deg = 0; deg <= 360; deg += 5) {
    const x = x0 + w * (1 - deg / 360);
    const long = deg % 10 === 0;
    c.fillRect(x - (long ? 1.4 : 0.9), y0 + h * 0.66, long ? 2.8 : 1.8, h * (long ? 0.3 : 0.2));
  }
  const names = ['N', '3', '6', 'E', '12', '15', 'S', '21', '24', 'W', '30', '33', 'N'];
  names.forEach((text, k) => {
    write(c, text, x0 + w * (1 - k / 12), y0 + h * 0.35, h * (k % 3 ? 0.42 : 0.56));
  });
  c.restore();
}
