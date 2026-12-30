import { type FlightNews, type Look, Planner, type PlannerSetup } from './planner.ts';

export type Ask =
  { setup: PlannerSetup } | { look: Look } | { cancel: { ident: string; id: number } };

let planner: Planner | null = null;
let next: Look | null = null;
let busy = false;

/** Works on the newest look only, one plan after the other, so that a new one is heard in between. */
async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  while (planner && next) {
    const look = next;
    next = null;
    for (const _ of planner.look(look, (f: FlightNews) =>
      self.postMessage(f, { transfer: [f.rows.buffer] }),
    )) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  busy = false;
}

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  if ('setup' in data) planner = new Planner(data.setup);
  else if ('cancel' in data) planner?.cancel(data.cancel.ident, data.cancel.id);
  else next = data.look;
  void work();
};
