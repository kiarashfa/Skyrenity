import { AIRLINES } from '../data/airlines.ts';
import { AIRSPACE } from '../data/map/airspace.ts';
import { RADIO } from '../data/radio/index.ts';
import { TRAFFIC } from '../data/traffic.ts';
import { type Call, Desk, type FieldScene, type Near, type Scene } from '../radio/desk.ts';
import { RadioVoice } from '../audio/radio-voice.ts';
import { frequency, small, wordsOf } from '../radio/line.ts';
import { Others } from '../radio/others.ts';
import { DEG, EARTH_A, type Geo } from '../sim/math/geo.ts';
import type { LiveTraffic, Mover, Player } from '../traffic/live.ts';
import { flowFor } from '../traffic/schedule.ts';
import { inside } from './route.ts';

const NM = 1852;
/** Airports that one can talk to, nautical miles. */
const REACH = 25;
/** The desk looks around this often, s. */
const EVERY = 0.25;

/** What the radio needs to know from the flight. */
export interface RadioWorld {
  time: () => number;
  player: () => Player;
  live: () => LiveTraffic | null;
  movers: () => readonly Mover[];
  /** Mark of the own aircraft. */
  mark: string;
  /** True wind at the ground: where it comes from, degrees, and m/s. */
  wind: () => { from: number; speed: number };
  /** Compass north from true north, degrees. */
  north: () => number;
  inches: () => number;
  /** Share of the sky that is covered, 0 to 1. */
  cover: () => number;
  /** Hour of the day in UTC. */
  hour: () => number;
  ground: (g: Geo) => number;
  goal: () => string | null;
  /** The first radio: its frequency, kHz, and whether it has current. */
  com: () => number;
  tune: (khz: number) => void;
  powered: () => boolean;
  squawk: (code: string) => void;
  /** The co-pilot turns the knobs. */
  auto: () => boolean;
  /** The rest of the sound goes down while somebody speaks. */
  duck: (on: boolean) => void;
}

/** The radio as the display shows it. */
export interface RadioView {
  open: boolean;
  /** The choice that a controller has reached. */
  at: number;
  calls: (Call & { mhz: string })[];
  /** What one hears on this frequency, the newest last. */
  heard: { id: number; who: string; text: string; own: boolean; now: boolean }[];
  mhz: string;
  /** Who is on this frequency. */
  name: string | null;
  /** What to do when nobody can be called. */
  hint: string | null;
  /** A controller waits for an answer. */
  asked: boolean;
  /** Why typed words were no call. */
  note: string | null;
}

/** A note about typed words stays for this time, s. */
const NOTED = 9;
/** What pilots say, for the recognizer. */
const PILOT_WORDS =
  'runway taxi via alfa bravo charlie delta echo foxtrot golf juliett kilo zulu downwind final inbound information holding short ready for departure takeoff touch and go flight following squawk niner';
const pieceOf = (say: string) => ({ say, end: '' as const });

/** Captions stay for this time after the last word, s. */
const STAYS = 7;

/** The radio of a flight: brings the controllers and the simulator together. */
export class RadioRoom {
  readonly desk = new Desk();
  private readonly others = new Others();
  private last = -Infinity;
  private scene: Scene | null = null;
  private open = false;
  private at = 0;
  private note: { text: string; until: number } | null = null;
  private safe = { ft: 1000, time: -Infinity };
  readonly voice = new RadioVoice();
  /** The line that the player has spoken: nobody says it once more. */
  private live = 0;
  /** The line that was given to the voice last. */
  private spoken = 0;
  /** Whether it is really heard, and how long it was thought to take, s. */
  private voiced = false;
  private length = 0;
  /** The airport whose voices are here. */
  private ready: string | null = null;

  constructor(private readonly w: RadioWorld) {}

  /** For the memory of the flight. */
  get memory(): object[] {
    return [this.desk.mind, this.desk.channel];
  }

  reset(): void {
    this.desk.reset();
    this.others.reset();
    this.last = -Infinity;
    this.scene = null;
    this.open = false;
    this.hush();
  }

  /** Nobody speaks while the flight stands still. */
  hush(): void {
    this.voice.stop();
    this.w.duck(false);
  }

  /** Gives the voice what is said on this frequency, and waits for slow speakers. */
  private speak(s: Scene): void {
    const { voice } = this;
    const { now } = this.desk.channel;
    const heard = now?.khz === s.com ? now : null;
    if (heard && heard.id !== this.spoken) {
      this.spoken = heard.id;
      if (heard.id === this.live) heard.seconds = 0.6;
      this.length = heard.seconds;
      const station = this.stations(s).find((q) => q.khz === s.com)?.name ?? null;
      if (heard.id === this.live) voice.stop();
      else voice.say({ id: heard.id, voice: heard.voice, line: heard.line, station });
      this.voiced = voice.busy;
    } else if (!heard && voice.busy) voice.stop();
    if (heard && this.voiced) {
      const past = s.time - heard.from;
      // The line lasts as long as somebody speaks, but nobody waits for ever.
      if (!voice.busy) heard.seconds = Math.min(heard.seconds, past);
      else if (past > heard.seconds - 0.4 && heard.seconds < this.length * 2.2)
        heard.seconds += 0.3;
    }
    this.w.duck(voice.busy);
  }

  step(): void {
    const time = this.w.time();
    // After going back in time.
    if (time < this.last) {
      this.last = -Infinity;
      this.hush();
    }
    if (time - this.last < EVERY) return;
    this.last = time;
    const live = this.w.live();
    this.scene = live && this.look(time, live);
    if (!live || !this.scene) return;
    const { scene, desk } = this;
    const before = desk.mind.code;
    if (this.w.powered()) desk.step(scene);
    live.mine = desk.mind.mine;
    const { code, follow } = desk.mind;
    // The code is set when it has been read back.
    if (scene.auto && code && !desk.mind.reading && (code !== before || follow === 'squawk')) {
      this.w.squawk(code);
    }
    const [f] = scene.fields;
    if (f && this.w.powered()) this.overhear(live, f, scene);
    this.speak(scene);
    // The own voice and the controllers of the nearest airport are fetched before the first call.
    const place = f?.facts.towered ? f.facts.call : '';
    if (this.ready !== place && time > 5) {
      this.ready = place;
      this.voice.prepare(['me', ...(place ? [`${place} Ground`, `${place} Tower`] : [])]);
    }
  }

  private overhear(live: LiveTraffic, near: FieldScene, s: Scene): void {
    const own = s.fields.find((f) => {
      const { ground, tower, common } = f.facts;
      return [...Object.values(ground), ...Object.values(tower), common].includes(s.com);
    });
    const f = own ?? near;
    this.others.step(
      {
        ...{ time: s.time, com: s.com, wind: s.wind, facts: f.facts, ways: f.ways, right: f.right },
        flights: live.flights(f.facts.ident, s.time),
        company: (k) => (k < 0 ? null : (AIRLINES[k] ?? null)),
      },
      this.desk.channel,
    );
  }

  private look(time: number, live: LiveTraffic): Scene {
    const { w } = this;
    const player = w.player();
    const { at } = player;
    const wind = w.wind();
    const north = w.north();
    const fields = RADIO.flatMap((facts): FieldScene[] => {
      const f = live.field(facts.ident);
      const { x, y } = f.locate(at);
      const far = Math.hypot(x, y) / NM;
      if (far > REACH) return [];
      const flow = flowFor(f.ways.ends, TRAFFIC[facts.ident]!, wind);
      const dn = at.lat - f.ways.at.latDeg * DEG;
      const de = (at.lon - f.ways.at.lonDeg * DEG) * Math.cos(at.lat);
      return [
        {
          ...{ facts, ways: f.ways, miles: far, bearing: Math.atan2(de, dn) / DEG },
          spot: { x, y, turn: f.axis - player.heading, up: player.up, speed: player.speed },
          leave: flow.small?.leave ?? flow.leave,
          land: flow.small?.land ?? flow.land,
          right: TRAFFIC[facts.ident]!.right ?? [],
          uses: live.uses(facts.ident, time),
          taken: live.taken(facts.ident, time),
        },
      ];
    }).toSorted((a, b) => a.miles - b.miles);
    if (time - this.safe.time > 10 || time < this.safe.time)
      this.safe = { ft: this.hills(at), time };
    const cover = w.cover();
    return {
      ...{ time, fields, me: small('Cessna', w.mark), heightFt: at.height / 0.3048, com: w.com() },
      wind: { from: (((wind.from - north) % 360) + 360) % 360, kt: wind.speed / 0.514444 },
      sky: cover < 0.08 ? 'clear' : cover < 0.45 ? 'few' : cover < 0.85 ? 'broken' : 'overcast',
      ...{ inches: w.inches(), safeFt: this.safe.ft, goal: w.goal(), auto: w.auto() },
      letter: String.fromCharCode(65 + (Math.floor(w.hour()) % 26)),
      near: this.near(player),
      bravo: AIRSPACE.some(
        (a) =>
          a.kind === 'B' &&
          at.height / 0.3048 >= a.lowFt &&
          at.height / 0.3048 <= a.highFt &&
          inside(a.ring, at.lat / DEG, at.lon / DEG),
      ),
    };
  }

  /** A thousand feet over the highest ground within five miles. */
  private hills(at: Geo): number {
    let most = 0;
    for (let k = 0; k < 48; k++) {
      const [a, r] = [(k % 16) * 0.3927, (1 + Math.floor(k / 16)) * 3100];
      const lat = at.lat + (Math.cos(a) * r) / EARTH_A;
      const lon = at.lon + (Math.sin(a) * r) / (EARTH_A * Math.cos(at.lat));
      most = Math.max(most, this.w.ground({ lat, lon, height: 0 }));
    }
    return most / 0.3048 + 1000;
  }

  private near(p: Player): Near[] {
    return this.w.movers().flatMap((m) => {
      if (m.up < 60) return [];
      const north = (m.at.lat - p.at.lat) * EARTH_A;
      const east = (m.at.lon - p.at.lon) * EARTH_A * Math.cos(p.at.lat);
      const far = Math.hypot(north, east) / NM;
      if (far > 4) return [];
      const clock = (((Math.atan2(east, north) - p.heading) / DEG + 540) % 360) - 180;
      return [{ id: m.id, craft: m.name, miles: far, clock, heightFt: m.at.height / 0.3048 }];
    });
  }

  // ---- What the player does ----

  /** The calls that can be chosen: with a real radio only those on its frequency. */
  private calls(): Call[] {
    const { scene } = this;
    if (!scene || !this.w.powered()) return [];
    const all = this.desk.calls(scene);
    return scene.auto ? all : all.filter((c) => c.khz === scene.com);
  }

  toggle(open = !this.open): void {
    this.open = open;
    this.note = null;
    this.at = 0;
  }
  get isOpen(): boolean {
    return this.open;
  }
  /** Up and down through the choices. */
  move(by: number): void {
    const n = this.calls().length;
    if (n) this.at = (this.at + by + n) % n;
  }

  /** Says the call with this number, the first is 0; without one the call that is marked. */
  say(k = this.at): void {
    const call = this.calls()[k];
    if (!call || !this.scene) return;
    if (this.scene.auto) this.w.tune(call.khz);
    this.scene = { ...this.scene, com: call.khz };
    this.desk.choose(call.id, this.scene);
    this.open = false;
  }

  /** Who is on which frequency around here. */
  private stations(s: Scene): { khz: number; name: string }[] {
    return s.fields.flatMap(({ facts: f }) => [
      ...Object.values(f.ground).map((khz) => ({ khz, name: `${f.call} Ground` })),
      ...Object.values(f.tower).map((khz) => ({ khz, name: `${f.call} Tower` })),
      ...(f.common && !f.towered ? [{ khz: f.common, name: `${f.name} traffic` }] : []),
      { khz: f.area.khz, name: f.area.call },
      ...(f.weather ? [{ khz: f.weather, name: `${f.name} weather` }] : []),
    ]);
  }

  /** Words that are likely now: names around here, and what pilots say. */
  get likely(): { names: string; more: string } {
    const { scene } = this;
    const own = scene ? wordsOf({ text: '', pieces: scene.me.full.say.map(pieceOf) }) : '';
    const names = scene ? this.stations(scene).map((q) => q.name) : [];
    return { names: [own, ...new Set(names)].join(' '), more: PILOT_WORDS };
  }

  /**
   * Says something in free words, typed or spoken by the player. True if somebody could make sense of
   * it.
   */
  type(text: string, spoken = false): boolean {
    const { scene } = this;
    if (!scene || !text.trim() || !this.w.powered()) return false;
    const out = this.desk.listen(text, scene, scene.auto ? null : scene.com);
    const { now, waiting } = this.desk.channel;
    if (spoken) this.live = [...waiting, now].find((o) => o?.voice === 'me')?.id ?? 0;
    if (out.said) {
      if (scene.auto) this.w.tune(out.said.khz);
      this.scene = { ...scene, com: out.said.khz };
      this.open = false;
      this.note = null;
      return true;
    }
    const why = {
      unclear: 'Nobody understood that. Say it like one of these calls.',
      unfit: 'That does not fit right now. These calls do.',
      frequency: '',
    }[out.why];
    const other = 'call' in out ? out.call : null;
    this.note = {
      text: other
        ? `${other.name} is on ${frequency(other.khz).text}. Turn COM 1 there first.`
        : why,
      until: scene.time + NOTED,
    };
    // Whoever talks has no list open; it shows what would fit.
    this.open = true;
    return false;
  }

  get view(): RadioView | null {
    const { scene, desk } = this;
    if (!scene) return null;
    const { com, time } = scene;
    const calls = this.calls().slice(0, 6);
    const heard = desk.channel.heard.filter(
      (h) => h.khz === com && time < h.from + h.seconds + STAYS,
    );
    const known = this.stations(scene);
    const wanted = desk.calls(scene)[0];
    const hint = !this.w.powered()
      ? 'The radio has no current'
      : !calls.length && wanted && wanted.khz !== com
        ? `Turn COM 1 to ${frequency(wanted.khz).text} for ${wanted.name}`
        : null;
    return {
      ...{ open: this.open, at: Math.min(this.at, Math.max(0, calls.length - 1)), hint },
      calls: calls.map((c) => ({ ...c, mhz: frequency(c.khz).text })),
      heard: heard.slice(-3).map((h) => ({
        ...{ id: h.id, who: h.who, text: h.line.text, own: h.voice === 'me' },
        now: desk.channel.now?.id === h.id,
      })),
      mhz: frequency(com).text,
      name: known.find((q) => q.khz === com)?.name ?? null,
      asked: !!desk.mind.reading && !desk.mind.due,
      note: this.note && time < this.note.until ? this.note.text : null,
    };
  }
}
