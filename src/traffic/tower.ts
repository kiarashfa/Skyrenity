import type { End } from './ways.ts';

/** Why a runway is taken. */
export type Use = 'land' | 'leave' | 'cross';

interface Entry {
  runway: number;
  from: number;
  to: number;
  use: Use;
  heavy: boolean;
  by: number;
  /** When it is where other runways cross. */
  over: Span;
}
/** Begin and end, s. */
export type Span = readonly [from: number, to: number];

/** After a heavy aircraft the air stays rough for the next one, s. */
const WAKE = 70;
/** Room before and after each use, s. */
const SLACK = 6;

/** Who has which runway when. Nobody enters a runway without an entry in here. */
export class Tower {
  readonly entries: Entry[] = [];
  /** For each runway all that cross it, one bit each. */
  private readonly across: number[] = [];

  constructor(ends: readonly End[]) {
    const first = ends.filter((_, k) => k % 2 === 0);
    for (const a of first) {
      let bits = 0;
      for (const b of first) {
        const den = a.way[0] * b.way[1] - a.way[1] * b.way[0];
        if (a === b || Math.abs(den) < 0.05) continue;
        const [dx, dy] = [b.from[0] - a.from[0], b.from[1] - a.from[1]];
        const s = (dx * b.way[1] - dy * b.way[0]) / den;
        const t = (dx * a.way[1] - dy * a.way[0]) / den;
        if (s > -50 && s < a.length + 50 && t > -50 && t < b.length + 50) bits |= 1 << b.runway;
      }
      this.across[a.runway] = bits;
    }
  }

  /** Whether one runway may be used in this time. */
  free(
    runway: number,
    from: number,
    to: number,
    use: Use,
    by: number,
    over: Span = [from, to],
  ): boolean {
    for (const e of this.entries) {
      if (e.by === by) continue;
      const same = e.runway === runway;
      const crossing =
        use !== 'cross' && e.use !== 'cross' && (this.across[runway]! >> e.runway) & 1;
      if (!same) {
        if (crossing && over[0] < e.over[1] + SLACK && over[1] > e.over[0] - SLACK) return false;
        continue;
      }
      const wake = e.heavy && use !== 'cross' && e.use !== 'cross' ? WAKE : 0;
      if (from < e.to + SLACK + wake && to > e.from - SLACK) return false;
    }
    return true;
  }

  /** The same for all runways of a mask. */
  allFree(mask: number, from: number, to: number, use: Use, by: number, over?: Span): boolean {
    for (let r = 0; mask >> r; r++) {
      if ((mask >> r) & 1 && !this.free(r, from, to, use, by, over)) return false;
    }
    return true;
  }

  take(
    mask: number,
    from: number,
    to: number,
    use: Use,
    heavy: boolean,
    by: number,
    over: Span = [from, to],
  ): void {
    for (let r = 0; mask >> r; r++) {
      if ((mask >> r) & 1) this.entries.push({ runway: r, from, to, use, heavy, by, over });
    }
  }

  /** Gives back what one flight has booked from a time on. */
  drop(by: number, from = -Infinity): void {
    for (let k = this.entries.length - 1; k >= 0; k--) {
      const e = this.entries[k]!;
      if (e.by === by && e.to > from) this.entries.splice(k, 1);
    }
  }

  forget(before: number): void {
    for (let k = this.entries.length - 1; k >= 0; k--) {
      if (this.entries[k]!.to < before) this.entries.splice(k, 1);
    }
  }
}
