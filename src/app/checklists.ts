import type { ControlPart } from '../render/cockpit/controls.ts';
import type { CheckItem, Checklist, CheckState } from '../data/aircraft/cessna-177b-checklists.ts';

/** One line as it is shown. */
export interface CheckLine {
  what: string;
  want: string;
  part: ControlPart | null;
  done: boolean;
}

export interface CheckView {
  name: string;
  index: number;
  count: number;
  /** One of the lists for trouble. */
  emergency: boolean;
  lines: CheckLine[];
}

/** Seconds that a finished list stays before the next one comes. */
const PAUSE = 1.6;

/** Goes through the lists of an aircraft and sees by itself what has been done. */
export class Checklists {
  index = 0;
  private normal = 0;
  /** How many of its first steps an item has seen, and which ones stay done. */
  private readonly seen = new Map<CheckItem, number>();
  private readonly kept = new Set<CheckItem>();
  private finished = 0;
  /** The list was complete when it came up: then it stays, or lists would rush by. */
  private stale = true;

  constructor(private readonly lists: readonly Checklist[]) {}

  /** `byHand`: the pilot works the levers of the engine. */
  items(byHand: boolean): CheckItem[] {
    return this.lists[this.index]!.items.filter((i) => byHand || !i.byHand);
  }

  /** Number of the first list for trouble; they stand behind all others. */
  private get trouble(): number {
    const first = this.lists.findIndex((l) => l.emergency);
    return first < 0 ? this.lists.length : first;
  }

  /** First and last list of the kind that is open. */
  private get kind(): [number, number] {
    const { trouble } = this;
    return this.index < trouble ? [0, trouble - 1] : [trouble, this.lists.length - 1];
  }

  /** One further or back, within the lists of its kind. */
  turn(step: number): void {
    const [first, last] = this.kind;
    this.go(Math.max(first, Math.min(last, this.index + step)));
  }

  /** To the lists for trouble, or back to where the flight is. */
  switch(emergency: boolean): void {
    if (emergency === this.index >= this.trouble) return;
    if (emergency) this.normal = this.index;
    this.go(emergency ? this.trouble : this.normal);
  }

  go(index: number): void {
    const next = Math.max(0, Math.min(this.lists.length - 1, index));
    if (next === this.index) return;
    this.index = next;
    this.forget();
  }

  /** Begins a list anew: what was tested before does not count. */
  forget(): void {
    for (const item of this.lists[this.index]!.items) {
      this.seen.delete(item);
      this.kept.delete(item);
    }
    this.finished = 0;
    this.stale = true;
  }

  private done(item: CheckItem, s: CheckState): boolean {
    if (this.kept.has(item)) return true;
    const steps = item.first ?? [];
    const at = this.seen.get(item) ?? 0;
    if (at < steps.length) {
      if (steps[at]!(s)) this.seen.set(item, at + 1);
      return false;
    }
    const done = item.done(s);
    if (done && item.once) this.kept.add(item);
    return done;
  }

  update(s: CheckState, byHand: boolean, dt: number): CheckView {
    const list = this.lists[this.index]!;
    const lines = this.items(byHand).map((item) => ({
      what: item.what,
      want: item.want,
      part: item.part ?? null,
      done: this.done(item, s),
    }));
    if (lines.every((l) => l.done)) {
      this.finished += dt;
      const { emergency } = this.lists[this.index]!;
      if (!this.stale && this.finished > PAUSE && !emergency) this.turn(1);
    } else {
      this.finished = 0;
      this.stale = false;
    }
    const [first, last] = this.kind;
    return {
      name: list.name,
      index: this.index - first,
      count: last - first + 1,
      emergency: list.emergency === true,
      lines,
    };
  }
}
