import { counted, getData } from '../platform/data.ts';
import { DEG, type Geo, LocalFrame } from '../sim/math/geo.ts';
import { Airport, type AirportEntry, type AirportParts } from './airports.ts';
import type { AirportAnswer } from './airport-worker.ts';

/** Airports are fetched this close to the aircraft and let go beyond the second distance, m. */
const FETCH = 14_000;
const LEAVE = 18_000;
/** After a failed download, ms. */
const AGAIN = 10_000;

/** Fetches one airport file. The store does not mind how, so tests can do without a worker. */
export type AirportSource = (url: string) => Promise<AirportParts>;

/** The airports around the aircraft. An unpacked one takes about 15 MB, so far ones are not kept. */
export class AirportStore {
  /** Always the same list, changed in place. */
  readonly near: Airport[] = [];
  private readonly busy = new Map<string, Promise<void>>();
  private readonly pause = new Map<string, number>();
  private place: Geo | null = null;
  /** Bytes of the airports around the first place. */
  planned = 0;

  constructor(
    private readonly folder: string,
    private readonly entries: AirportEntry[],
    private readonly source: AirportSource,
  ) {}

  /** Lets go of far airports and asks for close ones. Resolves when those have arrived. */
  async around(place: Geo): Promise<void> {
    const first = !this.place;
    this.place = place;
    for (let k = this.near.length - 1; k >= 0; k--) {
      const { lat, lon } = this.near[k]!.header;
      if (this.distance(lat, lon) > LEAVE) this.near.splice(k, 1);
    }
    for (const e of this.entries) {
      if (this.distance(e.lat, e.lon) > FETCH || this.busy.has(e.ident)) continue;
      if (this.near.some((a) => a.header.ident === e.ident)) continue;
      if ((this.pause.get(e.ident) ?? 0) > performance.now()) continue;
      if (first) this.planned += e.bytes;
      this.busy.set(e.ident, this.bring(e));
    }
    await Promise.all(this.busy.values());
  }

  private async bring(e: AirportEntry): Promise<void> {
    try {
      const p = await this.source(this.folder + e.file);
      // The aircraft may have moved on, or been put somewhere else.
      if (this.distance(e.lat, e.lon) <= LEAVE) {
        this.near.push(new Airport(p.header, p.area, p.marks, p.tone));
      }
    } catch {
      this.pause.set(e.ident, performance.now() + AGAIN);
    }
    this.busy.delete(e.ident);
  }

  private distance(latDeg: number, lonDeg: number): number {
    const v = new LocalFrame({ ...this.place!, height: 0 }).toLocal({
      lat: latDeg * DEG,
      lon: lonDeg * DEG,
      height: 0,
    });
    return Math.hypot(v.x, v.z);
  }
}

export interface OpenAirports {
  store: AirportStore;
  entries: AirportEntry[];
  folder: string;
  dispose: () => void;
}

/** Opens the airports of a pack. A pack without airports is fine too. */
export async function openAirports(
  address: string,
  list: string | undefined,
): Promise<OpenAirports> {
  if (!list) {
    return {
      store: new AirportStore('', [], () => Promise.reject(new Error())),
      entries: [],
      folder: '',
      dispose: () => {},
    };
  }
  const reply = await getData(address + list);
  const entries = (await reply.json()) as AirportEntry[];
  const worker = counted(
    new Worker(new URL('./airport-worker.ts', import.meta.url), { type: 'module' }),
  );
  const waiting = new Map<number, { ok: (p: AirportParts) => void; no: (e: Error) => void }>();
  let last = 0;
  worker.onmessage = (e: MessageEvent<AirportAnswer>) => {
    const w = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if ('error' in e.data) w?.no(new Error(e.data.error));
    else w?.ok(e.data.parts);
  };
  const source: AirportSource = (url) =>
    new Promise((ok, no) => {
      waiting.set(++last, { ok, no });
      worker.postMessage({ id: last, url: new URL(url, location.href).href });
    });
  const folder = address + list.slice(0, list.lastIndexOf('/') + 1);
  return {
    store: new AirportStore(folder, entries, source),
    entries,
    folder,
    dispose: () => worker.terminate(),
  };
}
