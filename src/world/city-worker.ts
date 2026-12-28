import { getData } from '../platform/data.ts';
import { buildCity, type CityMesh, readCity } from './city.ts';
import { settle } from './true-place.ts';

export interface CityJob {
  id: string;
  url: string;
  side: number;
  /** Latitude of the middle, rad. */
  lat: number;
}

export type CityAnswer = { id: string; mesh: CityMesh } | { id: string; error: string };

async function handle({ id, url, side, lat }: CityJob): Promise<void> {
  const reply = await getData(url);
  const city = await readCity(await reply.arrayBuffer());
  settle(city.corners, side, { lat });
  const mesh = buildCity(city, side);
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
