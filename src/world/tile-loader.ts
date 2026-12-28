import { counted } from '../platform/data.ts';
import type { TileFailure, TileJob, TileResult } from './tile-worker.ts';

interface Waiting {
  job: TileJob;
  priority: number;
  done: (r: TileResult | null) => void;
}

/** Loads and unpacks tiles in a few workers, most urgent first. */
export class TileLoader {
  private readonly workers: { worker: Worker; busy: number }[] = [];
  private readonly queue = new Map<number, Waiting>();
  private readonly running = new Map<number, Waiting>();
  readonly stats = { loaded: 0, bytes: 0, workMs: 0, failed: 0 };

  constructor(count = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 4))) {
    for (let i = 0; i < count; i++) {
      const worker = counted(
        new Worker(new URL('./tile-worker.ts', import.meta.url), { type: 'module' }),
      );
      const slot = { worker, busy: 0 };
      worker.onmessage = (e: MessageEvent<TileResult | TileFailure>) => {
        slot.busy--;
        const w = this.running.get(e.data.id);
        this.running.delete(e.data.id);
        if ('error' in e.data) {
          this.stats.failed++;
          w?.done(null);
        } else {
          this.stats.loaded++;
          this.stats.workMs += e.data.workMs;
          w?.done(e.data);
        }
        this.pump();
      };
      this.workers.push(slot);
    }
  }

  get pending(): number {
    return this.queue.size + this.running.size;
  }

  request(job: TileJob, priority: number, done: Waiting['done']): void {
    this.queue.set(job.id, { job, priority, done });
    this.pump();
  }

  /** New order for tiles that still wait. Those that nobody wants any more are dropped. */
  reorder(priority: (id: number) => number | null): number[] {
    const dropped: number[] = [];
    for (const [id, w] of this.queue) {
      const p = priority(id);
      if (p === null) {
        this.queue.delete(id);
        dropped.push(id);
      } else w.priority = p;
    }
    return dropped;
  }

  private pump(): void {
    // Two per worker: one downloads while the other is unpacked.
    for (const slot of this.workers) {
      while (slot.busy < 2 && this.queue.size) {
        let best: Waiting | null = null;
        for (const w of this.queue.values()) if (!best || w.priority < best.priority) best = w;
        this.queue.delete(best!.job.id);
        this.running.set(best!.job.id, best!);
        slot.busy++;
        slot.worker.postMessage(best!.job);
      }
    }
  }

  dispose(): void {
    for (const s of this.workers) s.worker.terminate();
    this.queue.clear();
    this.running.clear();
  }
}
