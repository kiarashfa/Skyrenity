import { type Cues, restingCues } from './cues.ts';
import type { KnockName } from './knock.ts';

/** A flight in a few numbers, for listening without flying. */
export interface Sounding {
  rpm: number;
  intake: number;
  /** m/s */
  speed: number;
  flaps: number;
  slip: number;
  warning: number;
  buffet: number;
  /** Speed of the wheels on the ground, m/s; the aircraft flies when `weight` is 0. */
  roll: number;
  weight: number;
  rough: number;
  rain: number;
  starter: number;
  flapMotor: number;
  pump: number;
  gyros: number;
  turnGyro: number;
}

const still: Sounding = {
  rpm: 700,
  intake: 0.36,
  speed: 0,
  flaps: 0,
  slip: 0.02,
  warning: 0,
  buffet: 0,
  roll: 0,
  weight: 0,
  rough: 0,
  rain: 0,
  starter: 0,
  flapMotor: 0,
  pump: 0,
  gyros: 1,
  turnGyro: 1,
};

/** Pull and slipstream follow roughly from engine and speed. */
export function soundingCues(s: Sounding, diameter: number, inside: boolean): Cues {
  const work = (s.rpm / 2700) ** 2 * Math.max(0, s.intake - 0.25) * 1.35;
  const thrust = work * Math.max(0.2, 1 - s.speed / 105);
  return {
    ...restingCues(),
    ...s,
    tipMach: Math.hypot((s.rpm * Math.PI * diameter) / 60, s.speed) / 340,
    burning: s.rpm > 300 ? 1 : 0,
    thrust,
    wash: (32 * Math.sqrt(thrust)) / (1 + s.speed / 28),
    slip: s.slip * Math.min(1, s.speed / 20),
    roll: s.weight > 0 ? s.roll : 0,
    inside: inside ? 1 : 0,
    echo: s.weight > 0 ? 12.4 : 900,
    awake: 1,
  };
}

export interface Scene {
  id: string;
  name: string;
  text: string;
  at: Sounding;
  /** Scenes that move: length in seconds, and what changes on the way. */
  seconds?: number;
  change?: (t: number, c: Cues) => void;
}

const ramp = (t: number, from: number, to: number) =>
  Math.max(0, Math.min(1, (t - from) / (to - from)));

export const SCENES: Scene[] = [
  {
    id: 'start',
    name: 'Starting the engine',
    text: 'Master switch, pump, primer, key',
    at: { ...still, rpm: 0, intake: 1, weight: 1, gyros: 0, turnGyro: 0 },
    seconds: 19,
    change(t, c) {
      c.turnGyro = 1 - Math.exp(-Math.max(0, t - 1) / 2.5);
      c.pump = t > 3 && t < 5 ? 1 : 0;
      c.starter = t > 9 && t < 11.4 ? 0.9 : 0;
      const turns = 150 * ramp(t, 9, 9.4);
      c.rpm = t < 11.2 ? turns : turns + 950 * ramp(t, 11.2, 12) - 350 * ramp(t, 12.5, 14.5);
      c.burning = t > 11.2 ? 1 : 0;
      c.intake = t > 11.2 ? 0.4 : 1;
      c.gyros = 0.8 * ramp(t, 11.2, 19);
      c.tipMach = (c.rpm * Math.PI * 1.93) / 60 / 340;
      c.wash = 6 * ramp(t, 11.2, 12);
    },
  },
  {
    id: 'dark',
    name: 'Cockpit without engine',
    text: 'For switches, pump and gyros',
    at: { ...still, rpm: 0, intake: 1, weight: 1, gyros: 0, turnGyro: 1 },
  },
  { id: 'idle', name: 'Idle', text: 'Standing, 700 rpm', at: { ...still, weight: 1 } },
  {
    id: 'taxi',
    name: 'Taxi on grass',
    text: '1,200 rpm, walking pace and more',
    at: { ...still, rpm: 1200, intake: 0.42, speed: 7, roll: 7, weight: 1, rough: 1 },
  },
  {
    id: 'takeoff',
    name: 'Takeoff roll',
    text: 'From idle to full power, 45 knots',
    at: { ...still, weight: 1 },
    seconds: 14,
    change(t, c) {
      const p = ramp(t, 1, 3.5);
      const v = 24 * ramp(t, 2, 13) ** 0.8;
      c.rpm = 700 + 1900 * p + 90 * ramp(t, 3, 12);
      c.intake = 0.36 + 0.59 * p;
      c.tipMach *= Math.hypot(c.rpm / 700, 0);
      c.thrust = 0.05 + 0.95 * p - 0.2 * ramp(t, 4, 13);
      c.wash = 6 + 24 * p - 0.4 * v;
      c.speed = c.roll = v;
      c.weight = 1 - 0.5 * ramp(t, 6, 13);
    },
  },
  {
    id: 'climb',
    name: 'Climb',
    text: '2,700 rpm, 80 knots',
    at: { ...still, rpm: 2700, intake: 0.92, speed: 41, slip: 0.06 },
  },
  {
    id: 'cruise',
    name: 'Cruise',
    text: '2,400 rpm, 23 inches, 120 knots',
    at: { ...still, rpm: 2400, intake: 0.77, speed: 62 },
  },
  {
    id: 'rain',
    name: 'Rain',
    text: 'The same cruise in a strong shower',
    at: { ...still, rpm: 2400, intake: 0.77, speed: 62, rain: 0.7 },
  },
  {
    id: 'glide',
    name: 'Glide',
    text: 'Power off, 75 knots',
    at: { ...still, rpm: 1500, intake: 0.3, speed: 38.6 },
  },
  {
    id: 'stall',
    name: 'Into the stall',
    text: 'The warning, then the shaking',
    at: { ...still, rpm: 1100, intake: 0.3, speed: 34 },
    seconds: 10,
    change(t, c) {
      c.speed = 34 - 0.9 * t;
      c.warning = ramp(t, 2, 7);
      c.buffet = ramp(t, 6, 8.5);
      c.slip = 0.05 + 0.1 * ramp(t, 2, 8);
    },
  },
  {
    id: 'landing',
    name: 'Landing',
    text: 'Main wheels, nose wheel, braking',
    at: { ...still, rpm: 950, intake: 0.32, speed: 29, flaps: 1 },
    seconds: 12,
    change(t, c) {
      const down = t > 2.5;
      const v = 29 - 0.6 * Math.min(t, 2.5) - 2.6 * Math.max(0, t - 2.5);
      c.speed = Math.max(3, v);
      c.warning = down ? 0 : 0.5 * ramp(t, 1.4, 2.4);
      c.weight = down ? 0.35 + 0.65 * ramp(t, 2.5, 6) : 0;
      c.roll = down ? Math.max(3, v) : 0;
      c.slide = down ? 27 * Math.exp(-(t - 2.5) / 0.11) : 0;
      c.brake = 0.4 * ramp(t, 5, 6);
      c.rpm = 950 - 200 * ramp(t, 3, 6);
      c.echo = 12.4;
    },
  },
  {
    id: 'pass',
    name: 'Fly past',
    text: 'At 125 knots, 60 m beside you',
    at: { ...still, rpm: 2550, intake: 0.9, speed: 64 },
    seconds: 16,
    change(t, c) {
      const x = (t - 8) * 64;
      const flat = Math.hypot(x, 60);
      c.inside = 0;
      c.distance = Math.hypot(flat, 40);
      c.echo = Math.hypot(flat, 43.4);
      c.pan = x / c.distance;
      c.beside = Math.hypot(60, 40) / c.distance;
    },
  },
];

/** Controls that move in a scene: seconds from the start. */
export const MOVES: Record<string, [number, KnockName][]> = {
  start: [
    [1, 'master'],
    [1.02, 'relay'],
    [1.5, 'master'],
    [3, 'rocker'],
    [5, 'rocker'],
    [6, 'primer'],
    [7, 'primer'],
    [8.2, 'key'],
    [8.5, 'key'],
    [8.8, 'key'],
    [9, 'pinion'],
    [11.4, 'key'],
  ],
};

/** Blows in the moving scenes: seconds from the start, and sink speed in m/s. */
export const BLOWS: Record<string, [number, number][]> = {
  landing: [
    [2.5, 0.7],
    [2.62, 0.4],
    [4.4, 0.5],
  ],
};
