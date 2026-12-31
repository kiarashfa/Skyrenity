import { loadWays, TRAFFIC } from '../data/traffic.ts';
import { loadYards } from '../data/terminals/index.ts';
import type { Geo } from '../sim/math/geo.ts';
import { DEG } from '../sim/math/geo.ts';
import { type Guest, LiveTraffic, type Mover, type Player } from '../traffic/live.ts';
import type { FlightNews, PlannerSetup } from '../traffic/planner.ts';
import type { FieldFile } from '../traffic/ways.ts';
import type { Ask } from '../traffic/worker.ts';
import type { Carrier, ParkedKind } from '../world/airfields.ts';

/** Airports come alive this close to the aircraft, and fall asleep beyond the second way, m. */
const WAKE = 24_000;
const SLEEP = 30_000;
/** The planner is told this often where things stand, s. */
const EVERY = 5;
/** Plans are kept this long, for replays, s. */
const KEPT = 1250;

/** The other aircraft of a flight: tells the planner what is near, and keeps what it answers. */
export class TrafficDesk {
  live: LiveTraffic | null = null;
  private files: FieldFile[] = [];
  private readonly worker: Worker;
  private near: string[] = [];
  private told = -Infinity;
  private closed = false;
  private asked = NaN;
  private begun = -Infinity;
  private first: Parameters<TrafficDesk['look']> | null = null;
  /** The newest look has been answered at least once. */
  heard = 0;

  constructor(
    private readonly kinds: ParkedKind[],
    carriers: readonly Carrier[],
    /** Seconds of the local day at time 0. */
    day: number,
    height: (g: Geo) => number,
  ) {
    this.worker = new Worker(new URL('../traffic/worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }: MessageEvent<FlightNews>) => {
      this.heard++;
      this.live?.hear(data, kinds[data.kind]!.name);
    };
    void Promise.all([loadWays(), loadYards()]).then(([files, yards]) => {
      if (this.closed) return;
      this.files = files;
      this.live = new LiveTraffic(files, height);
      const plain = carriers.map(({ fleet, at }) => ({ fleet, at }));
      const setup: PlannerSetup = {
        files,
        facts: TRAFFIC,
        kinds: this.kinds,
        carriers: plain,
        day,
        tugs: Object.fromEntries(Object.entries(yards).map(([k, y]) => [k, y.tugs])),
      };
      this.ask({ setup });
      const { first } = this;
      if (first) this.look(...first);
    });
  }

  private ask(a: Ask): void {
    this.worker.postMessage(a);
  }

  /** Call it with every picture. `time` is the clock of the flight, s; the wind is that at the ground. */
  look(time: number, at: Geo, wind: { from: number; speed: number }): void {
    if (!this.live) {
      // The networks are still on their way.
      this.first = [time, { ...at }, wind];
      return;
    }
    if (Math.abs(time - this.told) < EVERY) return;
    this.told = time;
    const way = (f: FieldFile) => {
      const north = (f.at[0]! * DEG - at.lat) * 6.371e6;
      const east = (f.at[1]! * DEG - at.lon) * 6.371e6 * Math.cos(at.lat);
      return Math.hypot(north, east);
    };
    this.near = this.files
      .filter((f) => way(f) < (this.near.includes(f.ident) ? SLEEP : WAKE))
      .sort((a, b) => way(a) - way(b))
      .map((f) => f.ident);
    this.live.forget(this.near, time - KEPT);
    this.ask({ look: { time, wind, near: this.near, mine: this.live.mine } });
  }

  /** Lets the others see the player. Not while one looks back at a flight. */
  step(time: number, player: Player): void {
    if (!this.live) return;
    // Some plans arrive only after the first moments.
    if (time >= this.begun && time - this.begun < 2) this.live.sweep(time, player);
    this.live.step(time, player);
    for (const cancel of this.live.broken.splice(0)) this.ask({ cancel });
  }

  /** Nobody is right beside the player when a flight begins. */
  sweep(time: number, player: Player): void {
    this.begun = time;
    this.live?.sweep(time, player);
  }

  /** Everybody else at a time. */
  at(time: number): Mover[] {
    return this.live?.at(time) ?? [];
  }

  /** For each airport nearby the aircraft of its file that are no longer at their stand. */
  gone(time: number): Map<string, Set<number>> {
    // Four times a second is enough.
    if (!this.live || Math.floor(time * 4) === this.asked) return new Map();
    this.asked = Math.floor(time * 4);
    return new Map(this.near.map((ident) => [ident, this.live!.gone(ident, time)]));
  }

  /** Who is at the stands of the airports nearby. */
  guests(time: number): Map<string, Map<number, Guest>> {
    const { live } = this;
    return new Map(live ? this.near.map((ident) => [ident, live.guests(ident, time)]) : []);
  }

  /** Who is pushed out of the stands of the airports nearby. */
  pushes(time: number): Map<string, ReturnType<LiveTraffic['pushes']>> {
    const { live } = this;
    return new Map(live ? this.near.map((ident) => [ident, live.pushes(ident, time)]) : []);
  }

  dispose(): void {
    this.closed = true;
    this.worker.terminate();
  }
}
