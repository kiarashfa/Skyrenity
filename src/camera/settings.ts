import { load, save } from '../platform/store.ts';
import { type LookName, type OwnEffects, readEffects } from './effects.ts';

export interface ViewSettings {
  /** How much the head moves in the seat: 0 is still, 1 is natural. */
  head: number;
  look: LookName;
  /** Camera effects that the player has changed. */
  effects: OwnEffects;
}

/** Whoever asks the computer for less motion starts with a still head. */
export function readView(stored: unknown, calm: boolean): ViewSettings {
  const kept = (typeof stored === 'object' && stored ? stored : {}) as Partial<ViewSettings>;
  const v = kept.head;
  return {
    head: typeof v === 'number' && v >= 0 && v <= 2 ? v : calm ? 0 : 1,
    look: kept.look === 'cinematic' ? 'cinematic' : 'natural',
    effects: readEffects(kept.effects),
  };
}

export const prefersCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const loadView = (): ViewSettings => readView(load('view'), prefersCalm());
export const saveView = (v: ViewSettings): boolean => save('view', v);
