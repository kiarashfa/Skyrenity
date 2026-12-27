import { type BridgeMesh, buildBridges, buildRoads, readRoads, type RoadMesh } from './roads.ts';

export interface RoadJob {
  id: string;
  url: string;
  side: number;
  bridges: boolean;
}

export type RoadAnswer =
  | { id: string; roads: RoadMesh }
  | { id: string; bridges: BridgeMesh }
  | { id: string; error: string };

async function handle({ id, url, side, bridges }: RoadJob): Promise<void> {
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`${reply.status} for ${url}`);
  const part = await readRoads(await reply.arrayBuffer());
  if (bridges) {
    const mesh = buildBridges(part, side);
    self.postMessage({ id, bridges: mesh } satisfies RoadAnswer, {
      transfer: [mesh.place.buffer, mesh.look.buffer, mesh.index.buffer],
    });
  } else {
    const mesh = buildRoads(part, side);
    self.postMessage({ id, roads: mesh } satisfies RoadAnswer, {
      transfer: [mesh.ends.buffer, mesh.look.buffer],
    });
  }
}

self.onmessage = (e: MessageEvent<RoadJob>) => {
  handle(e.data).catch((error: unknown) =>
    self.postMessage({ id: e.data.id, error: String(error) } satisfies RoadAnswer),
  );
};
