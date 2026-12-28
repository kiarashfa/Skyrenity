import { getData } from '../platform/data.ts';
import { buildParts, type PartsMesh } from './building-parts.ts';
import { sortHouses } from './building-shape.ts';
import { buildCity, type CityMesh, type CityPart, readCity } from './city.ts';
import { settle } from './true-place.ts';

interface Source {
  id: string;
  url: string;
  side: number;
  /** Latitude of the middle, rad. */
  lat: number;
}

/** Asks for the buildings of a map square, or for the parts of those in a small square of it. */
export interface CityJob extends Source {
  cell?: { cuts: number; column: number; row: number };
}

export type CityAnswer =
  | { id: string; mesh: CityMesh }
  | { id: string; parts: PartsMesh | null }
  | { id: string; error: string };

/** Squares whose parts were asked for last: their neighbors are next. */
const kept = new Map<string, Promise<CityPart>>();
const KEPT = 12;

async function load({ url, side, lat }: Source): Promise<CityPart> {
  const reply = await getData(url);
  const city = await readCity(await reply.arrayBuffer());
  settle(city.corners, side, { lat });
  sortHouses(city);
  return city;
}

function open(source: Source): Promise<CityPart> {
  const known = kept.get(source.url) ?? load(source);
  kept.delete(source.url);
  kept.set(source.url, known);
  known.catch(() => kept.delete(source.url));
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return known;
}

async function handle(job: CityJob): Promise<void> {
  const { id, side, cell } = job;
  if (cell) {
    const parts = buildParts(await open(job), side, cell.cuts, cell.column, cell.row);
    const buffers = parts
      ? [parts.place, parts.wall, parts.look, parts.stuff, parts.hide, parts.index]
      : [];
    self.postMessage({ id, parts } satisfies CityAnswer, {
      transfer: buffers.map((a) => a.buffer),
    });
    return;
  }
  const mesh = buildCity(await load(job), side);
  const { place, wall, look, index, heights, ends } = mesh;
  self.postMessage({ id, mesh } satisfies CityAnswer, {
    transfer: [place, wall, look, index, heights, ends].map((a) => a.buffer),
  });
}

self.onmessage = (e: MessageEvent<CityJob>) => {
  handle(e.data).catch((error: unknown) =>
    self.postMessage({ id: e.data.id, error: String(error) } satisfies CityAnswer),
  );
};
