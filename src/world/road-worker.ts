import { getData } from '../platform/data.ts';
import { type CarWays, carWays } from './cars.ts';
import { type BridgeMesh, buildBridges, buildRoads, readRoads, type RoadMesh } from './roads.ts';
import { settle } from './true-place.ts';

export interface RoadJob {
  id: string;
  url: string;
  side: number;
  /** Latitude of the middle, rad. */
  lat: number;
  bridges: boolean;
  /** Northwestern corner and side on the whole map, in tiles of level 15. */
  west: number;
  north: number;
  wide: number;
}

export type RoadAnswer =
  | { id: string; roads: RoadMesh; ways: CarWays }
  | { id: string; bridges: BridgeMesh; ways: CarWays }
  | { id: string; error: string };

async function handle({ id, url, side, lat, bridges, west, north, wide }: RoadJob): Promise<void> {
  const reply = await getData(url);
  const part = await readRoads(await reply.arrayBuffer());
  // Ends of ways are known by their places in the file, which are the same in all squares.
  const filed = part.points.slice();
  settle(part.points, side, { lat });
  const ways = carWays(part, side, west, north, wide, filed);
  const more = Object.values(ways).map((a) => (a as Float32Array<ArrayBuffer>).buffer);
  if (bridges) {
    const mesh = buildBridges(part, side);
    self.postMessage({ id, bridges: mesh, ways } satisfies RoadAnswer, {
      transfer: [mesh.place.buffer, mesh.look.buffer, mesh.index.buffer, ...more],
    });
  } else {
    const mesh = buildRoads(part, side);
    self.postMessage({ id, roads: mesh, ways } satisfies RoadAnswer, {
      transfer: [mesh.ends.buffer, mesh.look.buffer, ...more],
    });
  }
}

self.onmessage = (e: MessageEvent<RoadJob>) => {
  handle(e.data).catch((error: unknown) =>
    self.postMessage({ id: e.data.id, error: String(error) } satisfies RoadAnswer),
  );
};
