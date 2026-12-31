import { RADIO } from '../../src/data/radio/index.ts';
import { loadWays, TRAFFIC } from '../../src/data/traffic.ts';
import { Desk, type Near, type Scene } from '../../src/radio/desk.ts';
import { type Line, small } from '../../src/radio/line.ts';
import type { Spot } from '../../src/radio/place.ts';
import { CRAFT } from '../../src/traffic/craft.ts';
import { LiveTraffic } from '../../src/traffic/live.ts';
import { ROW } from '../../src/traffic/plan.ts';
import { Planner } from '../../src/traffic/planner.ts';
import { flowFor } from '../../src/traffic/schedule.ts';
import type { End } from '../../src/traffic/ways.ts';
import { type Carrier, PLACES } from '../../src/world/airfields.ts';

const files = await loadWays();
const kinds = Object.values(CRAFT).map((c) => ({
  ...{ name: c.name, class: PLACES[c.place]!, often: 1, length: c.long, wheel: c.wheel },
  ...{ body: [1, 1] as [number, number], from: 0, triangles: 1 },
  fin: [0, 0, 0, 0] as [number, number, number, number],
}));

/** A sentence as a speech recognizer would write it: numbers in words, no marks. */
const NAMES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const spoken = (text: string): string =>
  text
    .replace(/(\d),(\d{3}) ft/g, (_, k: string, h: string) =>
      [`${NAMES[+k]} thousand`, ...(+h ? [`${NAMES[+h / 100]} hundred`] : [])].join(' '),
    )
    .replace(/(\d)\.(\d)/g, '$1 point $2')
    .replace(/\d/g, (d) => ` ${NAMES[+d]} `)
    .replace(/[.,]/g, '')
    .replace(/\s+/g, ' ');

/** A pilot by script: moves through the world and uses the radio like a player with buttons. */
export class Pilot {
  readonly desk = new Desk();
  readonly live: LiveTraffic;
  readonly talk: string[] = [];
  /** Every line of all flights. */
  static readonly said: Line[] = [];
  time = 1000;
  /** Where it is, in the space of `home`. */
  spot: Spot = { x: 0, y: 0, turn: 0, up: 0, speed: 0 };
  com = 0;
  private last = 0;
  private readonly planner: Planner;
  /** How it uses the radio. */
  by: 'buttons' | 'typing' | 'talking' = 'buttons';
  /** Buttons that it leaves alone. */
  mute = false;
  bravo = false;
  near: Near[] = [];
  safeFt = 1000;

  constructor(
    public home: string,
    readonly goal: string | null,
    readonly wind = { from: 300, speed: 4 },
    busy = true,
    /** Airlines that come here; without them no airliner lands. */
    carriers: readonly Carrier[] = [],
    /** Stands with a tug, by airport. */
    tugs?: Readonly<Record<string, readonly number[]>>,
  ) {
    this.live = new LiveTraffic(files, () => 0);
    const facts = Object.fromEntries(
      Object.entries(TRAFFIC).map(([k, v]) => [k, busy ? v : { ...v, large: 0, small: 0 }]),
    );
    this.planner = new Planner({
      files,
      facts,
      kinds,
      carriers: carriers.map(({ fleet, at }) => ({ fleet, at })),
      day: 36000,
      ...(tugs && { tugs }),
    });
    this.look();
  }

  end(name: string, ident = this.home): End {
    return this.live.field(ident).ways.ends.find((e) => e.name === name)!;
  }

  private look(): void {
    const near = [...new Set([this.home, this.goal ?? this.home])];
    const look = { time: this.time, wind: this.wind, near, mine: this.desk.mind.mine };
    for (const _ of this.planner.look(look, (f) => this.live.hear(f, kinds[f.kind]!.name))) {
      // One plan after the other.
    }
  }

  scene(): Scene {
    const own = this.live.field(this.home);
    const fields = [this.home, ...(this.goal && this.goal !== this.home ? [this.goal] : [])].map(
      (ident) => {
        const f = this.live.field(ident);
        // From one flat space into the other.
        const [a, b] = [own.ways.at, f.ways.at];
        const world = own.axis - this.spot.turn;
        const north0 = this.spot.x * Math.cos(own.axis) + this.spot.y * Math.sin(own.axis);
        const east0 = this.spot.x * Math.sin(own.axis) - this.spot.y * Math.cos(own.axis);
        const north = north0 + (a.latDeg - b.latDeg) * 111_190;
        const east = east0 + (a.lonDeg - b.lonDeg) * 111_190 * Math.cos((a.latDeg * Math.PI) / 180);
        const x = east * Math.sin(f.axis) + north * Math.cos(f.axis);
        const y = -east * Math.cos(f.axis) + north * Math.sin(f.axis);
        const flow = flowFor(f.ways.ends, TRAFFIC[ident]!, this.wind);
        return {
          facts: RADIO.find((r) => r.ident === ident)!,
          ways: f.ways,
          spot: { ...this.spot, x, y, turn: f.axis - world },
          miles: Math.hypot(x, y) / 1852,
          bearing: (Math.atan2(east, north) * 180) / Math.PI,
          leave: flow.small?.leave ?? flow.leave,
          land: flow.small?.land ?? flow.land,
          right: TRAFFIC[ident]!.right ?? [],
          uses: this.live.uses(ident, this.time),
          taken: new Set<number>(),
        };
      },
    );
    return {
      ...{
        time: this.time,
        me: small('Cessna', 'N77SKY'),
        heightFt: this.spot.up * 3.28 + 5,
        com: this.com,
      },
      fields: fields.sort((p, q) => p.miles - q.miles),
      ...{
        wind: { from: 290, kt: 8 },
        inches: 29.92,
        sky: 'few' as const,
        safeFt: this.safeFt,
        letter: 'K',
      },
      ...{ near: this.near, bravo: this.bravo, goal: this.goal, auto: true },
    };
  }

  /** Presses a button; fails when it is not there. */
  press(id: string): void {
    const s = this.scene();
    const call = this.desk.calls(s).find((c) => c.id === id);
    if (call && this.by !== 'buttons') {
      const text = this.by === 'typing' ? call.text : spoken(call.text);
      const { said } = this.desk.listen(text, s);
      if (said?.id !== id) throw new Error(`"${text}" became ${said?.id ?? 'nothing'}, not ${id}`);
    } else if (!this.desk.choose(id, s)) {
      const there = this.desk.calls(s).map((c) => c.id);
      throw new Error(
        `No "${id}" at ${this.time}, only ${there.join(', ') || 'nothing'}\n${this.talk.join('\n')}`,
      );
    }
  }
  has(id: string): boolean {
    return this.desk.calls(this.scene()).some((c) => c.id === id);
  }

  /** Lets one second pass. */
  second(): void {
    for (let k = 0; k < 4; k++) {
      this.time += 0.25;
      this.desk.step(this.scene());
      const { heard } = this.desk.channel;
      for (const h of heard) {
        if (h.id <= this.last) continue;
        this.last = h.id;
        this.talk.push(`${h.who}: ${h.line.text}`);
        Pilot.said.push(h.line);
      }
    }
    const { spot } = this;
    const g = this.live.field(this.home);
    this.live.mine = this.desk.mind.mine;
    const north = spot.x * Math.cos(g.axis) + spot.y * Math.sin(g.axis);
    const east = spot.x * Math.sin(g.axis) - spot.y * Math.cos(g.axis);
    const lat = g.ways.at.latDeg + north / 111_190;
    const lon = g.ways.at.lonDeg + east / (111_190 * Math.cos((lat * Math.PI) / 180));
    const at = { lat: (lat * Math.PI) / 180, lon: (lon * Math.PI) / 180, height: spot.up };
    this.live.step(this.time, { at, heading: g.axis - spot.turn, up: spot.up, speed: spot.speed });
    this.look();
    if (!this.mute && this.has('read') && this.desk.channel.quiet(this.time)) this.press('read');
  }

  /** Waits until something is true. */
  until(what: () => boolean, most = 600): void {
    for (let k = 0; !what(); k++) {
      if (k > most) throw new Error(`Waited too long at ${this.time}\n${this.talk.join('\n')}`);
      this.second();
    }
  }
  settle(): void {
    this.until(
      () => !this.desk.mind.reading && !this.desk.mind.due && this.desk.channel.quiet(this.time),
      90,
    );
  }

  put(x: number, y: number, turn: number, up = 0, speed = 0): void {
    this.spot = { x, y, turn, up, speed };
  }

  /** Follows rows of places, one each second, until a condition is true or they end. */
  follow(rows: readonly number[], stop: () => boolean = () => false): boolean {
    for (let k = 0; k < rows.length / ROW; k++) {
      const [x, y, up, turn] = rows.slice(k * ROW, k * ROW + 4) as [number, number, number, number];
      this.put(x, y, turn, up, Math.hypot(x - this.spot.x, y - this.spot.y));
      this.second();
      if (stop()) return true;
    }
    return false;
  }

  /** Goes over to the space of another airport. */
  move(to: string): void {
    const s = this.scene().fields.find((f) => f.facts.ident === to)!;
    this.spot = { ...s.spot };
    this.home = to;
  }
}
