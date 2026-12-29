import { Resonance, Soft } from './parts.ts';

/** One tone from the speaker: seconds from now, length in s, pitch in Hz, strength. */
export type Note = [at: number, length: number, hz: number, loud: number];

const LETTERS: Record<string, string> = {
  ...{ A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..' },
  ...{ J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-' },
  ...{ R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--' },
  ...{ Z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....' },
  ...{ 6: '-....', 7: '--...', 8: '---..', 9: '----.' },
};
/** Seconds of a dot, about eight words a minute, and the pitch that all stations use. */
const DOT = 0.14;
const PITCH = 1020;

/** The name of a station in Morse code, as its transmitter sends it. */
export function morse(name: string, at = 0, loud = 1): Note[] {
  const notes: Note[] = [];
  let t = at;
  for (const letter of name.toUpperCase()) {
    for (const sign of LETTERS[letter] ?? '') {
      const length = sign === '-' ? 3 * DOT : DOT;
      notes.push([t, length, PITCH, loud]);
      t += length + DOT;
    }
    t += 2 * DOT;
  }
  return notes;
}

/** Seconds that a list of notes takes. */
export const lengthOf = (notes: Note[]): number =>
  notes.reduce((most, [at, length]) => Math.max(most, at + length), 0);

/** The small speaker in the roof: tones of stations and of the moving map. */
export class SpeakerVoice {
  out = 0;
  private notes: { from: number; to: number; hz: number; loud: number }[] = [];
  private time = 0;
  private phase = 0;
  private body = 0;
  private hz = 1000;
  private readonly low: Soft;
  private readonly cone: Resonance;

  constructor(private readonly rate: number) {
    this.low = new Soft(rate).set(3200);
    this.cone = new Resonance(rate).set(1100, 0.8);
  }

  /** New notes take the place of all that still wait. */
  play(notes: Note[]): void {
    const { time } = this;
    this.notes = notes.map(([at, length, hz, loud]) => ({
      from: time + at,
      to: time + at + length,
      hz,
      loud,
    }));
  }

  run(): void {
    this.time += 1 / this.rate;
    const [first] = this.notes;
    if (first && this.time > first.to) this.notes.shift();
    const on = first && this.time >= first.from && this.time <= first.to ? first : null;
    if (on) this.hz = on.hz;
    const step = 1 / (0.006 * this.rate);
    this.body += Math.max(-step, Math.min(step, (on?.loud ?? 0) - this.body));
    if (this.body < 1e-6) {
      this.body = this.out = 0;
      return;
    }
    this.phase = (this.phase + this.hz / this.rate) % 1;
    const wave = Math.sin(2 * Math.PI * this.phase) * this.body;
    this.out = this.cone.run(this.low.run(wave + 0.12 * wave * Math.abs(wave)));
  }
}
