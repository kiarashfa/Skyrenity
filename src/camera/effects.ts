/** Two ways to develop the same light: as the eye sees it, and as film would show it. */
export type LookName = 'natural' | 'cinematic';

/** What a camera adds to the picture. Everything goes from 0 to 1, the glow to 2. */
export interface Effects {
  /** How long the shutter stays open: 1 is that of a film camera, a forty-eighth of a second. */
  blur: number;
  /** Dark corners. */
  corners: number;
  grain: number;
  /** Shine around bright lights: 1 is what the look brings along. */
  glow: number;
  /** Reflections of the sun inside a lens. */
  flare: number;
  /** Red and blue edges toward the corners, as cheap lenses have them. */
  fringes: number;
  sharp: number;
  /** The camera behind the aircraft is held by a hand, and the air shakes it. */
  shake: number;
  /** Black bars above and below, 0 or 1. */
  bars: number;
}

export const EFFECTS: Record<LookName, Effects> = {
  natural: {
    ...{ blur: 0, corners: 0.2, grain: 0, glow: 1, flare: 0, fringes: 0 },
    ...{ sharp: 0.35, shake: 0, bars: 0 },
  },
  cinematic: {
    ...{ blur: 0.5, corners: 0.45, grain: 0.4, glow: 1, flare: 0, fringes: 0 },
    ...{ sharp: 0.35, shake: 0.3, bars: 0 },
  },
};

export const EFFECT_NAMES = Object.keys(EFFECTS.natural) as (keyof Effects)[];
export const mostOf = (name: keyof Effects): number => (name === 'glow' ? 2 : 1);

/** What a player has changed, for each look on its own. */
export type OwnEffects = Record<LookName, Partial<Effects>>;

/** Reads stored changes; what makes no sense is left out. */
export function readEffects(stored: unknown): OwnEffects {
  const out: OwnEffects = { natural: {}, cinematic: {} };
  if (typeof stored !== 'object' || stored === null) return out;
  for (const look of ['natural', 'cinematic'] as const) {
    const given = (stored as Record<string, unknown>)[look];
    if (typeof given !== 'object' || given === null) continue;
    for (const name of EFFECT_NAMES) {
      const v = (given as Record<string, unknown>)[name];
      if (typeof v === 'number' && v >= 0 && v <= mostOf(name)) out[look][name] = v;
    }
  }
  return out;
}

/** The effects of a look with the player's changes. Who asks for less motion begins without blur and shake. */
export function effectsOf(look: LookName, own: OwnEffects, calm: boolean): Effects {
  return { ...EFFECTS[look], ...(calm && { blur: 0, shake: 0 }), ...own[look] };
}
