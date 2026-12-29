/**
 * Remembers how things stand, so that they can be put back later. It walks through objects and copies
 * every number, list and flag it finds; nothing has to be written down by hand, and a new field is
 * remembered by itself. Objects stay the same ones: only what is in them goes back.
 */

/** Never change in flight, or belong to somebody else: data of the aircraft, the world, lists of stations. */
const ELSEWHERE = new Set([
  ...['data', 'world', 'stations', 'list', 'tuned', 'strips', 'rules'],
  ...['rule', 'places'],
]);
/** What the player has set stays as it is now. */
const CHOSEN = new Set(['help']);
/** Lists whose entries never change once they are in. */
const FACTS = new Set(['way', 'landings', 'plan', 'loaded', 'news']);

type Numbers = Float64Array | Float32Array | Int32Array | Uint8Array;
const isNumbers = (v: object): v is Numbers => ArrayBuffer.isView(v) && !(v instanceof DataView);

const alike = (a: Numbers, b: Numbers): boolean => {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
  return true;
};

export class Memory {
  private readonly kept = new Map<object, unknown>();

  /** What has not changed since `last` is shared with it. */
  constructor(roots: readonly object[], last: Memory | null = null) {
    for (const r of roots) this.walk(r, last);
  }

  private walk(o: object, last: Memory | null): void {
    if (this.kept.has(o)) return;
    if (isNumbers(o)) {
      const before = last?.kept.get(o) as Numbers | undefined;
      this.kept.set(o, before && alike(before, o) ? before : o.slice());
      return;
    }
    if (Array.isArray(o)) {
      this.kept.set(o, o.slice());
      for (const v of o) this.next(v, last);
      return;
    }
    if (o instanceof Map) {
      this.kept.set(o, [...o]);
      for (const v of o.values()) this.next(v, last);
      return;
    }
    if (o instanceof Set) {
      this.kept.set(o, [...o]);
      return;
    }
    const copy: Record<string, unknown> = {};
    this.kept.set(o, copy);
    for (const [key, v] of Object.entries(o)) {
      if (typeof v === 'function' || ELSEWHERE.has(key) || CHOSEN.has(key)) continue;
      copy[key] = v;
      if (FACTS.has(key) && Array.isArray(v)) this.kept.set(v, v.slice());
      else this.next(v, last);
    }
  }

  private next(v: unknown, last: Memory | null): void {
    if (typeof v === 'object' && v !== null) this.walk(v, last);
  }

  restore(): void {
    for (const [o, copy] of this.kept) {
      if (isNumbers(o)) o.set(copy as never);
      else if (Array.isArray(o)) o.splice(0, o.length, ...(copy as unknown[]));
      else if (o instanceof Map) {
        o.clear();
        for (const [k, v] of copy as [unknown, unknown][]) o.set(k, v);
      } else if (o instanceof Set) {
        o.clear();
        for (const v of copy as unknown[]) o.add(v);
      } else Object.assign(o, copy);
    }
  }

  /** Number of things remembered, for tests. */
  get size(): number {
    return this.kept.size;
  }
}

/** Seconds between two memories: close together for a while, then every third stays. */
const EACH = 1;
const CLOSE = 90;
const APART = 3;

interface Kept<T> {
  t: number;
  memory: Memory;
  more: T;
  /** Somebody asked for this moment, so it is not thinned out. */
  asked: boolean;
}

/** A row of memories of one flight. `more` holds what no object holds. */
export class History<T> {
  private readonly row: Kept<T>[] = [];

  constructor(
    private readonly roots: readonly object[],
    private readonly longest = 1800,
  ) {}

  clear(): void {
    this.row.length = 0;
  }

  /** Call often; it remembers when it is time to, or at once when that is asked for. */
  step(t: number, more: () => T, now = false): void {
    const last = this.row.at(-1);
    if (!now && last && t - last.t < EACH) return;
    this.row.push({
      t,
      memory: new Memory(this.roots, last?.memory ?? null),
      more: more(),
      asked: now,
    });
    while (this.row.length && t - this.row[0]!.t > this.longest) this.row.shift();
    // One that has just become old goes when the one before it is close.
    const old = this.row.findLastIndex((k) => t - k.t > CLOSE);
    if (old > 0 && old < this.row.length - 1) {
      const { t: at, asked } = this.row[old]!;
      if (!asked && at - this.row[old - 1]!.t < APART - 0.5) this.row.splice(old, 1);
    }
  }

  /** The time to which one would go for `t`, or null when nothing is that old. */
  before(t: number): number | null {
    return this.row.findLast((k) => k.t <= t)?.t ?? this.row[0]?.t ?? null;
  }

  /** Puts everything back to the last memory before `t` and forgets what came after it. */
  restore(t: number): Kept<T> | null {
    const k = Math.max(
      0,
      this.row.findLastIndex((m) => m.t <= t),
    );
    const found = this.row[k];
    if (!found) return null;
    found.memory.restore();
    this.row.length = k + 1;
    return found;
  }

  get count(): number {
    return this.row.length;
  }
}
