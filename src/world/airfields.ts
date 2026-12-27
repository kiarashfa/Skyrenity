/** Kinds of parked aircraft in the order of scripts/pipeline/parked.py. */
export const PARKED = ['high', 'low', 'twin', 'business', 'jet', 'heavy'] as const;

export interface AirfieldHeader {
  corners: number;
  triangles: number;
  /** Triangles without the thin parts, which come last. */
  thick: number;
  /** Kind, east, up and south of the airport's origin (m), heading (degrees), number for the paint. */
  aircraft: [number, number, number, number, number, number][];
  /** East, up, south, heading of a landing aircraft, angle at which red turns to white (degrees). */
  lamps: [number, number, number, number, number][];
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
