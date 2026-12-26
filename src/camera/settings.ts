import { load, save } from '../platform/store.ts';

export interface ViewSettings {
  /** How much the head moves in the seat: 0 is still, 1 is natural. */
  head: number;
}

/** Whoever asks the computer for less motion starts with a still head. */
export function readView(stored: unknown, calm: boolean): ViewSettings {
  const head = (typeof stored === 'object' && stored ? stored : {}) as Partial<ViewSettings>;
  const v = head.head;
  return { head: typeof v === 'number' && v >= 0 && v <= 2 ? v : calm ? 0 : 1 };
}

export const loadView = (): ViewSettings =>
  readView(load('view'), matchMedia('(prefers-reduced-motion: reduce)').matches);
export const saveView = (v: ViewSettings): boolean => save('view', v);
