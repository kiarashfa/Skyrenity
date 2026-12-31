import { type Carrier, fillPlaces, type ParkedKind } from '../world/airfields.ts';
import { CRAFT } from './craft.ts';
import { Field, type Flight } from './field.ts';
import { type FieldFacts, Schedule, type Visitor, type Wind } from './schedule.ts';
import { type FieldFile, Ways } from './ways.ts';

export interface PlannerSetup {
  files: FieldFile[];
  facts: Readonly<Record<string, FieldFacts>>;
  /** Kinds of aircraft in the model file. */
  kinds: ParkedKind[];
  carriers: Carrier[];
  /** Seconds of the local day at time 0. */
  day: number;
  /** Stands with a tug, by airport. */
  tugs?: Readonly<Record<string, readonly number[]>>;
}

export interface Look {
  time: number;
  wind: Wind;
  /** Airports that are close enough to be alive. */
  near: string[];
  /** Runway time that a controller keeps for the player. */
  mine?: { field: string; runway: number; from: number; to: number } | null;
}

/** A flight as it travels between threads. */
export interface FlightNews {
  ident: string;
  id: number;
  kind: number;
  carrier: number;
  start: number;
  rows: Float32Array;
  doing: Flight['plan']['doing'];
  what: Flight['what'];
  /** Number of the runway end in the list of the airport. */
  end: number;
  /** The aircraft of the airport's file that it is, -1 for one that came later. */
  craft: number;
  /** Where it stands after the flight, x, y and turn; null in the sky. */
  rest: [number, number, number] | null;
  from: number;
  to: number;
  gates: Flight['gates'];
  touch: number | null;
}

/** Aircraft have been moving for this long when an airport comes near, s. */
const BEFORE = 900;
/** Number of the player in the books. */
const PLAYER = -2;
/** Kept for replays, s. */
const KEPT = 1300;

/** Plans the traffic of all airports nearby. Runs in a worker, or in a test. */
export class Planner {
  private readonly ways = new Map<string, Ways>();
  private readonly live = new Map<string, { field: Field; schedule: Schedule }>();
  /** Kinds with their numbers and the airlines that fly them. */
  private readonly fleet: (Visitor & { place: number; often: Record<string, number> })[];

  constructor(private readonly setup: PlannerSetup) {
    for (const f of setup.files) this.ways.set(f.ident, new Ways(f));
    this.fleet = setup.kinds.flatMap((k, kind) => {
      const craft = CRAFT[k.name];
      if (!craft) return [];
      if (!k.skin)
        return [{ craft, kind, carrier: -1, place: craft.place, often: { other: k.often } }];
      return setup.carriers.flatMap((c, carrier) => {
        const all = Object.values(c.fleet).reduce((sum, v) => sum + v, 0);
        const share = (c.fleet[k.name] ?? 0) / all;
        if (!share) return [];
        const often = Object.fromEntries(Object.entries(c.at).map(([a, v]) => [a, v * share]));
        return [{ craft, kind, carrier, place: craft.place, often }];
      });
    });
  }

  private visitor(ident: string, place: number, chance: number): Visitor | null {
    const often = (v: (typeof this.fleet)[number]) =>
      v.place === place ? (v.often[ident] ?? v.often['other'] ?? 0) : 0;
    let left = chance * this.fleet.reduce((sum, v) => sum + often(v), 0);
    return this.fleet.find((v) => often(v) > 0 && (left -= often(v)) < 0) ?? null;
  }

  private open(ident: string, look: Look) {
    const ways = this.ways.get(ident)!;
    const field = new Field(ways);
    const { kinds, carriers, facts, day, tugs } = this.setup;
    const begin = look.time - BEFORE;
    ways.stands.forEach((s, k) => {
      if (s.craft < 0) return;
      // The same choice as for the aircraft that are drawn there.
      const [p] = fillPlaces(
        { aircraft: [[s.place, 0, 0, 0, 0, s.chance]] } as never,
        kinds,
        carriers,
        ident,
      );
      const craft = p && CRAFT[kinds[p.kind]!.name];
      if (craft) field.park(k, craft, p.kind, p.carrier ?? -1);
    });
    const schedule = new Schedule(
      field,
      facts[ident]!,
      (place, chance) => this.visitor(ident, place, chance),
      look.wind,
      day,
      begin,
      tugs?.[ident] ? new Set(tugs[ident]) : null,
    );
    const one = { field, schedule };
    this.live.set(ident, one);
    return one;
  }

  /** Plans what is due. `tell` gets each new flight; returns after a while so that others can speak. */
  *look(look: Look, tell: (f: FlightNews) => void): Generator<void> {
    for (const ident of [...this.live.keys()]) if (!look.near.includes(ident)) this.close(ident);
    for (const ident of look.near) {
      if (!this.ways.has(ident) || !this.setup.facts[ident]) continue;
      const { field, schedule } = this.live.get(ident) ?? this.open(ident, look);
      schedule.blow(look.wind);
      // The player has a line of its own in the book.
      field.tower.drop(PLAYER);
      const { mine } = look;
      if (mine?.field === ident) {
        field.tower.take(1 << mine.runway, mine.from, mine.to, 'land', false, PLAYER);
      }
      let told = schedule.flights.length;
      while (schedule.step(look.time)) {
        for (; told < schedule.flights.length; told++)
          tell(this.news(ident, field, schedule.flights[told]!));
        yield;
      }
      field.forget(look.time - KEPT);
    }
  }

  private news(ident: string, field: Field, f: Flight): FlightNews {
    const { ends, stands } = field.ways;
    const rest =
      f.to < 0 ? undefined : field.standing.find((g) => g.stand === f.to && g.from === f.plan.end);
    const home = f.from >= 0 && !this.moved.has(`${ident} ${f.from}`) ? stands[f.from]!.craft : -1;
    if (f.from >= 0) this.moved.add(`${ident} ${f.from}`);
    if (f.to >= 0) this.moved.add(`${ident} ${f.to}`);
    return {
      ...{ ident, id: f.id, kind: f.kind, carrier: f.carrier, start: f.plan.start },
      ...{ rows: f.plan.rows.slice(), doing: f.plan.doing, what: f.what, end: ends.indexOf(f.end) },
      ...{ craft: home, rest: rest ? [rest.x, rest.y, rest.turn] : null, from: f.from, to: f.to },
      ...{ gates: f.gates, touch: f.touch },
    };
  }
  /** Stands whose first aircraft has left. */
  private readonly moved = new Set<string>();

  cancel(ident: string, id: number): void {
    this.live.get(ident)?.field.cancel(id);
  }

  /** An airport that is opened again begins anew. */
  private close(ident: string): void {
    this.live.delete(ident);
    for (const k of [...this.moved]) if (k.startsWith(`${ident} `)) this.moved.delete(k);
  }
}
