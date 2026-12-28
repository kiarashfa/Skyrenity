/** Classes of places for aircraft in the order of scripts/pipeline/airfield.py. */
export const PLACES = ['small', 'twin', 'business', 'jet', 'heavy'] as const;
/** Where the nose wheel stands on such a place, m ahead of its middle. */
const WHEEL = [1.75, 3.7, 5.0, 12.8, 22.3];

/** A kind of aircraft, see scripts/pipeline/parked.py. */
export interface ParkedKind {
  name: string;
  class: string;
  /** How often it stands on a place of its class, against the others. */
  often: number;
  length: number;
  wheel: number;
  body: [number, number];
  fin: [number, number, number, number];
  from: number;
  triangles: number;
}

export interface AirfieldHeader {
  corners: number;
  triangles: number;
  /** Triangles without the thin parts, which come last. */
  thick: number;
  /**
   * Class of place, east, up and south of the airport's origin (m), heading (degrees), a number by
   * chance from 0 to 65535. Which aircraft stands there in which colors is decided here, not in the file.
   */
  aircraft: [number, number, number, number, number, number][];
  /** East, up, south, heading of a landing aircraft, angle at which red turns to white (degrees). */
  lamps: [number, number, number, number, number][];
  /** Rings that hold the cloth of the windsocks: east, up, south. */
  socks?: [number, number, number][];
  /** Boats at piers: east, south (m), heading (degrees), length (m), a number by chance. */
  boats?: [number, number, number, number, number][];
}

/** What stands on an airport, see scripts/pipeline/airfield.py. */
export interface Airfield {
  header: AirfieldHeader;
  places: Float32Array<ArrayBuffer>;
  colors: Uint8Array<ArrayBuffer>;
  faces: Uint32Array<ArrayBuffer>;
}

export async function readAirfield(buffer: ArrayBuffer): Promise<Airfield> {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x314f4b53) throw new Error('Not an airfield file');
  const length = head.getUint32(4, true);
  const text = new TextDecoder().decode(new Uint8Array(buffer, 8, length));
  const header = JSON.parse(text) as AirfieldHeader;
  const stream = new Blob([new Uint8Array(buffer, 8 + length)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = await new Response(stream).arrayBuffer();
  const { corners: n, triangles } = header;
  if (raw.byteLength !== 16 * n + 12 * triangles) throw new Error('An airfield file is damaged');
  return {
    header,
    places: new Float32Array(raw, 0, 3 * n),
    colors: new Uint8Array(raw, 12 * n, 4 * n),
    faces: new Uint32Array(raw, 16 * n),
  };
}

export interface Parked {
  kind: number;
  /** East, up, south and heading. */
  spot: [number, number, number, number];
  chance: number;
}

/** Chooses an aircraft for each place, always the same one. */
export function fillPlaces(header: AirfieldHeader, kinds: ParkedKind[]): Parked[] {
  const out: Parked[] = [];
  for (const [place, e, up, s, heading, chance] of header.aircraft) {
    const fitting = kinds.map((k, i) => ({ k, i })).filter(({ k }) => k.class === PLACES[place]);
    let left = ((chance & 255) / 256) * fitting.reduce((sum, { k }) => sum + k.often, 0);
    const one = fitting.find(({ k }) => (left -= k.often) < 0);
    if (!one) continue;
    // Whatever its size, its nose wheel stands on the mark.
    const on = WHEEL[place]! - one.k.wheel;
    const a = (heading * Math.PI) / 180;
    const spot: Parked['spot'] = [e + Math.sin(a) * on, up, s - Math.cos(a) * on, heading];
    out.push({ kind: one.i, spot, chance: chance >> 8 });
  }
  return out;
}
