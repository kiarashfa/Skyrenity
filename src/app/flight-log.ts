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
  /** Landings from before the flight was laid aside. */
  private before: Flight['landings'] = [];

  constructor(
    private readonly watch: FlightWatch,
    /** What the watch does not know: fuel burned, kg, and seconds of night in the air. */
    private readonly more: () => { fuel: number; night: number; help: string; rewinds: number },
  ) {}

  begin(b: FlightBegin): void {
    const now = Date.now();
    this.kept = false;
    this.before = [];
    this.line = {
      ...b,
      id: newId((n) => crypto.getRandomValues(new Uint8Array(n))),
      ...{ version: 1, began: now, written: now },
      ...{ seconds: 0, aloft: 0, night: 0, meters: 0, highest: 0, fastest: 0, fuel: 0 },
      ...{ landings: [], end: 'open' },
    };
  }

  /** A flight that was laid aside goes on in its own line. */
  resume(line: Flight): void {
    this.line = { ...line, end: 'open' };
    this.before = line.landings;
  }
  /** The line as it stands, or null without one. */
  get present(): Flight | null {
    return this.line && structuredClone(this.fill('left'));
  }

  /** Writes how things stand. Storage that refuses must not disturb the flight. */
  write(end: Flight['end']): void {
    const { line, watch } = this;
    const little = watch.sums.aloft < LEAST && !watch.landings.length && !this.before.length;
    const { lesson, challenge: c } = line ?? {};
    if (!line || (little && !lesson && !c?.counts && c?.points == null)) return;
    this.kept = true;
    void keepFlight(structuredClone(this.fill(end))).catch(() => {});
  }

  private fill(end: Flight['end']): Flight {
    const { sums, landings } = this.watch;
    return Object.assign(this.line!, {
      ...this.more(),
      written: Date.now(),
      seconds: Math.round(sums.seconds),
      aloft: Math.round(sums.aloft),
      meters: Math.round(sums.meters),
      highest: Math.round(sums.highest),
      fastest: Math.round(sums.fastest * 10) / 10,
      landings: [...this.before, ...landings.map((l) => l.landing)],
      end,
    });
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
