/** What the sound needs to know, sent for every picture. Plain numbers in SI units. */
export interface Cues {
  rpm: number;
  /** Pressure in the intake against that of the air at sea level. */
  intake: number;
  /** The engine runs on its own (1) or is only turned by the propeller (0). */
  burning: number;
  /** How unevenly its cylinders burn, 0 to 1. */
  misfire: number;
  /** Speed of the blade tips against the speed of sound. */
  tipMach: number;
  /** Pull of the propeller against its pull at takeoff. */
  thrust: number;
  /** Airspeed that counts for the pressure of the air, m/s. */
  speed: number;
  /** Speed that the propeller adds to the air behind it, m/s. */
  wash: number;
  /** Flap travel, 0 to 1. */
  flaps: number;
  /** How far the air comes from the side or from below, rad. */
  slip: number;
  /** Shaking by torn airflow, 0 to 1. */
  buffet: number;
  /** How hard the stall warning blows, 0 to 1. */
  warning: number;
  /** Speed of the wheels over the ground, m/s. */
  roll: number;
  /** Share of the weight that the wheels carry. */
  weight: number;
  /** 0 on pavement, 1 on grass. */
  rough: number;
  /** Jolts from uneven ground, in units of weight. */
  jolt: number;
  /** How hard the wheels are braked, 0 to 1. */
  brake: number;
  /** Speed at which rubber slides over the ground, m/s. */
  slide: number;
  /** Sink speed of a wheel that has just met the ground, m/s; 0 at all other times. */
  impact: number;
  /** How hard the starter turns the engine, 0 to 1. */
  starter: number;
  /** Speed of the flap motor and of the electric fuel pump, 0 to 1. */
  flapMotor: number;
  pump: number;
  /** Speed of the gyros that air drives and of the electric one, 0 to 1. */
  gyros: number;
  turnGyro: number;
  /** The listener sits in the cabin (1) or stands outside (0). */
  inside: number;
  /** Way of the sound to a listener outside, straight and by way of the ground, m. */
  distance: number;
  echo: number;
  /** Where the aircraft is for a listener outside: left -1, right 1. */
  pan: number;
  /** How far beside the propeller axis the listener is: 0 ahead or behind, 1 abeam. */
  beside: number;
  /** How hard it rains, 0 to 1. */
  rain: number;
  /** Strength of thunder that has just arrived, 0 at all other times. */
  thunder: number;
  /** How far away the flash was, m, and on which side: left -1, right 1. */
  flash: number;
  side: number;
  /** 0 while the flight stands still. */
  awake: number;
}

export const restingCues = (): Cues => ({
  rpm: 0,
  intake: 1,
  burning: 0,
  misfire: 0,
  tipMach: 0,
  thrust: 0,
  speed: 0,
  wash: 0,
  flaps: 0,
  slip: 0,
  buffet: 0,
  warning: 0,
  roll: 0,
  weight: 0,
  rough: 0,
  jolt: 0,
  brake: 0,
  slide: 0,
  impact: 0,
  starter: 0,
  flapMotor: 0,
  pump: 0,
  gyros: 0,
  turnGyro: 0,
  inside: 0,
  distance: 12,
  echo: 14,
  pan: 0,
  beside: 0.3,
  rain: 0,
  thunder: 0,
  flash: 2000,
  side: 0,
  awake: 0,
});

/** What an aircraft sounds like: sizes that shape its sound. */
export interface VoiceData {
  /** Strength of each cylinder in firing order, about 1. */
  cylinders: number[];
  /** Exhaust pipe of each cylinder up to the muffler, m, and the pipe behind the muffler. */
  risers: number[];
  tailpipe: number;
  /** The muffler swallows what lies above, Hz. */
  mufflerHz: number;
  blades: number;
  /** What the cabin answers to: frequency in Hz, sharpness, strength. */
  cabin: [hz: number, sharp: number, gain: number][];
  /** Pitch of the stall warning when it starts and in the full stall, Hz. */
  warningHz: [number, number];
}

/** Taste: every value is a factor, and 1 leaves the sound as it was built. */
export interface Tone {
  exhaust: number;
  propeller: number;
  machinery: number;
  boom: number;
  wind: number;
  hiss: number;
  buffet: number;
  tires: number;
  squeal: number;
  thump: number;
  warning: number;
  rain: number;
  /** How deep or bright rain in the cabin is, and how many single drops one hears in it. */
  rainPitch: number;
  rainDrops: number;
  thunder: number;
  muffler: number;
  pipes: number;
  uneven: number;
  cabin: number;
  windPitch: number;
  /** How much quiet moments are brought up, as the ear does after a while. */
  lift: number;
  /** How much a steady noise in the cabin fades, as it does once one is used to it. */
  calm: number;
  /** Switches and levers: loudness, and dull or bright. */
  clicks: number;
  clickPitch: number;
  starter: number;
  /** Flap motor and fuel pump. */
  motors: number;
  gyros: number;
  /** Tones of stations and of the moving map. */
  signals: number;
  warningPitch: number;
}

export const plainTone = (): Tone => ({
  exhaust: 1,
  propeller: 1,
  machinery: 1,
  boom: 1,
  wind: 1,
  hiss: 1,
  buffet: 1,
  tires: 1,
  squeal: 1,
  thump: 1,
  warning: 1,
  rain: 1,
  rainPitch: 1,
  rainDrops: 1,
  thunder: 1,
  muffler: 1,
  pipes: 1,
  uneven: 1,
  cabin: 1,
  windPitch: 1,
  lift: 1,
  calm: 1,
  clicks: 1,
  clickPitch: 1,
  starter: 1,
  motors: 1,
  gyros: 1,
  signals: 1,
  warningPitch: 1,
});

/** Reads stored settings; anything that is missing or makes no sense counts as 1. */
export function readTone(stored: unknown): Tone {
  const tone = plainTone();
  if (typeof stored !== 'object' || stored === null) return tone;
  for (const key of Object.keys(tone) as (keyof Tone)[]) {
    const v = (stored as Record<string, unknown>)[key];
    if (typeof v === 'number' && v >= 0 && v <= 4) tone[key] = v;
  }
  return tone;
}
