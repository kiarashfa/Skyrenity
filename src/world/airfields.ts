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
  /**
   * From above, for the shadow of moving ones, m. Hull: nose, tail, half width, height. Wing and tailplane:
   * front and depth at the root, the same at the tip, half span, height.
   */
  outline?: { hull: number[]; wing: number[]; tail: number[] };
  /** Propellers: ahead, right, up and radius, m; how far they lean back, rad. */
  props?: number[][];
  /** Only airliners: the code of the type, and what is drawn on its skin. */
  icao?: string;
  skin?: AirlinerSkin;
}

/** Windows, doors and glass of an airliner, m ahead of the middle of its wing; see airliners.py. */
export interface AirlinerSkin {
  nose: number;
  /** Front and rear end of each row of windows, and the way from one to the next. */
  rows: [number, number][];
  pitch: number;
  doors: number[];
  exits: number[];
  /** Middle of the large door of a freighter. */
  freight: number | null;
  /** Foot, top and rear end of the cockpit's glass in half heights of the hull, and its kind. */
  eyes: [number, number, number, number];
}

/** What an airline brings to an airport. */
export interface Carrier {
  fleet: Readonly<Record<string, number>>;
  at: Readonly<Record<string, number>>;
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
  /** Number in the file of the airport. */
  place: number;
  kind: number;
  /** East, up, south and heading. */
  spot: [number, number, number, number];
  chance: number;
  /** Number of its airline in the list, if it has one. */
  carrier?: number;
}

/** Finds the entry at a share from 0 to 1 of a list with weights. */
function draw<T>(list: readonly T[], weight: (one: T) => number, share: number): T | undefined {
  let left = share * list.reduce((sum, one) => sum + weight(one), 0);
  return list.find((one) => weight(one) > 0 && (left -= weight(one)) < 0);
}

/** Chooses an aircraft for each place, always the same one. */
export function fillPlaces(
  header: AirfieldHeader,
  kinds: ParkedKind[],
  carriers: readonly Carrier[] = [],
  ident = '',
): Parked[] {
  const out: Parked[] = [];
  /** For each class of place the airlines that come here with such aircraft, and how often. */
  const visits = PLACES.map((place) => {
    const fitting = kinds.map((k, i) => ({ k, i })).filter(({ k }) => k.class === place && k.skin);
    return carriers.flatMap((c, carrier) => {
      const all = Object.values(c.fleet).reduce((sum, v) => sum + v, 0);
      const fleet = fitting.flatMap(({ k, i }) => {
        const many = c.fleet[k.name] ?? 0;
        return many > 0 ? [{ k, i, many }] : [];
      });
      const often =
        ((c.at[ident] ?? c.at['other'] ?? 0) * fleet.reduce((s, f) => s + f.many, 0)) / all;
      return often > 0 ? [{ carrier, fleet, often }] : [];
    });
  });
  for (const [number, [place, e, up, s, heading, chance]] of header.aircraft.entries()) {
    const fitting = kinds.map((k, i) => ({ k, i })).filter(({ k }) => k.class === PLACES[place]);
    const share = (chance & 255) / 256;
    const visit = draw(visits[place]!, (v) => v.often, share);
    const one = visit
      ? draw(visit.fleet, (f) => f.many, (chance >> 8) / 256)
      : draw(fitting, ({ k }) => k.often, share);
    if (!one) continue;
    // Whatever its size, its nose wheel stands on the mark.
    const on = WHEEL[place]! - one.k.wheel;
    const a = (heading * Math.PI) / 180;
    const spot: Parked['spot'] = [e + Math.sin(a) * on, up, s - Math.cos(a) * on, heading];
    out.push({
      place: number,
      kind: one.i,
      spot,
      chance: chance >> 8,
      ...(visit && { carrier: visit.carrier }),
    });
  }
  return out;
}
