import { CRAFT } from '../traffic/craft.ts';
import type { RunwayUse } from '../traffic/live.ts';
import { type Span, Tower } from '../traffic/tower.ts';
import type { End, Ways } from '../traffic/ways.ts';
import { ANSWER, Channel, OWN, URGENT } from './channel.ts';
import { hear, type Heard } from './hear.ts';
import {
  altitude,
  type Callsign,
  clockOf,
  codeOf,
  type Compass,
  compass,
  frequency,
  handOf,
  join,
  letterOf,
  type Line,
  line,
  miles,
  pressure,
  queueOf,
  runway as runwayName,
  sideOf,
  taxiways,
  typeName,
  type Value,
  windOf,
  word,
} from './line.ts';
import { COMMON, PILOT, TOWER, WEATHER, WORDS } from './phrases.ts';
import {
  alongOf,
  arrivalIn,
  exitAhead,
  frequencyFor,
  holdingAt,
  legOf,
  leftOf,
  runwayUnder,
  type Spot,
  type StationFacts,
  wayToParking,
  wayToRunway,
} from './place.ts';

export type Use = RunwayUse;

export interface FieldScene {
  facts: StationFacts;
  ways: Ways;
  /** The player in its space. */
  spot: Spot;
  /** Way to the airport, nautical miles, and direction from it to the player, true, degrees. */
  miles: number;
  bearing: number;
  /** Names of the ends that small aircraft use now. */
  leave: readonly string[];
  land: readonly string[];
  /** Ends whose circuits turn to the right. */
  right: readonly string[];
  uses: readonly Use[];
  /** Stands that are not free. */
  taken: ReadonlySet<number>;
}

/** Another aircraft close by in the air. */
export interface Near {
  id: number;
  craft: string;
  miles: number;
  /** Against the nose of the player, clockwise, degrees. */
  clock: number;
  heightFt: number;
}

export interface Scene {
  time: number;
  me: Callsign;
  /** The nearest first. */
  fields: readonly FieldScene[];
  heightFt: number;
  /** Frequency of the radio, kHz. */
  com: number;
  /** Wind from magnetic north, degrees, and knots. */
  wind: { from: number; kt: number };
  inches: number;
  sky: keyof typeof WORDS.sky;
  /** Lowest height above the sea that clears all hills nearby, ft. */
  safeFt: number;
  letter: string;
  near: readonly Near[];
  /** Inside of the airspace around San Francisco that needs a clearance. */
  bravo: boolean;
  /** Where the flight goes. */
  goal: string | null;
  /** The co-pilot turns the radio and the transponder. */
  auto: boolean;
}

type Station = 'ground' | 'tower' | 'area' | 'common' | 'weather';
type Pilot = keyof typeof PILOT;
type Control = keyof typeof TOWER;
type Values = Record<string, Value>;

/** Something the player may say now. */
export interface Call {
  id: string;
  /** Short, for a button. */
  label: string;
  /** The whole sentence. */
  text: string;
  station: Station;
  khz: number;
  name: string;
}

/** A call with all that is needed to say it. */
interface Option extends Call {
  line: Line;
  phrase?: string;
  values?: Values;
}

/** What became of free words: they were a call, or why not. */
export type Outcome =
  | { said: Call }
  /** Nobody could make sense of it, or it is nothing for this moment. */
  | { said: null; why: 'unclear' | 'unfit' }
  /** It was meant for a frequency that is not set. */
  | { said: null; why: 'frequency'; call: Call };

/** Some words can mean another call, when the first one is not possible. */
const ALSO: Record<string, readonly string[]> = {
  ...{ go: ['ready'], ready: ['go'], inbound: ['final', 'downwind'], again: ['downwind', 'final'] },
  ...{ taxi: ['clear'], leaving: ['pass'], pass: ['leaving'] },
};
/** What has to be in a readback. */
const NEEDED = ['cross', 'runway', 'height', 'code'] as const;

/** A clearance that waits to be read back. */
interface Reading {
  phrase: Pilot;
  values: Values;
  /** The clearance, to be said again. */
  said: { phrase: Control; values: Values };
  station: Station;
  since: number;
  asked: number;
}

type Phase =
  | 'free'
  | 'taxi'
  | 'ready'
  | 'takeoff'
  | 'flying'
  | 'inbound'
  | 'reported'
  | 'extended'
  | 'landing'
  | 'landed'
  | 'parking';

/** All that the controllers know about the player. Plain data: it goes back in time with the flight. */
export interface Mind {
  field: string | null;
  phase: Phase;
  runway: string | null;
  hand: 'left' | 'right';
  /** What was asked for: to stay in the pattern, or where to. */
  plan: 'pattern' | Compass;
  /** It comes straight in and reports on the final, this many miles out. */
  straight: number;
  /** The next landing goes on without a stop. */
  touch: boolean;
  /** Both know each other, and the callsign gets short. */
  known: string[];
  reading: Reading | null;
  /** What a controller has to answer, and when. */
  due: { at: number; what: string } | null;
  follow: 'no' | 'squawk' | 'yes';
  code: string;
  bravo: 'no' | 'waiting' | 'cleared';
  told: Record<number, number>;
  traffic: number | null;
  warned: number;
  began: number;
  /** Runway that is kept free for the player. */
  mine: { field: string; runway: number; from: number; to: number } | null;
}

const fresh = (): Mind => ({
  ...{ field: null, phase: 'free', runway: null, hand: 'left', plan: 'pattern', straight: 0 },
  ...{ touch: false, known: [], reading: null, due: null, follow: 'no', code: '', bravo: 'no' },
  ...{ told: {}, traffic: null, warned: -99, began: 0, mine: null },
});

/** Words as they came, for the caption. */
const asSaid = (text: string): Line => {
  const t = text.trim().slice(0, 160);
  return { text: t.charAt(0).toUpperCase() + t.slice(1), pieces: [{ say: t, end: '.' }] };
};

const OWN_CRAFT = CRAFT['high']!;
/** Seconds that the player needs on a runway to leave it. */
const LEAVE = 62;
/** A controller answers after this time, s. */
const THINK = 1.1;
const OTHER = -7;

export class Desk {
  readonly channel = new Channel();
  readonly mind: Mind = fresh();

  reset(): void {
    Object.assign(this.mind, fresh());
    this.channel.clear();
  }

  // ---- Names ----

  private field(s: Scene, ident = this.mind.field): FieldScene | undefined {
    return s.fields.find((f) => f.facts.ident === ident);
  }
  /** The airport whose controllers one would talk to. */
  private here(s: Scene): FieldScene | undefined {
    const own = this.field(s);
    if (own && (this.mind.phase !== 'free' || own.miles < 4)) return own;
    const goal = this.field(s, s.goal);
    const [first] = s.fields;
    if (goal && first && goal.miles < 11 && first.spot.up > 15) return goal;
    return first;
  }
  private end(f: FieldScene, name = this.mind.runway): End | undefined {
    return f.ways.ends.find((e) => e.name === name);
  }
  private khz(f: FieldScene, station: Station): number {
    const { facts } = f;
    if (station === 'ground') return frequencyFor(facts.ground, this.mind.runway);
    if (station === 'tower') return frequencyFor(facts.tower, this.mind.runway);
    if (station === 'area') return facts.area.khz;
    return (station === 'weather' ? facts.weather : facts.common) ?? 0;
  }
  private nameOf(f: FieldScene, station: Station): string {
    const { call, area } = f.facts;
    if (station === 'area') return area.call;
    if (station === 'common') return `${f.facts.name} traffic`;
    if (station === 'weather') return `${f.facts.name} weather`;
    return `${call} ${station === 'ground' ? 'Ground' : 'Tower'}`;
  }
  private me(s: Scene, station: string): Value {
    return this.mind.known.includes(station) ? s.me.short : s.me.full;
  }

  // ---- What the player may say ----

  private make(
    s: Scene,
    f: FieldScene,
    station: Station,
    id: string,
    label: string,
    phrase: Pilot,
    values: Values = {},
  ): Option {
    const name = this.nameOf(f, station);
    const all = { me: this.me(s, name), station: word(name), ...values };
    const said = line(PILOT[phrase], all);
    const more = { line: said, phrase: PILOT[phrase], values: all };
    return { id, label, text: said.text, station, khz: this.khz(f, station), name, ...more };
  }

  /** All that makes sense now, the most likely first. */
  calls(s: Scene): Call[] {
    return this.options(s).map(({ line: _, phrase: _p, values: _v, ...c }) => c);
  }

  private options(s: Scene): Option[] {
    const { mind } = this;
    const f = this.here(s);
    if (!f) return [];
    const out: Option[] = [];
    const add = (...a: Parameters<Desk['make']> extends [Scene, ...infer R] ? R : never) =>
      out.push(this.make(s, ...a));
    const { reading } = mind;
    if (reading) {
      const own = this.field(s) ?? f;
      add(own, reading.station, 'read', 'Read back', reading.phrase, reading.values);
      add(own, reading.station, 'repeat', 'Say again', 'repeat');
      return out;
    }
    if (mind.due) return out;
    if (!f.facts.towered) return this.commons(s, f);
    const rwy = (name: string) => ({ runway: runwayName(name) });
    const ground = f.spot.up < 3;
    if (ground) {
      const under = runwayUnder(f.ways, f.spot);
      const plans = this.plans(s, f);
      if (mind.phase === 'landed' && !under) {
        add(f, 'ground', 'clear', 'Clear of the runway', 'clear', rwy(mind.runway!));
      } else if (under && f.spot.speed < 3 && ['free', 'taxi', 'ready'].includes(mind.phase)) {
        // A flight may begin on the runway.
        for (const p of plans) {
          const plan = word(WORDS.plan[p]);
          const label = p === 'pattern' ? 'Ready, pattern' : `Ready, to the ${p}`;
          add(f, 'tower', `ready:${p}`, label, 'lined', { ...rwy(under.name), plan });
        }
      } else if (mind.phase === 'taxi' && this.atHold(f)) {
        add(f, 'tower', 'ready', 'Ready for departure', 'ready', {
          ...rwy(mind.runway!),
          plan: word(WORDS.plan[mind.plan]),
        });
      } else if (mind.phase === 'free' || mind.phase === 'parking') {
        const where = word(WORDS.where.ramp);
        for (const p of plans) {
          const label = p === 'pattern' ? 'Taxi, pattern' : `Taxi, to the ${p}`;
          add(f, 'ground', `taxi:${p}`, label, 'taxi', { where, plan: word(WORDS.plan[p]) });
        }
      }
      if (['free', 'parking', 'taxi'].includes(mind.phase)) this.addWeather(s, f, out);
      return out;
    }
    const e = this.end(f);
    const at = e && legOf(e, f.spot);
    const hand = handOf(mind.hand);
    if (mind.traffic !== null) {
      add(f, this.air(), 'sight', 'Traffic in sight', 'sight');
      add(f, this.air(), 'looking', 'Looking', 'looking');
    }
    if (mind.phase === 'flying' && e) {
      if (at?.leg === 'downwind') {
        add(f, 'tower', 'downwind', 'Report downwind', 'downwind', {
          ...rwy(e.name),
          hand: handOf(at.hand),
        });
        add(f, 'tower', 'again', 'Request touch and go', 'again');
      } else if (at?.leg === 'final') this.addFinal(s, f, at.miles, out);
      if (mind.plan !== 'pattern' && f.miles > 1.5 && f.miles < 8) {
        const side = sideOf(compass(f.bearing));
        add(f, 'tower', 'leaving', 'Leaving the airspace', 'leaving', { side });
      }
    } else if (mind.phase === 'inbound') {
      if (at?.leg === 'downwind') {
        add(f, 'tower', 'downwind', 'Report downwind', 'downwind', {
          ...rwy(e!.name),
          hand: handOf(at.hand),
        });
        add(f, 'tower', 'again', 'Request touch and go', 'again');
      } else if (at?.leg === 'final') this.addFinal(s, f, at.miles, out);
    } else if (['landing', 'reported', 'extended'].includes(mind.phase)) {
      add(f, 'tower', 'around', 'Going around', 'around');
    }
    if (mind.phase === 'free') {
      const values = {
        miles: miles(f.miles),
        side: sideOf(compass(f.bearing)),
        height: altitude(s.heightFt),
        letter: letterOf(s.letter),
      };
      if (f.miles < 13) {
        add(f, 'tower', 'inbound', `Land at ${f.facts.name}`, 'inbound', values);
        if (f.miles > 1.5 && f.facts.ident !== 'KSFO') {
          add(f, 'tower', 'pass', 'Pass through', 'pass', values);
        }
      }
      this.addArea(s, f, out);
      this.addWeather(s, f, out);
    }
    void hand;
    return out;
  }

  private addFinal(s: Scene, f: FieldScene, nm: number, out: Option[]): void {
    const values = { miles: miles(nm), runway: runwayName(this.mind.runway!) };
    out.push(this.make(s, f, 'tower', 'final', 'Report final', 'final', values));
  }

  private addWeather(s: Scene, f: FieldScene, out: Option[]): void {
    if (!f.facts.weather) return;
    const name = this.nameOf(f, 'weather');
    const text = `Listen to the weather of ${f.facts.name}`;
    const khz = f.facts.weather;
    out.push({
      id: 'weather',
      label: 'Listen to the weather',
      text,
      station: 'weather',
      khz,
      name,
      line: this.weather(s, f),
    });
  }

  private addArea(s: Scene, f: FieldScene, out: Option[]): void {
    const { mind } = this;
    if (mind.follow === 'no') {
      const goal = this.field(s, s.goal)?.facts ?? f.facts;
      out.push(
        this.make(s, f, 'area', 'follow', 'Ask for flight following', 'follow', {
          ...{ miles: miles(f.miles), side: sideOf(compass(f.bearing)), place: word(f.facts.name) },
          ...{ height: altitude(s.heightFt), goal: word(goal.name) },
        }),
      );
    } else if (mind.follow === 'yes') {
      const sfo = this.field(s, 'KSFO');
      if (mind.bravo === 'no' && sfo && sfo.miles < 25) {
        const height = altitude(this.bravoHeight(s));
        out.push(this.make(s, f, 'area', 'bravo', 'Ask for the bravo', 'bravo', { height }));
      }
      out.push(this.make(s, f, 'area', 'endFollow', 'End flight following', 'endFollow'));
    }
  }

  /** Without a tower pilots tell each other where they are. Nobody answers. */
  private commons(s: Scene, f: FieldScene): Option[] {
    const out: Option[] = [];
    const name = this.nameOf(f, 'common');
    const khz = this.khz(f, 'common');
    const add = (id: string, label: string, phrase: keyof typeof COMMON, values: Values) => {
      const all = { me: s.me.full, place: word(f.facts.name), ...values };
      const said = line(COMMON[phrase], all);
      out.push({
        id: `common:${id}`,
        label,
        text: said.text,
        station: 'common',
        khz,
        ...{ name, line: said, phrase: COMMON[phrase], values: all },
      });
    };
    const under = runwayUnder(f.ways, f.spot);
    const [first] = f.leave;
    if (f.spot.up < 3) {
      if (under) {
        const plan = this.plans(s, f);
        for (const p of plan) {
          const label = p === 'pattern' ? 'Departing, pattern' : `Departing to the ${p}`;
          add(`go:${p}`, label, 'go', {
            runway: runwayName(under.name),
            plan: word(WORDS.plan[p]),
          });
        }
      } else {
        add('taxi', 'Taxiing', 'taxi', { runway: runwayName(first!) });
        add('clear', 'Clear of the runway', 'clear', { runway: runwayName(first!) });
      }
    } else {
      const best = f.land
        .map((n) => ({ n, at: legOf(this.end(f, n)!, f.spot) }))
        .find((q) => q.at && q.at.leg !== 'upwind');
      if (best) {
        const { leg, hand } = best.at!;
        const say = {
          crosswind: 'Crosswind',
          downwind: 'Downwind',
          base: 'Base',
          final: 'Final',
        } as const;
        if (leg !== 'upwind')
          add(leg, say[leg], leg, { hand: handOf(hand), runway: runwayName(best.n) });
        if (leg === 'final')
          add('around', 'Going around', 'around', { runway: runwayName(best.n) });
      } else if (f.miles < 13) {
        const values = {
          miles: miles(f.miles),
          side: sideOf(compass(f.bearing)),
          height: altitude(s.heightFt),
        };
        add('inbound', 'Inbound for landing', 'inbound', values);
      }
      if (!best) this.addArea(s, f, out);
    }
    this.addWeather(s, f, out);
    return out;
  }

  /** To stay, or to go where the flight leads. */
  private plans(s: Scene, f: FieldScene): ('pattern' | Compass)[] {
    const goal = this.field(s, s.goal);
    if (!goal || goal === f) return ['pattern', 'west'];
    const [a, b] = [goal.ways.at, f.ways.at];
    const east = (a.lonDeg - b.lonDeg) * Math.cos((b.latDeg * Math.PI) / 180);
    const to = compass((Math.atan2(east, a.latDeg - b.latDeg) * 180) / Math.PI);
    return [to, 'pattern'];
  }

  private atHold(f: FieldScene): boolean {
    const e = this.end(f);
    return !!e && ((holdingAt(f.ways, f.spot) >> e.runway) & 1) === 1;
  }
  private air(): Station {
    return this.mind.phase === 'free' ? 'area' : 'tower';
  }

  // ---- The player speaks ----

  /**
   * Says one of the calls. `given` holds values that were spoken or typed and may be wrong; without it
   * they are right.
   */
  choose(id: string, s: Scene, given?: Readonly<Values>): Call | null {
    const c = this.options(s).find((o) => o.id === id);
    return c ? this.say(c, s, given) : null;
  }

  private say(c: Option, s: Scene, given: Readonly<Values> = {}): Call {
    const { mind, channel } = this;
    const f = this.here(s)!;
    if (c.station === 'weather') {
      channel.say(
        { voice: 'weather', who: c.name, line: c.line, khz: c.khz, rank: ANSWER },
        s.time,
      );
      return c;
    }
    // It is said as it was given, also when that is wrong.
    const own = Object.entries(given).filter(([k]) => c.values?.[k]);
    const said =
      own.length && c.phrase ? line(c.phrase, { ...c.values, ...Object.fromEntries(own) }) : c.line;
    channel.say({ voice: 'me', who: 'You', line: said, khz: c.khz, rank: OWN }, s.time);
    if (c.station === 'common') return c;
    if (!mind.known.includes(c.name)) mind.known.push(c.name);
    const answer = (what: string) =>
      (mind.due = { at: s.time + c.line.pieces.length * 0.3 + THINK, what });
    const [what, more] = c.id.split(':') as [string, string?];
    if (what === 'read') {
      mind.due = { at: s.time + 2 + THINK, what: this.wrongIn(given) ? 'wrong' : 'read' };
      return c;
    }
    mind.field = f.facts.ident;
    if (more) mind.plan = more as Mind['plan'];
    if (what === 'sight' || what === 'looking') mind.traffic = null;
    else if (what === 'around') this.goAround(s, f, false);
    else if (what === 'endFollow') answer('endFollow');
    else answer(what);
    return c;
  }

  /** What was said is compared with what was meant. */
  private wrongIn(given: Readonly<Values>): boolean {
    const meant = this.mind.reading?.values ?? {};
    return Object.entries(given).some(([k, v]) => {
      const right = meant[k];
      if (!right) return false;
      // Whoever names only some of the taxiways is not wrong.
      const names = right.text.split(', ');
      return k === 'way'
        ? v.text.split(', ').some((n) => !names.includes(n))
        : right.text !== v.text;
    });
  }

  /** Free words, typed or spoken. With a real radio only `khz` is heard. */
  listen(text: string, s: Scene, khz: number | null = null): Outcome {
    const heard = hear(text);
    const { reading } = this.mind;
    const all = this.options(s);
    if (reading && all.length) return this.listenRead(heard, text, s, all, khz);
    const kinds = heard.about.flatMap((k) => [k, ...(ALSO[k] ?? [])]);
    const kindOf = (o: Option) => o.id.replace(/^common:/, '').split(':')[0]!;
    // A call on the right frequency comes before one that would need another.
    const near = [...all.filter((o) => khz === null || o.khz === khz), ...all];
    for (const kind of [...heard.about, ...kinds]) {
      const fits = near.filter((o) => kindOf(o) === kind);
      const [first] = fits;
      if (!first) continue;
      if (khz !== null && first.khz !== khz) {
        this.mumble(text, s, khz);
        return { said: null, why: 'frequency', call: first };
      }
      const { plan, values } = heard;
      if (!plan || !first.values?.['plan']) return { said: this.say(first, s, values) };
      const same = fits.find((o) => o.id.endsWith(`:${plan}`));
      if (same) return { said: this.say(same, s, values) };
      // Any direction will do, not only those on the buttons.
      const id = /:(?:pattern|\w*(?:north|south|east|west)\w*)$/.test(first.id)
        ? first.id.replace(/:\w+$/, `:${plan}`)
        : first.id;
      this.mind.plan = plan;
      return { said: this.say({ ...first, id }, s, { ...values, plan: word(WORDS.plan[plan]) }) };
    }
    this.mumble(text, s, khz);
    return { said: null, why: heard.about.length ? 'unfit' : 'unclear' };
  }

  private listenRead(h: Heard, text: string, s: Scene, all: Option[], khz: number | null): Outcome {
    const { mind } = this;
    const { values, phrase } = mind.reading!;
    const [read, repeat] = all as [Option, Option];
    if (khz !== null && read.khz !== khz) {
      this.mumble(text, s, khz);
      return { said: null, why: 'frequency', call: read };
    }
    if (h.about[0] === 'repeat') return { said: this.say(repeat, s) };
    const given = Object.fromEntries(Object.entries(h.values).filter(([k]) => values[k]));
    if (this.wrongIn(given)) return { said: this.say(read, s, given) };
    const lacks = NEEDED.find((k) => PILOT[phrase].includes(`{${k}}`) && !given[k]);
    if (!lacks) return { said: this.say(read, s, given) };
    // Too little was said: the controller wants to hear the rest.
    const only = h.nod && !Object.keys(h.values).length && !h.about.length;
    const words = only ? line(PILOT.roger, { me: read.values!['me']! }) : asSaid(text);
    this.channel.say({ voice: 'me', who: 'You', line: words, khz: read.khz, rank: OWN }, s.time);
    mind.due = { at: s.time + 1 + THINK, what: `missing:${lacks}` };
    return { said: { ...read, text: words.text } };
  }

  /** Something that nobody understands. A controller who hears it asks. */
  private mumble(text: string, s: Scene, khz: number | null): void {
    const f = this.here(s);
    if (!f) return;
    const at = khz ?? s.com;
    this.channel.say({ voice: 'me', who: 'You', line: asSaid(text), khz: at, rank: OWN }, s.time);
    const station = (['ground', 'tower', 'area'] as const).find(
      (q) => (q === 'area' || f.facts.towered) && this.khz(f, q) === at,
    );
    if (station && !this.mind.due) {
      this.mind.due = { at: s.time + 1 + THINK, what: `unclear:${station}` };
    }
  }

  // ---- The controllers speak ----

  private control(
    s: Scene,
    f: FieldScene,
    station: Station,
    phrase: Control,
    values: Values = {},
    read?: { phrase: Pilot; values?: Values },
    rank = ANSWER,
  ): void {
    const name = this.nameOf(f, station);
    const all = { me: this.me(s, name), station: word(name), ...values };
    const khz = this.khz(f, station);
    this.channel.say({ voice: name, who: name, line: line(TOWER[phrase], all), khz, rank }, s.time);
    if (!this.mind.known.includes(name)) this.mind.known.push(name);
    if (read) {
      const { reading: _, ...said } = { reading: 0, phrase, values };
      const own = { ...values, ...read.values };
      this.mind.reading = {
        phrase: read.phrase,
        values: own,
        said,
        station,
        since: s.time,
        asked: 0,
      };
    }
  }

  private windNow(s: Scene): Value {
    return windOf(s.wind.from, s.wind.kt);
  }
  private typeOf(craft: string): Value {
    const t = WORDS.type as Record<string, string>;
    return typeName(t[craft] ?? t['small']!);
  }

  /** Runways as they are booked by the others. */
  private book(f: FieldScene): Tower {
    const t = new Tower(f.ways.ends);
    for (const u of f.uses) {
      t.take(1 << u.runway, u.from, u.to, u.kind, CRAFT[u.craft]?.place === 4, u.id, u.over);
    }
    return t;
  }

  /** Works on what is due, and speaks up by itself. Call it a few times a second. */
  step(s: Scene): void {
    const { mind, channel } = this;
    channel.step(s.time);
    if (!mind.began) mind.began = s.time;
    const f = this.field(s) ?? this.here(s);
    if (!f) return;
    this.watch(s, f);
    // Nobody answers before the player has said it.
    const speaking = [channel.now, ...channel.waiting].some((o) => o?.voice === 'me');
    if (mind.due && s.time >= mind.due.at && !speaking) {
      const { what } = mind.due;
      mind.due = null;
      this.answer(what, s, f);
    }
    this.remind(s, f);
  }

  private remind(s: Scene, f: FieldScene): void {
    const { reading } = this.mind;
    if (!reading || this.mind.due || !this.channel.quiet(s.time)) return;
    // Asked once more, then the controller takes it as heard.
    if (s.time - reading.since < 22) return;
    if (reading.asked === 0) {
      reading.asked = 1;
      reading.since = s.time;
      this.control(s, f, reading.station, reading.said.phrase, reading.said.values);
    } else this.answer('read', s, f);
  }

  private answer(what: string, s: Scene, f: FieldScene): void {
    const { mind } = this;
    const [name, more] = what.split(':') as [string, string?];
    switch (name) {
      case 'unclear':
        return this.control(s, f, more as Station, 'again2');
      case 'missing': {
        const r = mind.reading;
        if (!r) return;
        r.since = s.time;
        const need = word(WORDS.what[more as keyof typeof WORDS.what]);
        return this.control(s, f, r.station, 'missing', { what: need });
      }
      case 'taxi':
        return this.clearTaxi(s, f);
      case 'ready':
        return this.clearTakeoff(s, f);
      case 'read':
        return this.taken(s, f);
      case 'wrong':
      case 'repeat': {
        const r = mind.reading;
        if (!r) return;
        r.since = s.time;
        if (name === 'wrong') this.control(s, f, r.station, 'wrong');
        return this.control(s, f, r.station, r.said.phrase, r.said.values);
      }
      case 'inbound':
        return this.bringIn(s, f);
      case 'pass': {
        const height = altitude(this.passHeight(s, f));
        return this.control(s, f, 'tower', 'pass', { height }, { phrase: 'passRead' });
      }
      case 'downwind':
      case 'final':
        mind.touch = false;
        return this.clearLanding(s, f);
      case 'again':
        mind.touch = true;
        return this.clearLanding(s, f);
      case 'around':
        return this.sendAround(s, f);
      case 'clear':
        return this.park(s, f);
      case 'leaving':
        this.control(s, f, 'tower', 'bye');
        return this.forget();
      case 'follow':
        mind.code = this.newCode(s);
        mind.follow = 'squawk';
        return this.control(
          s,
          f,
          'area',
          'squawk',
          { code: codeOf(mind.code) },
          { phrase: 'squawkRead' },
        );
      case 'radar': {
        mind.follow = 'yes';
        const values = {
          miles: miles(f.miles),
          side: sideOf(compass(f.bearing)),
          place: word(f.facts.name),
        };
        return this.control(s, f, 'area', 'radar', { ...values, inches: pressure(s.inches) });
      }
      case 'bravo': {
        const height = altitude(this.bravoHeight(s));
        mind.bravo = 'cleared';
        return this.control(s, f, 'area', 'bravo', { height }, { phrase: 'bravoRead' });
      }
      case 'endFollow':
        mind.follow = 'no';
        mind.bravo = 'no';
        mind.code = '1200';
        return this.control(s, f, 'area', 'endFollow');
    }
  }

  /** A readback was right. */
  private taken(s: Scene, f: FieldScene): void {
    const { mind } = this;
    const r = mind.reading;
    mind.reading = null;
    if (!r) return;
    if (r.phrase === 'squawkRead') mind.due = { at: s.time + 5, what: 'radar' };
    if (r.phrase === 'exitRead') mind.phase = 'landed';
    void f;
  }

  private forget(): void {
    const { mind } = this;
    Object.assign(mind, { phase: 'free', runway: null, reading: null, mine: null, touch: false });
  }

  // ---- On the ground ----

  private clearTaxi(s: Scene, f: FieldScene): void {
    const { mind } = this;
    const fits = f.leave
      .map((n) => this.end(f, n)!)
      .filter((e) => e && e.length >= OWN_CRAFT.runway);
    const ways = fits.flatMap((e) => {
      const way = wayToRunway(f.ways, f.spot, e, OWN_CRAFT);
      return way
        ? [{ e, way, long: way.steps.reduce((a, q) => a + f.ways.edges[q.edge]!.length, 0) }]
        : [];
    });
    const best = ways.toSorted((a, b) => a.long - b.long)[0];
    const e = best?.e ?? fits[0] ?? f.ways.ends[0]!;
    mind.runway = e.name;
    mind.hand = f.right.includes(e.name) ? 'right' : 'left';
    mind.phase = 'taxi';
    const runway = runwayName(e.name);
    const names = best?.way.names ?? [];
    if (!names.length) {
      return this.control(s, f, 'ground', 'taxiShort', { runway }, { phrase: 'taxiReadShort' });
    }
    const way = taxiways(names);
    const crossed = f.ways.ends.find(
      (q) => ((best!.way.cross >> q.runway) & 1) === 1 && Math.cos(q.turn - e.turn) > -0.1,
    );
    if (!crossed)
      return this.control(s, f, 'ground', 'taxi', { runway, way }, { phrase: 'taxiRead' });
    const cross = runwayName(crossed.name);
    this.control(s, f, 'ground', 'taxiCross', { runway, way, cross }, { phrase: 'crossRead' });
  }

  private clearTakeoff(s: Scene, f: FieldScene): void {
    const { mind } = this;
    const under = runwayUnder(f.ways, f.spot);
    const e = under ?? this.end(f)!;
    mind.runway = e.name;
    mind.hand = f.right.includes(e.name) ? 'right' : 'left';
    const runway = runwayName(e.name);
    const [from, to] = [s.time + 4, s.time + LEAVE];
    const over: Span = [s.time + 12, s.time + 50];
    if (this.book(f).free(e.runway, from, to, 'leave', OTHER, over)) {
      mind.phase = 'takeoff';
      mind.mine = { field: f.facts.ident, runway: e.runway, from: s.time - 5, to: to + 25 };
      const values = { runway, wind: this.windNow(s), hand: handOf(mind.hand) };
      const phrase = mind.plan === 'pattern' ? 'goPattern' : 'go';
      return this.control(s, f, 'tower', phrase, values, { phrase: 'goRead' });
    }
    // The next gap is kept, so that it does not wait for ever.
    if (!mind.mine || mind.mine.to < s.time + LEAVE) {
      const book = this.book(f);
      for (let t = s.time + 5; t < s.time + 900; t += 5) {
        if (!book.free(e.runway, t, t + LEAVE + 6, 'leave', OTHER, [t + 8, t + 50])) continue;
        mind.mine = { field: f.facts.ident, runway: e.runway, from: t, to: t + LEAVE + 30 };
        break;
      }
    }
    // Told once why it has to wait; the clearance comes by itself.
    if (mind.phase === 'ready') return;
    mind.phase = 'ready';
    const next = f.uses
      .filter((u) => u.to > s.time && u.from < to + 20)
      .toSorted((a, b) => a.from - b.from)[0];
    const kind = next?.kind ?? 'land';
    const why = word(
      WORDS.why[kind === 'land' ? 'landing' : kind === 'leave' ? 'leaving' : 'crossing'],
    );
    this.control(s, f, 'tower', 'hold', { runway, why }, { phrase: 'holdRead' });
  }

  private park(s: Scene, f: FieldScene): void {
    const { mind } = this;
    mind.phase = 'parking';
    mind.mine = null;
    const way = wayToParking(f.ways, f.spot, f.taken);
    if (!way?.names.length)
      return this.control(s, f, 'ground', 'parkShort', {}, { phrase: 'parkReadShort' });
    this.control(s, f, 'ground', 'park', { way: taxiways(way.names) }, { phrase: 'parkRead' });
  }

  // ---- In the air ----

  private bringIn(s: Scene, f: FieldScene): void {
    const { mind } = this;
    // Of runways side by side the one on the player's side.
    const ends = f.land
      .map((n) => this.end(f, n)!)
      .filter((e) => e && e.length >= OWN_CRAFT.runway);
    const e = ends.toSorted((a, b) => Math.abs(leftOf(a, f.spot)) - Math.abs(leftOf(b, f.spot)))[0];
    if (!e) return this.control(s, f, 'tower', 'closed', { why: word(WORDS.why.airspace) });
    mind.runway = e.name;
    mind.phase = 'inbound';
    const runway = runwayName(e.name);
    const [before, left] = [-alongOf(e, f.spot), leftOf(e, f.spot)];
    if (before > 3500 && Math.abs(left) < 0.6 * before) {
      mind.straight = before > 9000 ? 3 : 2;
      const values = { runway, miles: miles(mind.straight) };
      return this.control(s, f, 'tower', 'straight', values, { phrase: 'straightRead' });
    }
    mind.straight = 0;
    mind.hand = f.right.includes(e.name) ? 'right' : 'left';
    this.control(
      s,
      f,
      'tower',
      'enter',
      { runway, hand: handOf(mind.hand) },
      { phrase: 'downwindRead' },
    );
  }

  /** Landings on the runway of the player before it, the next one first. */
  private ahead(s: Scene, f: FieldScene, e: End, eta: number): Use[] {
    return f.uses
      .filter(
        (u) => u.runway === e.runway && u.touch !== null && u.touch > s.time && u.touch < eta + 25,
      )
      .toSorted((a, b) => b.touch! - a.touch!);
  }

  private clearLanding(s: Scene, f: FieldScene): void {
    const { mind } = this;
    const e = this.end(f)!;
    const eta = s.time + arrivalIn(e, f.spot);
    const free = this.book(f).free(e.runway, eta - 28, eta + 38, 'land', OTHER, [
      eta - 10,
      eta + 30,
    ]);
    const before = this.ahead(s, f, e, eta);
    const runway = runwayName(e.name);
    const wind = this.windNow(s);
    const [last] = before;
    if (!free) {
      const leg = legOf(e, f.spot)?.leg;
      if (last && leg === 'downwind') {
        if (mind.phase === 'extended') return;
        mind.phase = 'extended';
        const far = ((last.touch! - s.time) * 38) / 1852;
        const values = { type: this.typeOf(last.craft), miles: miles(far) };
        return this.control(s, f, 'tower', 'extend', values, { phrase: 'extendRead' });
      }
      // On the final it may still become free; the last word is said before the runway.
      mind.phase = 'reported';
      return;
    }
    const extended = mind.phase === 'extended';
    mind.phase = 'landing';
    mind.mine = { field: f.facts.ident, runway: e.runway, from: eta - 28, to: eta + 45 };
    if (mind.touch)
      return this.control(s, f, 'tower', 'touch', { wind, runway }, { phrase: 'touchRead' });
    if (extended)
      return this.control(s, f, 'tower', 'base', { wind, runway }, { phrase: 'landRead' });
    if (!last) return this.control(s, f, 'tower', 'land', { wind, runway }, { phrase: 'landRead' });
    const far = ((last.touch! - s.time) * 38) / 1852;
    const number = queueOf(before.length + 1);
    const values = { runway, number, type: this.typeOf(last.craft), miles: miles(far) };
    this.control(s, f, 'tower', 'landNumber', values, { phrase: 'landNumberRead' });
  }

  private goAround(s: Scene, f: FieldScene, told: boolean): void {
    const { mind } = this;
    mind.reading = null;
    mind.mine = null;
    mind.touch = false;
    mind.phase = 'flying';
    mind.plan = 'pattern';
    if (!told) mind.due = { at: s.time + 3, what: 'around' };
    void f;
  }
  /** After a go-around: around the field once more. */
  private sendAround(s: Scene, f: FieldScene): void {
    const { mind } = this;
    const values = { hand: handOf(mind.hand), runway: runwayName(mind.runway!) };
    mind.phase = 'inbound';
    this.control(s, f, 'tower', 'again', values, { phrase: 'downwindRead' });
  }

  /** What controllers notice without being asked. */
  private watch(s: Scene, f: FieldScene): void {
    const { mind } = this;
    const { spot, ways } = f;
    const e = this.end(f);
    const ground = spot.up < 3;
    const under = runwayUnder(ways, spot);
    const calm = s.time - mind.warned > 25;
    const talked = mind.known.some((n) => n.startsWith(f.facts.call));
    if (f.facts.towered && talked) {
      if (mind.phase === 'ready' && !mind.reading && !mind.due && this.channel.quiet(s.time)) {
        this.clearTakeoff(s, f);
      }
      if (mind.phase === 'takeoff' && !ground && spot.up > 25) {
        mind.phase = 'flying';
        mind.reading = null;
      }
      // Onto a runway without a word.
      const allowed = ['takeoff', 'landing', 'landed'].includes(mind.phase);
      if (ground && under && !allowed && mind.phase === 'taxi' && spot.speed > 1.5 && calm) {
        const own = e && under.runway === e.runway;
        if (own) {
          mind.warned = s.time;
          this.control(
            s,
            f,
            'tower',
            'stop',
            { runway: runwayName(under.name) },
            undefined,
            URGENT,
          );
        }
      }
      if (!ground && (mind.phase === 'taxi' || mind.phase === 'ready') && spot.up > 25) {
        mind.phase = 'flying';
        mind.reading = null;
        this.control(s, f, 'tower', 'noTakeoff');
      }
    }
    if (e && f.facts.towered) this.watchLanding(s, f, e, ground, under, calm);
    if (mind.phase === 'flying' && mind.plan !== 'pattern' && f.miles > 5.5 && !mind.reading) {
      this.control(s, f, 'tower', 'bye');
      this.forget();
    }
    if ((mind.phase === 'inbound' || mind.phase === 'flying') && f.miles > 20) this.forget();
    if (mind.phase === 'parking' && ground && spot.speed < 0.3 && !mind.reading && !mind.due) {
      if (ways.stands.some((q) => Math.hypot(q.x - spot.x, q.y - spot.y) < 45)) this.forget();
    }
    if (!ground) this.point(s, f);
    this.guardBravo(s, f, calm);
  }

  private watchLanding(
    s: Scene,
    f: FieldScene,
    e: End,
    ground: boolean,
    under: End | null,
    calm: boolean,
  ): void {
    const { mind } = this;
    const { spot, ways } = f;
    const at = legOf(e, spot);
    const waits = mind.phase === 'extended' || mind.phase === 'reported';
    const quiet = !mind.reading && !mind.due && this.channel.quiet(s.time);
    if (waits && quiet && at) this.clearLanding(s, f);
    // Close to the runway without a report: the tower sees it anyway.
    if (mind.phase === 'inbound' && at?.leg === 'final' && at.miles < 1.6 && quiet)
      this.clearLanding(s, f);
    const near = at?.leg === 'final' && at.miles < 0.55 && spot.up < 130;
    if (near && calm) {
      const blocked = f.uses.some(
        (u) =>
          u.runway === e.runway && u.from <= s.time + 4 && u.to > s.time + 12 && u.kind !== 'cross',
      );
      if (
        mind.phase === 'reported' ||
        mind.phase === 'extended' ||
        (mind.phase === 'landing' && blocked)
      ) {
        mind.warned = s.time;
        const why = word(WORDS.why.aircraft);
        this.control(s, f, 'tower', 'around', { why }, { phrase: 'aroundRead' }, URGENT);
        this.goAround(s, f, true);
        mind.reading = {
          phrase: 'aroundRead',
          values: {},
          said: { phrase: 'around', values: { why } },
          station: 'tower',
          since: s.time,
          asked: 1,
        };
        mind.due = null;
      }
    }
    if (mind.phase !== 'landing') return;
    // The time that is kept for the player follows how it flies.
    if (!ground && at) {
      const eta = s.time + arrivalIn(e, spot);
      mind.mine = { field: f.facts.ident, runway: e.runway, from: eta - 28, to: eta + 45 };
    }
    if (ground && under && spot.speed < 22 && !mind.touch && !mind.reading) {
      const khz = frequency(this.khz(f, 'ground'));
      const name = exitAhead(ways, e, spot);
      const way = name ? taxiways([name]) : word('Turning off');
      if (name) this.control(s, f, 'tower', 'exitAt', { way, khz }, { phrase: 'exitRead' });
      else this.control(s, f, 'tower', 'exit', { khz }, { phrase: 'exitRead', values: { way } });
      mind.mine = { field: f.facts.ident, runway: e.runway, from: s.time - 5, to: s.time + 60 };
    } else if (!ground && mind.touch && at?.leg === 'upwind' && spot.up > 30) {
      Object.assign(mind, { phase: 'flying', touch: false, mine: null, plan: 'pattern' });
    } else if (!ground && !mind.touch && at?.leg === 'upwind' && spot.up > 60) {
      this.goAround(s, f, false);
    }
    // Off the runway before the tower had time to say so.
    if (ground && !under && !mind.reading && !mind.touch) mind.phase = 'landed';
  }

  /** Points out other aircraft to somebody they talk to. */
  private point(s: Scene, f: FieldScene): void {
    const { mind } = this;
    const talks = mind.follow === 'yes' || ['flying', 'inbound'].includes(mind.phase);
    if (!talks || mind.reading || mind.due || mind.traffic !== null || !this.channel.quiet(s.time))
      return;
    const one = s.near.find((n) => {
      const close = n.miles < 3 && n.miles > 0.3 && Math.abs(n.heightFt - s.heightFt) < 1100;
      return (
        close &&
        Math.cos((n.clock * Math.PI) / 180) > -0.2 &&
        s.time - (mind.told[n.id] ?? -999) > 150
      );
    });
    if (!one) return;
    mind.told[one.id] = s.time;
    mind.traffic = one.id;
    const hour = ((Math.round(one.clock / 30) + 11) % 12) + 1;
    const values = {
      clock: clockOf(hour),
      ...{ miles: miles(one.miles), type: this.typeOf(one.craft), height: altitude(one.heightFt) },
    };
    this.control(s, f, this.mind.phase === 'free' ? 'area' : 'tower', 'traffic', values);
  }

  private guardBravo(s: Scene, f: FieldScene, calm: boolean): void {
    const { mind } = this;
    if (mind.follow !== 'yes') return;
    if (s.bravo && mind.bravo === 'no' && calm && this.channel.quiet(s.time)) {
      mind.warned = s.time;
      const sfo = this.field(s, 'KSFO');
      const side = sideOf(compass(sfo?.bearing ?? f.bearing));
      this.control(s, f, 'area', 'bravoIn', { side });
    }
    if (
      mind.bravo === 'cleared' &&
      !s.bravo &&
      s.time - mind.warned > 120 &&
      (this.field(s, 'KSFO')?.miles ?? 99) > 16
    ) {
      mind.bravo = 'no';
      this.control(s, f, 'area', 'bravoOut');
    }
  }

  // ---- Numbers ----

  /** Through the air of a tower: above its circuits. */
  private passHeight(s: Scene, f: FieldScene): number {
    const ground = (f.ways.ends[0]!.heights[0] / 0.3048) | 0;
    return Math.ceil(Math.max(ground + 1500, s.safeFt) / 500) * 500;
  }
  /** A usual height for small aircraft, never below where the player is over high ground. */
  private bravoHeight(s: Scene): number {
    return Math.max(1500, Math.ceil(s.safeFt / 500) * 500, Math.round(s.heightFt / 500) * 500);
  }
  private newCode(s: Scene): string {
    const n = Math.floor(s.time * 7919 + 1) % 448;
    return `4${Math.floor(n / 64)}${Math.floor(n / 8) % 8}${n % 8}`.slice(0, 4);
  }

  /** The recording with the weather of an airport. */
  private weather(s: Scene, f: FieldScene): Line {
    const place = word(f.facts.name);
    const letter = letterOf(s.letter);
    const [first] = f.land;
    return join(
      line(WEATHER.head, { place, letter }),
      line(WEATHER.wind, { wind: this.windNow(s) }),
      line(WEATHER.sky, { sky: word(WORDS.sky[s.sky]) }),
      line(WEATHER.altimeter, { inches: pressure(s.inches) }),
      first ? line(WEATHER.use, { runway: runwayName(first) }) : null,
      f.facts.towered ? line(WEATHER.tail, { letter }) : null,
    );
  }
}
