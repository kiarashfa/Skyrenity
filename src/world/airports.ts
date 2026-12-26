import { DEG, type Geo, LocalFrame, type Vec3 } from '../sim/math/geo.ts';

export interface AirportEntry {
  ident: string;
  name: string;
  lat: number;
  lon: number;
  file: string;
  bytes: number;
}

export interface Runway {
  ends: { name: string; lat: number; lon: number; displacedFt: number }[];
  /** First end and direction in the space of the airport, meters. */
  start: [number, number];
  way: [number, number];
  length: number;
  width: number;
  /** First row and number of rows in the picture of the paint. */
  band: [number, number];
}

export interface AirportHeader {
  ident: string;
  name: string;
  lat: number;
  lon: number;
  /** Heading of the x axis; y points to its left. */
  headingDeg: number;
  /** Corner with the smallest x and y. */
  low: [number, number];
  cell: number;
  size: [number, number];
  lineWidth: number;
  marks: { cell: number; before: number; margin: number; size: [number, number] };
  tone: { cell: number; size: [number, number] };
  runways: Runway[];
}

/** An airport as distance maps, see scripts/pipeline/airports.py for the layout. */
export class Airport {
  /** The flat space around it: east, up, south. */
  readonly frame: LocalFrame;
  private readonly sin: number;
  private readonly cos: number;

  constructor(
    readonly header: AirportHeader,
    readonly area: Uint8Array<ArrayBuffer>,
    readonly marks: Uint8Array<ArrayBuffer>,
    readonly tone: Uint8Array<ArrayBuffer>,
  ) {
    this.frame = new LocalFrame({ lat: header.lat * DEG, lon: header.lon * DEG, height: 0 });
    this.sin = Math.sin(header.headingDeg * DEG);
    this.cos = Math.cos(header.headingDeg * DEG);
  }

  /** A place in the space of the airport as geographic position. */
  place(x: number, y: number): Geo {
    const east = x * this.sin - y * this.cos;
    const north = x * this.cos + y * this.sin;
    return this.frame.toGeo({ x: east, y: 0, z: -north });
  }

  /** The other way round: x along the longest runway, y to its left. */
  locate(p: Geo): { x: number; y: number } {
    const v: Vec3 = this.frame.toLocal({ lat: p.lat, lon: p.lon, height: 0 });
    return { x: v.x * this.sin - v.z * this.cos, y: -v.x * this.cos - v.z * this.sin };
  }

  /** Meters to the edge of the pavement, positive on it; null outside of the mapped area. */
  pavement(p: Geo): number | null {
    // Cheap rejection first: the wheels ask many times a second.
    if (Math.abs(p.lat - this.frame.anchor.lat) > 1e-3) return null;
    const { x, y } = this.locate(p);
    const { low, cell, size, runways } = this.header;
    // Runways exactly, not from cells.
    for (const r of runways) {
      const [dx, dy] = [x - r.start[0], y - r.start[1]];
      const s = dx * r.way[0] + dy * r.way[1];
      const t = dy * r.way[0] - dx * r.way[1];
      const inside = Math.min(s, r.length - s, r.width / 2 - Math.abs(t));
      if (inside > 0) return inside;
    }
    const fx = (x - low[0]) / cell - 0.5;
    const fy = (y - low[1]) / cell - 0.5;
    const [i, j] = [Math.floor(fx), Math.floor(fy)];
    if (i < 0 || j < 0 || i >= size[0] - 1 || j >= size[1] - 1) return null;
    const at = (a: number, b: number) => this.area[4 * (b * size[0] + a)]!;
    const [tx, ty] = [fx - i, fy - j];
    const low_ = at(i, j) * (1 - tx) + at(i + 1, j) * tx;
    const high = at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx;
    return ((low_ * (1 - ty) + high * ty - 128) / 127) * 8 * cell;
  }
}

/** Undoes the packing of one airport file. */
export async function readAirport(buffer: ArrayBuffer): Promise<Airport> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x31414b53) throw new Error('Not an airport file');
  const length = head.getUint32(4, true);
  const text = new TextDecoder().decode(new Uint8Array(buffer, 8, length));
  const header = JSON.parse(text) as AirportHeader;
  const stream = new Blob([new Uint8Array(buffer, 8 + length)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const data = new Uint8Array(await new Response(stream).arrayBuffer());
  let from = 0;
  const image = ([w, h]: [number, number], parts: number) => {
    const out = new Uint8Array(w * h * parts);
    for (let p = 0; p < parts; p++) {
      for (let j = 0; j < h; j++) {
        // Each byte is stored as the difference to its left neighbor.
        let v = 0;
        for (let i = 0, k = j * w * parts + p; i < w; i++, k += parts) {
          v = (v + data[from++]!) & 255;
          out[k] = v;
        }
      }
    }
    return out;
  };
  const area = image(header.size, 4);
  const marks = image(header.marks.size, 2);
  return new Airport(header, area, marks, image(header.tone.size, 4));
}

/** Loads the airports of a pack. A pack without airports is fine too. */
export async function loadAirports(address: string, list: string | undefined): Promise<Airport[]> {
  if (!list) return [];
  const folder = address + list.slice(0, list.lastIndexOf('/') + 1);
  const reply = await fetch(address + list);
  if (!reply.ok) throw new Error('The airports could not be loaded.');
  const entries = (await reply.json()) as AirportEntry[];
  return Promise.all(
    entries.map(async (e) => {
      const file = await fetch(folder + e.file);
      if (!file.ok) throw new Error('The airports could not be loaded.');
      return readAirport(await file.arrayBuffer());
    }),
  );
}
