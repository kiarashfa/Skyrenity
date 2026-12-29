export type HelpLevel = 'relaxed' | 'assisted' | 'real';

/** What is done for the pilot. It moves the controls or picks the day; the physics stays the same. */
export interface Help {
  /** Feet: keep the flight straight, turns clean, and the pull of the propeller away. */
  rudder: boolean;
  /** Hold nose and bank where the hand left them. Without it the hand moves the yoke itself. */
  hold: boolean;
  /** Bring the wings level when the hand lets go: always, only for keys, or never. */
  level: 'always' | 'keys' | 'never';
  /** Guard against stall and too much speed: prevent it, push gently against it, or nothing. */
  guard: 'firm' | 'soft' | 'off';
  /** No steep bank and no steep nose. */
  limits: boolean;
  /** Propeller lever and cowl flaps look after themselves. */
  engine: boolean;
  /** A gentler day: about half of the gusts, and less wind across the runway. */
  calm: boolean;
}

export const HELP: Record<HelpLevel, Help> = {
  relaxed: {
    rudder: true,
    hold: true,
    level: 'always',
    guard: 'firm',
    limits: true,
    engine: true,
    calm: true,
  },
  assisted: {
    rudder: true,
    hold: true,
    level: 'keys',
    guard: 'soft',
    limits: false,
    engine: true,
    calm: false,
  },
  real: {
    rudder: false,
    hold: false,
    level: 'never',
    guard: 'off',
    limits: false,
    engine: false,
    calm: false,
  },
};

export const LEVELS = Object.keys(HELP) as HelpLevel[];

/** The level at which a result counts: a mix of one's own belongs to the easier one it is made of. */
export function levelFor(help: Help): HelpLevel {
  const level = levelOf(help);
  if (level) return level;
  return help.level === 'always' || help.guard === 'firm' || help.limits ? 'relaxed' : 'assisted';
}

/** The level a choice amounts to, or null for a mix of one's own. */
export function levelOf(help: Help): HelpLevel | null {
  const keys = Object.keys(HELP.real) as (keyof Help)[];
  return LEVELS.find((l) => keys.every((k) => HELP[l][k] === help[k])) ?? null;
}
