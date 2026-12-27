import { type AirportParts, unpackAirport } from './airports.ts';

export interface AirportJob {
  id: number;
  url: string;
}

export type AirportAnswer = { id: number; parts: AirportParts } | { id: number; error: string };

async function handle({ id, url }: AirportJob): Promise<void> {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`${reply.status} for ${url}`);
  const parts = await unpackAirport(await reply.arrayBuffer());
  const { area, marks, tone } = parts;
  self.postMessage({ id, parts } satisfies AirportAnswer, {
    transfer: [area.buffer, marks.buffer, tone.buffer],
  });
}

self.onmessage = (e: MessageEvent<AirportJob>) => {
  handle(e.data).catch((error: unknown) =>
    self.postMessage({ id: e.data.id, error: String(error) } satisfies AirportAnswer),
  );
};
