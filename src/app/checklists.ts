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
  lines: CheckLine[];
}

/** Seconds that a finished list stays before the next one comes. */
const PAUSE = 1.6;

/** Goes through the lists of an aircraft and sees by itself what has been done. */
export class Checklists {
  index = 0;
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
      if (!this.stale && this.finished > PAUSE && this.index < this.lists.length - 1) {
        this.go(this.index + 1);
      }
    } else {
      this.finished = 0;
      this.stale = false;
    }
    return { name: list.name, index: this.index, count: this.lists.length, lines };
  }
}
