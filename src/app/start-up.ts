import type { ControlPart } from '../render/cockpit/controls.ts';
import type { Hands } from './hands.ts';

/** What the hand waits for before it goes on. */
interface Known {
  running: boolean;
  /** Strokes that are still missing. */
  strokes: number;
  oilPsi: number;
  dark: boolean;
}

interface Step {
  part: ControlPart;
  value: number;
  /** Seconds before the next step. */
  wait: number;
  /** Goes on early once this is true; `wait` is then the longest time. */
  until?: (k: Known) => boolean;
  only?: (k: Known) => boolean;
  /** The same step comes again while this is true. */
  again?: (k: Known) => boolean;
}

const STEPS: Step[] = [
  { part: 'parkingBrake', value: 1, wait: 0.5 },
  { part: 'fuelSelector', value: 1, wait: 0.6 },
  { part: 'fuelShutoff', value: 0, wait: 0.3 },
  { part: 'carbHeat', value: 0, wait: 0.3 },
  { part: 'cowlLever', value: 1, wait: 0.4 },
  { part: 'propeller', value: 1, wait: 0.4 },
  { part: 'mixtureLever', value: 1, wait: 0.6 },
  { part: 'battery', value: 1, wait: 0.35 },
  { part: 'alternator', value: 1, wait: 0.7 },
  { part: 'beacon', value: 1, wait: 0.5 },
  { part: 'throttle', value: 0.14, wait: 0.5 },
  { part: 'primer', value: 1, wait: 0.75, only: (k) => k.strokes > 0, again: (k) => k.strokes > 0 },
  { part: 'ignition', value: 3, wait: 0.4 },
  { part: 'ignition', value: 4, wait: 9, until: (k) => k.running },
  { part: 'ignition', value: 3, wait: 0.8 },
  { part: 'throttle', value: 0.1, wait: 6, until: (k) => k.oilPsi > 25 },
  { part: 'navLights', value: 1, wait: 0.4 },
  { part: 'strobes', value: 1, wait: 0.4 },
];

/** Starts the engine as a pilot would, one control after the other. */
export class StartUp {
  private at = -1;
  private left = 0;
  /** The control that the hand is at. */
  part: ControlPart | null = null;

  get busy(): boolean {
    return this.at >= 0;
  }

  begin(): void {
    this.at = 0;
    this.left = 0;
    this.part = null;
  }

  stop(hands: Hands): void {
    if (this.busy && hands.controls.ignition.read() > 3.5) hands.controls.ignition.write(3);
    this.at = -1;
    this.part = null;
  }

  /** Gives true in the moment when it is through. */
  step(hands: Hands, known: Known, dt: number): boolean {
    if (!this.busy) return false;
    this.left -= dt;
    const now = STEPS[this.at - 1];
    if (now?.until?.(known)) this.left = 0;
    if (this.left > 0) return false;
    if (now?.again?.(known)) this.at--;
    let next = STEPS[this.at];
    while (next?.only && !next.only(known)) next = STEPS[++this.at];
    if (!next) {
      this.at = -1;
      this.part = null;
      return true;
    }
    hands.controls[next.part].write(next.value);
    this.part = next.part;
    this.left = next.wait;
    this.at++;
    return false;
  }
}
