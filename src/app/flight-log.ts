import type { FlightWatch } from '../game/flight-watch.ts';
import { type Flight, newId } from '../game/logbook.ts';
import { keepFlight } from '../platform/records.ts';

/** A hop shorter than this without a landing is not worth a line, s. */
const LEAST = 30;

export type FlightBegin = Pick<
  Flight,
  'aircraft' | 'from' | 'runway' | 'final' | 'to' | 'air' | 'hour' | 'sky' | 'help'
>;

/** Keeps the line of the present flight in the logbook up to date. */
export class FlightLog {
  private line: Flight | null = null;
  private kept = false;

  constructor(
    private readonly watch: FlightWatch,
    /** What the watch does not know: fuel burned, kg, and seconds of night in the air. */
    private readonly more: () => { fuel: number; night: number; help: string; rewinds: number },
  ) {}

  begin(b: FlightBegin): void {
    const now = Date.now();
    this.kept = false;
    this.line = {
      ...b,
      id: newId((n) => crypto.getRandomValues(new Uint8Array(n))),
      ...{ version: 1, began: now, written: now },
      ...{ seconds: 0, aloft: 0, night: 0, meters: 0, highest: 0, fastest: 0, fuel: 0 },
      ...{ landings: [], end: 'open' },
    };
  }

  /** Writes how things stand. Storage that refuses must not disturb the flight. */
  write(end: Flight['end']): void {
    const { line, watch } = this;
    const little = watch.sums.aloft < LEAST && !watch.landings.length;
    const { lesson, challenge: c } = line ?? {};
    if (!line || (little && !lesson && !c?.counts && c?.points == null)) return;
    const { sums } = watch;
    Object.assign(line, {
      ...this.more(),
      written: Date.now(),
      seconds: Math.round(sums.seconds),
      aloft: Math.round(sums.aloft),
      meters: Math.round(sums.meters),
      highest: Math.round(sums.highest),
      fastest: Math.round(sums.fastest * 10) / 10,
      landings: watch.landings.map((l) => l.landing),
      end,
    });
    this.kept = true;
    void keepFlight(structuredClone(line)).catch(() => {});
  }

  /** A lesson was passed: that is kept at once, also when nobody left the ground. */
  passed(lesson: string): void {
    if (!this.line) return;
    this.line.lesson = lesson;
    this.write('open');
  }

  /** A challenge begins, goes on or is over. Its line is written at once: a try that counts is used up. */
  challenge(c: NonNullable<Flight['challenge']>): void {
    if (!this.line) return;
    this.line.challenge = c;
    this.write('open');
  }

  /** The flight is over, whatever the reason; later calls change nothing. */
  close(end: Flight['end']): void {
    this.write(end);
    this.line = null;
  }

  get isKept(): boolean {
    return this.kept;
  }
}
