import type { FlightTimes } from '../traffic/live.ts';
import type { Ways } from '../traffic/ways.ts';
import { callsignOf, type Company } from './callsigns.ts';
import { EUROPE } from './cast.ts';
import { type Channel, CHAT } from './channel.ts';
import { frequency, handOf, line, runway, type Value, windOf, word } from './line.ts';
import { COMMON, PILOT, TOWER } from './phrases.ts';
import { frequencyFor, legOf, type StationFacts } from './place.ts';

export interface Around {
  time: number;
  /** Frequency that the player listens to, kHz. */
  com: number;
  wind: { from: number; kt: number };
  facts: StationFacts;
  ways: Ways;
  right: readonly string[];
  flights: readonly FlightTimes[];
  company: (carrier: number) => Company | null;
}

/** What the other aircraft and their controllers say on the frequency that the player hears. */
export class Others {
  private last = 0;
  /** Leg on which each aircraft was heard last, where there is no tower. */
  private legs: Record<number, string> = {};

  reset(): void {
    this.last = 0;
    this.legs = {};
  }

  step(a: Around, channel: Channel): void {
    const from =
      this.last && a.time - this.last < 3 && a.time > this.last ? this.last : a.time - 0.25;
    this.last = a.time;
    if (a.facts.towered) this.towered(a, channel, from);
    else if (a.com === a.facts.common) this.common(a, channel);
  }

  private towered(a: Around, channel: Channel, from: number): void {
    const { facts, com } = a;
    for (const f of a.flights) {
      const due = (t: number | null) => t !== null && t > from && t <= a.time;
      const tower = frequencyFor(facts.tower, f.end);
      const ground = frequencyFor(facts.ground, f.end);
      if (com !== tower && com !== ground) continue;
      const company = a.company(f.carrier);
      const me = callsignOf(f, company).short;
      const voice = `${company?.european ? EUROPE : ''}a${f.id}`;
      const values = { me, runway: runway(f.end), wind: windOf(a.wind.from, a.wind.kt) };
      const both = (khz: number, name: string, said: string, read: string | null, more = {}) => {
        if (khz !== com) return;
        const all: Record<string, Value> = { ...values, ...more };
        const station = `${facts.call} ${name}`;
        const base = { khz, rank: CHAT };
        channel.say({ ...base, voice: station, who: station, line: line(said, all) }, a.time);
        if (!read) return;
        const answer = line(read, all);
        channel.say({ ...base, voice, who: me.text, line: answer, age: 14 }, a.time);
      };
      const hand = handOf(a.right.includes(f.end) ? 'right' : 'left');
      if (due(f.takeoff && f.takeoff - 2)) {
        const phrase = f.what === 'circle' ? TOWER.goPattern : TOWER.go;
        both(tower, 'Tower', phrase, PILOT.goRead, { hand });
      }
      if (due(f.touch && f.touch - (f.what === 'circle' ? 70 : 130))) {
        both(tower, 'Tower', TOWER.land, PILOT.landRead);
      }
      if (due(f.left)) {
        both(tower, 'Tower', TOWER.exit, PILOT.exitRead, {
          khz: frequency(ground),
          way: word('Turning off'),
        });
      }
      if (due(f.left && f.left + 12)) {
        both(ground, 'Ground', TOWER.parkShort, PILOT.parkReadShort, {
          station: word(`${facts.call} Ground`),
        });
      }
      // They ask while the crew on the ground still waits for them.
      if (due(f.taxi && f.taxi - (f.carrier >= 0 ? 16 : 0))) {
        both(ground, 'Ground', TOWER.taxiShort, PILOT.taxiReadShort, {
          station: word(`${facts.call} Ground`),
        });
      }
    }
  }

  private common(a: Around, channel: Channel): void {
    for (const f of a.flights) {
      const { pose } = f;
      if (!pose) continue;
      const end = a.ways.ends.find((e) => e.name === f.end)!;
      const at = legOf(end, { x: pose.x, y: pose.y, turn: pose.turn, up: pose.up, speed: 40 });
      const now =
        pose.up < 2 && f.doing === 'takeoff' ? 'go' : at && at.leg !== 'upwind' ? at.leg : '';
      const before = this.legs[f.id];
      this.legs[f.id] = now;
      // Whoever was not there a moment ago is not new on this leg.
      if (!now || before === undefined || before === now) continue;
      const me = callsignOf(f, a.company(f.carrier));
      const plan = word(f.what === 'circle' ? 'staying in the pattern' : 'departing to the west');
      const values = {
        me: me.full,
        place: word(a.facts.name),
        runway: runway(f.end),
        hand: handOf(at?.hand ?? 'left'),
        plan,
      };
      const said = line(COMMON[now as keyof typeof COMMON], values);
      channel.say(
        { voice: `a${f.id}`, who: me.full.text, line: said, khz: a.facts.common!, rank: CHAT },
        a.time,
      );
    }
  }
}
