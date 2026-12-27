import { buildCity, type CityMesh, readCity } from './city.ts';

export interface CityJob {
  id: string;
  url: string;
  side: number;
}

export type CityAnswer = { id: string; mesh: CityMesh } | { id: string; error: string };

async function handle({ id, url, side }: CityJob): Promise<void> {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`${reply.status} for ${url}`);
  const mesh = buildCity(await readCity(await reply.arrayBuffer()), side);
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
