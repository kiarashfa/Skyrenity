import { lengthOf, type Line } from './line.ts';

/** How much a line matters: small talk of others, an answer, the own voice, a warning. */
export const CHAT = 0;
export const ANSWER = 1;
export const OWN = 2;
export const URGENT = 3;

export interface Said {
  id: number;
  /** Who speaks: `me`, a station, or another aircraft. The same name always has the same voice. */
  voice: string;
  /** Name above the caption. */
  who: string;
  line: Line;
  khz: number;
  rank: number;
  /** Not worth saying after this time, s. */
  until: number;
  /** When it began, and how long it takes. */
  from: number;
  seconds: number;
}
type Wish = Pick<Said, 'voice' | 'who' | 'line' | 'khz'> & { rank: number; age?: number };

/** Pause between two speakers, s. */
const BREATH = 0.45;
const KEPT = 6;

/**
 * One queue for all that is spoken. Only one speaks at a time; a warning cuts in, and what has become too
 * old is never said. Plain data, so a flight that goes back in time takes it along.
 */
export class Channel {
  now: Said | null = null;
  readonly waiting: Said[] = [];
  /** The last lines, the newest at the end. */
  readonly heard: Said[] = [];
  private count = 0;
  private free = 0;

  say(w: Wish, time: number): Said {
    const said: Said = {
      ...w,
      id: ++this.count,
      until: time + (w.age ?? [6, 40, 20, 8][w.rank]!),
      from: 0,
      seconds: lengthOf(w.line),
    };
    if (w.rank === URGENT) {
      // Whoever speaks is cut off, and nobody goes on with small talk.
      this.now = null;
      this.free = time;
      this.drop((o) => o.rank < OWN);
    }
    if (w.rank === OWN) {
      this.drop((o) => o.rank === CHAT);
      if (this.now?.rank === CHAT) this.now = null;
    }
    const at = this.waiting.findIndex((o) => o.rank < w.rank);
    this.waiting.splice(at < 0 ? this.waiting.length : at, 0, said);
    this.step(time);
    return said;
  }

  drop(which: (s: Said) => boolean): void {
    for (let k = this.waiting.length - 1; k >= 0; k--) {
      if (which(this.waiting[k]!)) this.waiting.splice(k, 1);
    }
  }

  /** Nobody speaks and nobody waits to. */
  quiet(time: number): boolean {
    return !this.now && !this.waiting.length && time >= this.free;
  }

  step(time: number): void {
    if (this.now && time >= this.now.from + this.now.seconds) {
      this.free = this.now.from + this.now.seconds + BREATH;
      this.now = null;
    }
    if (this.now || time < this.free) return;
    this.drop((s) => s.until < time);
    const next = this.waiting.shift();
    if (!next) return;
    next.from = time;
    this.now = next;
    this.heard.push(next);
    if (this.heard.length > KEPT) this.heard.shift();
  }

  clear(): void {
    this.now = null;
    this.waiting.length = this.heard.length = 0;
    this.free = 0;
  }
}
