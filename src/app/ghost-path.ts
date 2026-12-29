import type { GhostPoint } from '../game/ghost.ts';
import type { FlightRecorder } from '../sim/flight/recorder.ts';
import { DEG } from '../sim/math/geo.ts';

const EACH = 0.25;

/** A part of the recorded flight as the run of a ghost; its clock begins at `zero`. */
export function pathOf(
  recorder: FlightRecorder,
  { zero, from, to }: { zero: number; from: number; to: number },
  flapsMax: number,
): GhostPoint[] {
  const out: GhostPoint[] = [];
  const add = (t: number) => {
    const row = recorder.at(t);
    if (!row) return;
    out.push({
      t: t - zero,
      at: recorder.place(row),
      heading: row.headingDeg * DEG,
      pitch: row.pitchDeg * DEG,
      bank: row.bankDeg * DEG,
      flaps: (row.flapsDeg * DEG) / flapsMax,
    });
  };
  for (let t = Math.max(from, zero, recorder.oldest); t < to; t += EACH) add(t);
  add(to);
  return out;
}
