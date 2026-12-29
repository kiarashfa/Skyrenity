import type { Landed, Moment } from './flight-watch.ts';
import { type LandingRules, offZone } from './landing.ts';
import { pathAbove } from './runways.ts';

/** A word on the way itself: at which moment, what happened, and whether it was worth a warning. */
export interface Mark {
  at: number;
  title: string;
  text: string;
  warn: boolean;
}

const FT = 0.3048;
const feet = (m: number) => Math.round(Math.abs(m) / FT / 5) * 5;
/** Two marks need this many moments between them, or their words lie over each other. */
const APART = 14;

/** Up to four moments of an approach that tell its story. */
export function marksOf({ way, landing: l }: Landed, r: LandingRules): Mark[] {
  if (way.length < 8 || !l.runway) return [];
  const out: Mark[] = [];
  const high = (w: Moment) => w.above - pathAbove(w.past, l.length);
  const fast = (w: Moment) => w.kt - l.aimKt;
  /** The moment before the last part in which something was largest. */
  const most = (of: (w: Moment) => number) => {
    let best = -1;
    way.forEach((w, k) => {
      if (w.past > -350 || w.down) return;
      if (best < 0 || Math.abs(of(w)) > Math.abs(of(way[best]!))) best = k;
    });
    return best;
  };
  const path = most(high);
  if (path >= 0) {
    const off = high(way[path]!);
    if (off > 14 || off < -11) {
      const word = off > 0 ? 'High' : 'Low';
      const text = `${feet(off)} ft ${off > 0 ? 'above' : 'below'} the path, ${Math.round(way[path]!.kt)} kt`;
      out.push({ at: path, title: word, text, warn: true });
    } else {
      const middle = Math.floor(way.findIndex((w) => w.past > -350) / 2);
      if (middle > 0) {
        const text = `never more than ${Math.max(5, feet(off))} ft off`;
        out.push({ at: middle, title: 'On the path', text, warn: false });
      }
    }
  }
  const quick = most(fast);
  if (quick >= 0) {
    const off = fast(way[quick]!);
    if (off > r.fast.good + 5 || off < -r.slow.good - 3) {
      const text = `${Math.round(way[quick]!.kt)} kt, aim for ${Math.round(l.aimKt)}`;
      out.push({ at: quick, title: off > 0 ? 'Fast' : 'Slow', text, warn: true });
    }
  }
  const edge = way.findIndex((w) => w.past >= 0);
  const touch = way.findIndex((w) => w.down);
  if (edge > 0 && touch > edge) {
    const off = l.edgeKt - l.aimKt;
    const warn = off > r.fast.good || off < -r.slow.good;
    const text = warn
      ? `${Math.round(Math.abs(off))} kt ${off > 0 ? 'fast' : 'slow'}`
      : `${Math.round(l.edgeKt)} kt, just right`;
    out.push({ at: edge, title: 'Over the threshold', text, warn });
  }
  if (touch >= 0) {
    const off = offZone(l);
    const place =
      l.past < 0
        ? 'too early'
        : off
          ? `${Math.round(Math.abs(off) / FT)} ft ${off > 0 ? 'long' : 'short'}`
          : 'in the zone';
    const text = `${place}, ${Math.round((l.sink / FT) * 60)} ft/min`;
    out.push({ at: touch, title: 'Touchdown', text, warn: l.past < 0 || Math.abs(off) > 120 });
  }
  // The later one of two that are too close tells more.
  return out
    .toSorted((a, b) => a.at - b.at)
    .filter((m, k, all) => !all[k + 1] || all[k + 1]!.at - m.at >= APART);
}
