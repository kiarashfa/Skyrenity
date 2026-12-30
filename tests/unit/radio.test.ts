import { describe, expect, it } from 'vitest';
import { BrowserVoice, type Speaker } from '../../src/audio/radio-voice.ts';
import { loadWays } from '../../src/data/traffic.ts';
import { RADIO } from '../../src/data/radio/index.ts';
import { AIRLINES } from '../../src/data/airlines.ts';
import { MARK } from '../../src/data/aircraft/cessna-177b-paint.ts';
import { hear } from '../../src/radio/hear.ts';
import { MAKERS } from '../../src/radio/callsigns.ts';
import { castOf, EUROPE } from '../../src/radio/cast.ts';
import { Channel, CHAT, OWN, URGENT } from '../../src/radio/channel.ts';
import {
  airliner,
  altitude,
  clipOf,
  frequency,
  type Line,
  line,
  miles,
  pressure,
  runway,
  small,
  windOf,
  wordsOf,
} from '../../src/radio/line.ts';
import { takesOf } from '../../src/radio/clips.ts';
import { Others } from '../../src/radio/others.ts';
import { vocabulary } from '../../src/radio/vocabulary.ts';
import type { FlightTimes } from '../../src/traffic/live.ts';
import { COMMON, PILOT, TOWER, WEATHER } from '../../src/radio/phrases.ts';
import { frequencyFor, legOf, onRunway } from '../../src/radio/place.ts';
import { circle, comeBy, leaveBy } from '../../src/traffic/air.ts';
import { CRAFT } from '../../src/traffic/craft.ts';
import { ROW } from '../../src/traffic/plan.ts';
import type { End } from '../../src/traffic/ways.ts';
import { Pilot } from './radio-pilot.ts';

const every = (await loadWays()) as { edges: unknown[][]; runways: unknown[][] }[];
/** The list from which the voices are recorded. */
const recordings = (europe: boolean) =>
  vocabulary(
    {
      facts: RADIO,
      runways: [...new Set(every.flatMap((w) => w.runways.flatMap((r) => [`${r[5]}`, `${r[6]}`])))],
      taxiways: [...new Set(every.flatMap((w) => w.edges.map((e) => `${e[3]}`)))],
      companies: AIRLINES,
      mark: MARK,
    },
    europe,
  );

const CARDINAL = CRAFT['high']!;
const say = (v: { say: readonly string[] }) => v.say.join(' ');

describe('words on the radio', () => {
  it('are said as pilots say them', () => {
    expect(say(runway('28R'))).toBe('two eight right');
    expect(say(altitude(4500))).toBe('four thousand five hundred');
    expect(say(altitude(11_000))).toBe('one one thousand');
    expect(say(frequency(118_025))).toBe('one one eight point zero two five');
    expect(frequency(119_000).text).toBe('119.0');
    expect(say(windOf(287, 8))).toBe('two niner zero at eight');
    expect(windOf(3, 12).text).toBe('360 at 12');
    expect(say(windOf(90, 1))).toBe('calm');
    expect(say(pressure(29.92))).toBe('two niner niner two');
    expect(say(miles(1))).toBe('one mile');
    expect(say(miles(12))).toBe('twelve miles');
  });

  it('name aircraft', () => {
    const me = small('Cessna', 'N77SKY');
    expect(say(me.full)).toBe('Cessna seven seven sierra kilo yankee');
    expect(me.short.text).toBe('Cessna SKY');
    expect(say(airliner('United', 1509, false).full)).toBe('United fifteen zero niner');
    expect(say(airliner('Speedbird', 48, true).full)).toBe('Speedbird forty eight heavy');
    expect(say(airliner('Delta', 700, false).full)).toBe('Delta seven hundred');
  });

  it('are the same in the caption and in the voice', () => {
    const l = line(TOWER.go, {
      me: small('Cessna', 'N77SKY').short,
      wind: windOf(290, 8),
      runway: runway('30'),
    });
    expect(l.text).toBe('Cessna SKY, wind 290 at 8, runway 30, cleared for takeoff.');
    expect(l.pieces.map((p) => p.say).join(' ')).toBe(
      'Cessna sierra kilo yankee wind two niner zero at eight runway three zero cleared for takeoff',
    );
    // What belongs together is one recording, and the voice goes down at the end.
    expect(l.pieces.map(clipOf)).toEqual([
      ...['Cessna', 'sierra kilo yankee', 'wind two niner zero', 'at eight', 'runway three zero'],
      'cleared for takeoff.',
    ]);
    expect(wordsOf(l)).toBe(
      'Cessna sierra kilo yankee, wind two niner zero at eight, runway three zero, cleared for takeoff.',
    );
    expect(() => line(TOWER.go, {})).toThrow('lacks me');
  });

  it('come from phrases that are clean', () => {
    for (const set of [PILOT, TOWER, COMMON, WEATHER]) {
      for (const [name, phrase] of Object.entries(set)) {
        expect(phrase, name).toMatch(/^[A-Za-z{][\w{},.' ]*[.]$/);
      }
    }
  });
});

describe('stations', () => {
  it('have frequencies of the air band', () => {
    expect(RADIO).toHaveLength(12);
    for (const f of RADIO) {
      const all = [...Object.values(f.ground), ...Object.values(f.tower), f.area.khz];
      for (const k of [...all, f.weather ?? 120_000, f.common ?? 120_000]) {
        expect(k, f.ident).toBeGreaterThanOrEqual(118_000);
        expect(k, f.ident).toBeLessThan(137_000);
      }
      expect(f.towered).toBe(Object.keys(f.tower).length > 0);
      if (!f.towered) expect(f.common).not.toBeNull();
    }
  });

  it('look after their own runways', () => {
    const oak = RADIO.find((f) => f.ident === 'KOAK')!;
    expect(frequencyFor(oak.tower, '28R')).toBe(118_300);
    expect(frequencyFor(oak.tower, '30')).toBe(127_200);
  });
});

describe('the channel', () => {
  const l = (text: string) => line(text);
  const say_ = (c: Channel, text: string, rank: number, time: number) =>
    c.say({ voice: text, who: text, line: l(text), khz: 119_000, rank }, time);

  it('lets one speak at a time, and never says what is too old', () => {
    const c = new Channel();
    say_(c, 'first one', CHAT, 0);
    say_(c, 'second one', CHAT, 0);
    expect(c.now?.who).toBe('first one');
    c.step(0.2);
    expect(c.now?.who).toBe('first one');
    c.step(30);
    c.step(31);
    expect(c.now).toBeNull();
    expect(c.heard.map((h) => h.who)).toEqual(['first one']);
  });

  it('lets a warning cut in and the player cut off small talk', () => {
    const c = new Channel();
    say_(c, 'small talk', CHAT, 0);
    say_(c, 'my call', OWN, 0.1);
    c.step(0.6);
    expect(c.now?.who).toBe('my call');
    say_(c, 'go around', URGENT, 0.7);
    expect(c.now?.who).toBe('go around');
  });
});

describe('the voices of the browser', () => {
  const voice = (name: string, localService: boolean, lang = 'en-US') => ({
    name,
    localService,
    lang,
  });
  const hello = { line: line('Hello.'), station: null };
  const open = (...voices: ReturnType<typeof voice>[]) => {
    const said: SpeechSynthesisUtterance[] = [];
    const speaker: Speaker = {
      getVoices: () => voices,
      speak: (u) => said.push(u),
      cancel: () => {},
    };
    const v = new BrowserVoice(speaker, (text) => ({ text }) as SpeechSynthesisUtterance);
    v.setVolume(0.7);
    return { v, said };
  };

  it('never leave the computer', () => {
    const none = open(voice('Far', false), voice('Hier', true, 'de-DE'));
    none.v.say({ id: 1, voice: 'a', ...hello });
    expect(none.said).toEqual([]);
    const some = open(voice('Far', false), voice('Near', true), voice('British', true, 'en-GB'));
    for (let id = 0; id < 20; id++) some.v.say({ id, voice: `a${id}`, ...hello });
    expect(new Set(some.said.map((u) => u.voice!.name))).toEqual(new Set(['Near']));
    some.v.say({ id: 30, voice: 'eu:a5', ...hello });
    expect(some.said.at(-1)!.voice!.name).toBe('British');
  });

  it('stay the same for one speaker, and are silent without sound', () => {
    const { v, said } = open(voice('One', true), voice('Two', true), voice('Three', true));
    const say = (id: number, who: string) => v.say({ id, voice: who, ...hello });
    say(1, 'San Carlos Tower');
    say(2, 'a77');
    say(3, 'San Carlos Tower');
    expect([said[0]!.voice, said[0]!.pitch]).toEqual([said[2]!.voice, said[2]!.pitch]);
    expect(v.speaking).toBe(3);
    v.setVolume(0);
    expect(v.speaking).toBeNull();
    say(4, 'a77');
    expect(said).toHaveLength(3);
  });
});

/** Puts a pilot in front of the hold line of its runway. */
function toHold(p: Pilot, e: End): void {
  const { ways } = p.live.field(p.home);
  const off = (q: readonly [number, number]) => Math.hypot(q[0] - e.from[0], q[1] - e.from[1]);
  const [n] = [...ways.holds]
    .filter(([, mask]) => (mask >> e.runway) & 1)
    .toSorted((a, b) => off(ways.nodes[a[0]]!) - off(ways.nodes[b[0]]!))[0]!;
  const [x, y] = ways.nodes[n]!;
  const left = (y - e.from[1]) * e.way[0] - (x - e.from[0]) * e.way[1];
  p.put(x, y, e.turn + (left > 0 ? -1.5 : 1.5));
  p.second();
}
/** From a stand to the clearance for takeoff. */
function goOut(p: Pilot, plan: string): End {
  const s = p.live.field(p.home).ways.stands[5]!;
  p.put(s.x, s.y, s.turn);
  p.second();
  p.press(`taxi:${plan}`);
  p.settle();
  expect(p.desk.mind.phase).toBe('taxi');
  const e = p.end(p.desk.mind.runway!);
  toHold(p, e);
  p.press('ready');
  p.until(() => p.desk.mind.phase === 'takeoff');
  p.settle();
  return e;
}
/** Rolls out on the runway, leaves it and gets to the ramp. */
function rollOut(p: Pilot, e: End): void {
  for (let v = 30; v > 6; v -= 1.6) {
    p.put(p.spot.x + e.way[0] * v, p.spot.y + e.way[1] * v, e.turn, 0, v);
    p.second();
  }
  p.settle();
  const { ways } = p.live.field(p.home);
  const s = ways.stands[5]!;
  p.put(s.x + 80, s.y, s.turn, 0, 4);
  p.until(() => p.has('clear'), 20);
  p.press('clear');
  p.settle();
  p.put(s.x, s.y, s.turn);
  p.until(() => p.desk.mind.phase === 'free', 60);
}
const last = (p: Pilot, who: string) => p.talk.filter((t) => t.startsWith(who)).at(-1) ?? '';

describe('a flight by radio', () => {
  it.each(['buttons', 'typing', 'talking'] as const)(
    'goes to Half Moon Bay and back by %s',
    (by) => {
      const p = new Pilot('KSQL', 'KHAF');
      p.by = by;
      const out = goOut(p, 'west');
      p.follow(leaveBy(out, 20, 230, CARDINAL), () => p.has('leaving'));
      p.press('leaving');
      p.settle();
      expect(last(p, 'San Carlos Tower')).toContain('frequency change approved');
      expect(p.desk.mind.phase).toBe('free');

      // No tower there: only announcements, and nobody answers.
      p.move('KHAF');
      const [name] = p.scene().fields[0]!.land;
      const coast = p.end(name!);
      const said = new Set<string>();
      p.follow(circle(coast, 0, 110, false, 0, CARDINAL).slice(ROW * 60), () => {
        for (const leg of ['downwind', 'base', 'final']) {
          const id = `common:${leg}`;
          if (said.has(id) || !p.has(id)) continue;
          said.add(id);
          p.press(id);
        }
        return p.spot.up <= 0;
      });
      expect([...said]).toEqual(['common:downwind', 'common:base', 'common:final']);
      expect(p.talk.at(-1)).toMatch(
        /^You: Half Moon Bay traffic, .*final runway 30, Half Moon Bay\.$/,
      );
      expect(p.desk.mind.reading).toBeNull();

      // Back again: from the west into the circuit of San Carlos.
      const back = new Pilot('KSQL', 'KSQL');
      back.by = by;
      const home = back.end(back.scene().fields[0]!.land[0]!);
      const rows = comeBy(home, home.displaced + 110, home.course, CARDINAL);
      back.follow(rows.slice(ROW * 60), () => back.has('inbound'));
      back.press('inbound');
      back.settle();
      expect(last(back, 'San Carlos Tower')).toMatch(
        /enter (left|right) downwind runway 30, report midfield/,
      );
      const lap = circle(home, 0, home.displaced + 110, false, 0, CARDINAL).slice(ROW * 60);
      let asked = false;
      const down = () => {
        if (!asked && back.has('downwind')) {
          asked = true;
          back.press('downwind');
        }
        return back.spot.up <= 0;
      };
      back.follow(lap, down);
      // The clearance came in time.
      expect(back.talk.some((t) => /cleared to land/.test(t) && t.startsWith('San Carlos'))).toBe(
        true,
      );
      rollOut(back, home);
      expect(back.talk.join('\n')).toMatch(/contact ground 118\.025/);
      expect(back.talk.join('\n')).toMatch(
        /Ground: Cessna SKY, San Carlos Ground, taxi to parking/,
      );
    },
  );

  it('corrects a wrong readback', () => {
    const p = new Pilot('KSQL', 'KHAF', undefined, false);
    p.mute = true;
    const s = p.live.field('KSQL').ways.stands[5]!;
    p.put(s.x, s.y, s.turn);
    p.second();
    p.press('taxi:west');
    p.until(() => p.has('read') && p.desk.channel.quiet(p.time));
    p.desk.choose('read', p.scene(), { runway: runway('12') });
    p.until(() => p.talk.some((t) => t.includes('negative, I say again')), 40);
    p.until(() => p.has('read') && p.desk.channel.quiet(p.time));
    expect(last(p, 'San Carlos Ground')).toContain('runway 30, taxi via');
    p.desk.choose('read', p.scene(), { runway: runway('30') });
    p.until(() => !p.desk.mind.reading, 20);
    expect(p.desk.mind.phase).toBe('taxi');
  });

  it('may be ignored: the controller asks once more and goes on', () => {
    const p = new Pilot('KSQL', 'KHAF', undefined, false);
    p.mute = true;
    const s = p.live.field('KSQL').ways.stands[5]!;
    p.put(s.x, s.y, s.turn);
    p.second();
    p.press('taxi:west');
    p.until(() => !!p.desk.mind.reading);
    p.until(() => !p.desk.mind.reading, 80);
    expect(p.talk.filter((t) => t.includes('taxi via')).length).toBe(2);
    // Without any call nobody says a word.
    const silent = new Pilot('KSQL', 'KHAF', undefined, false);
    const e = silent.end('30');
    silent.follow(leaveBy(e, 20, 230, CARDINAL).slice(0, ROW * 120));
    expect(silent.talk).toEqual([]);
  });

  it('sends the player around when somebody is on the runway', () => {
    const p = new Pilot('KSQL', 'KSQL', undefined, false);
    const e = p.end('30');
    const { mind } = p.desk;
    Object.assign(mind, { field: 'KSQL', phase: 'reported', runway: '30', hand: 'right' });
    mind.known.push('San Carlos Tower');
    // Somebody has the runway for the next minutes.
    const uses = p.live.uses.bind(p.live);
    p.live.uses = (ident, time) => [
      ...uses(ident, time),
      {
        id: 9,
        runway: e.runway,
        end: '30',
        kind: 'leave',
        from: time - 9,
        to: time + 90,
        over: [time, time + 90],
        touch: null,
        craft: 'high',
      },
    ];
    p.follow(comeBy(e, e.displaced + 110, (e.course + 180) % 360, CARDINAL).slice(ROW * 150), () =>
      p.talk.some((t) => t.includes('go around')),
    );
    expect(last(p, 'San Carlos Tower')).toMatch(/go around, aircraft on the runway/);
    expect(mind.phase).toBe('flying');
  });
});

describe('approach', () => {
  const NM = 1852;
  /** In the air west of San Carlos, on the way to San Francisco. */
  const aloft = () => {
    const p = new Pilot('KSQL', 'KSFO', undefined, false);
    p.put(9 * NM, 9 * NM, 0, 700, 50);
    p.second();
    p.press('follow');
    p.settle();
    p.until(() => p.desk.mind.follow === 'yes', 40);
    p.settle();
    return p;
  };

  it('gives a code, finds the aircraft and lets it go again', () => {
    const p = aloft();
    const said = p.talk.join('\n');
    expect(said).toMatch(/NorCal Approach: Cessna SKY, NorCal Approach, squawk 4[0-7]{3}\./);
    expect(said).toMatch(/You: Squawk 4[0-7]{3}, Cessna SKY\./);
    expect(said).toMatch(
      /radar contact, \d+ miles? \w+ of San (Carlos|Francisco), altimeter 29\.92/,
    );
    p.press('endFollow');
    p.until(() => p.desk.mind.follow === 'no', 30);
    p.settle();
    expect(last(p, 'NorCal')).toContain('radar service terminated');
    expect(p.desk.mind.code).toBe('1200');
  });

  it('points out other aircraft, once', () => {
    const p = aloft();
    p.near = [{ id: 5, craft: 'b738', miles: 2.1, clock: 62, heightFt: 3000 }];
    p.until(() => p.has('sight'), 20);
    expect(last(p, 'NorCal')).toContain("traffic, 2 o'clock, 2 miles, a Boeing 737 at 3,000 ft");
    p.press('sight');
    for (let k = 0; k < 40; k++) p.second();
    expect(p.talk.filter((t) => t.includes("o'clock"))).toHaveLength(1);
  });

  it('clears into the bravo, never below the hills', () => {
    const p = aloft();
    p.safeFt = 3300;
    p.press('bravo');
    p.settle();
    expect(p.talk.join('\n')).toMatch(/cleared through the bravo airspace, maintain 3,500 ft/);
    const strayed = aloft();
    strayed.bravo = true;
    strayed.until(() => strayed.talk.some((t) => t.includes('without a clearance')), 60);
  });
});

describe('a clearance', () => {
  /** Whoever else is on the runway of the player, or about to touch it. */
  const others = (p: Pilot, e: End) => {
    const g = p.live.field(p.home);
    return p.live
      .at(p.time)
      .filter((m) => m.ident === p.home && m.up < 8 && onRunway(e, g.locate(m.at), -4));
  };

  it('for takeoff is never given while others need the runway', { timeout: 40_000 }, () => {
    let given = 0;
    let waited = 0;
    for (const [home, from] of [
      ['KSQL', 300],
      ['KPAO', 320],
      ['KLVK', 250],
      ['KAPC', 200],
    ] as const) {
      for (let begin = 0; begin < 3; begin++) {
        const p = new Pilot(home, home, { from, speed: 4 });
        for (let k = 0; k < begin * 140; k++) p.second();
        const e = goOut(p, 'pattern');
        given++;
        if (p.talk.some((t) => t.includes('hold short of'))) waited++;
        p.follow(leaveBy(e, 20, e.course, CARDINAL).slice(0, 45 * ROW), () => {
          expect(others(p, e), `${home}\n${p.talk.join('\n')}`).toEqual([]);
          return false;
        });
      }
    }
    expect(given).toBe(12);
    expect(waited).toBeGreaterThan(0);
  });

  it('to land leads to a free runway', { timeout: 40_000 }, () => {
    let landed = 0;
    for (const [home, from] of [
      ['KSQL', 300],
      ['KPAO', 320],
      ['KHWD', 290],
      ['KAPC', 200],
    ] as const) {
      for (let begin = 0; begin < 3; begin++) {
        const p = new Pilot(home, home, { from, speed: 4 });
        for (let k = 0; k < begin * 160; k++) p.second();
        const e = p.end(p.scene().fields[0]!.land[0]!);
        const right = p.scene().fields[0]!.right.includes(e.name);
        const { mind } = p.desk;
        Object.assign(mind, {
          field: home,
          phase: 'inbound',
          runway: e.name,
          hand: right ? 'right' : 'left',
        });
        let wide = 0;
        let told = false;
        // Whoever is told to extend flies a longer downwind leg.
        for (let tries = 0; tries < 6; tries++) {
          const rows = circle(e, 0, e.displaced + 110, !right, wide, CARDINAL).slice(ROW * 65);
          const stop = p.follow(rows, () => {
            if (!told && p.has('downwind')) {
              told = true;
              p.press('downwind');
            }
            if (mind.phase === 'landing' && p.spot.up < 25) {
              expect(others(p, e), `${home}\n${p.talk.join('\n')}`).toEqual([]);
            }
            const final = legOf(e, p.spot)?.leg === 'final';
            return mind.phase !== 'landing' && final && p.spot.up < 60;
          });
          if (!stop) break;
          wide += 900;
          told = false;
          Object.assign(mind, { phase: 'inbound', reading: null, due: null });
        }
        if (mind.phase === 'landing' || mind.phase === 'landed') landed++;
      }
    }
    expect(landed).toBeGreaterThan(8);
  });
});

describe('free words', () => {
  const found = (text: string) => {
    const { about, values, plan } = hear(text);
    const all = Object.entries(values).map(([k, v]) => `${k} ${v.text}`);
    return [about[0] ?? '-', ...all.toSorted(), ...(plan ? [`plan ${plan}`] : [])].join(' | ');
  };

  it.each([
    ['ready for departure runway 30', 'ready | runway 30'],
    ['N77SKY holding short rwy 28R, ready to go', 'ready | runway 28R'],
    ['San Carlos ground, request taxi, southbound', 'taxi | plan south'],
    ['ready to taxi, departing to the north west', 'taxi | side northwest | plan northwest'],
    ['taxi please, staying in the pattern', 'taxi | plan pattern'],
    ['runway three zero via juliet, kilo, Cessna sierra kilo yankee', '- | runway 30 | way J, K'],
    ['Runway 30, taxi via J and K1', 'taxi | runway 30 | way J, K1'],
    ['cross 28 left, runway 28 right via alpha', '- | cross 28L | runway 28R | way A'],
    ['Cleared to land three zero', 'inbound | runway 30'],
    [
      '5 miles south at 2,500 with information kilo, landing',
      'inbound | height 2,500 ft | letter K | miles 5 miles | side south',
    ],
    [
      'ten miles northeast, four thousand five hundred, inbound',
      'inbound | height 4,500 ft | miles 10 miles | side northeast',
    ],
    ['left downwind runway one four, midfield', 'downwind | hand left | runway 14'],
    ['3 mile final 30', 'final | miles 3 miles | runway 30'],
    ['contact ground one one eight point zero two five', '- | khz 118.025'],
    ['ground 118.02, bye', '- | khz 118.025'],
    ['one two one decimal seven', '- | khz 121.7'],
    ['squawk 4213', '- | code 4213'],
    ['squawking four two one three', '- | code 4213'],
    ['Squawk 4-5-15, Cessna', '- | code 4515'],
    ['clear of runway 19 are right', 'clear | runway 19R'],
    ['midfield right down one, runway 1-9 or right', 'downwind | hand right | runway 19R'],
    ['Runway 2.8 left, taxi via Zulu', 'taxi | runway 28L | way Z'],
    ['ready runway to eight left', 'ready | runway 28L'],
    ['going around', 'around'],
    ['request touch-and-go', 'again'],
    ['request flight following to Half Moon Bay', 'follow'],
    ['cancel flight following', 'endFollow'],
    ['request transition through the bravo', 'bravo'],
    ['negative contact', 'looking'],
    ['traffic in sight', 'sight'],
    ['number two, cleared to land runway 30', 'inbound | number 2 | runway 30'],
    ['clear of runway 12, taxi to parking', 'clear | runway 12'],
    ['good morning', '-'],
  ])('%s', (text, meant) => expect(found(text)).toBe(meant));

  const atRamp = () => {
    const p = new Pilot('KSQL', 'KHAF', undefined, false);
    p.mute = true;
    const s = p.live.field('KSQL').ways.stands[5]!;
    p.put(s.x, s.y, s.turn);
    p.second();
    return p;
  };
  const waits = (p: Pilot) => p.until(() => p.has('read') && p.desk.channel.quiet(p.time), 60);

  it('may ask for any direction', () => {
    const p = atRamp();
    expect(p.desk.listen('request taxi, southbound', p.scene()).said?.id).toBe('taxi:south');
    p.second();
    expect(last(p, 'You')).toContain('departing to the south');
    expect(p.desk.mind.plan).toBe('south');
  });

  it('are asked for again when nobody understands them', () => {
    const p = atRamp();
    p.com = 118_025;
    const nothing = p.desk.listen('what a lovely day', p.scene());
    expect(nothing).toEqual({ said: null, why: 'unclear' });
    p.until(() => last(p, 'San Carlos Ground') !== '', 20);
    expect(last(p, 'You')).toBe('You: What a lovely day');
    expect(last(p, 'San Carlos Ground')).toContain('Station calling, say again.');
    p.settle();
    expect(p.desk.listen('traffic in sight', p.scene())).toEqual({ said: null, why: 'unfit' });
    p.settle();
    // With a real radio the tower does not hear what is said on another frequency.
    const wrong = p.desk.listen('ready to taxi', p.scene(), 119_000);
    expect(wrong).toMatchObject({ why: 'frequency', call: { khz: 118_025 } });
    expect(p.desk.mind.phase).toBe('free');
  });

  it('are compared with the clearance', () => {
    const p = atRamp();
    p.press('taxi:west');
    waits(p);
    p.desk.listen('roger', p.scene());
    p.until(() => p.talk.some((t) => t.includes('read back the runway')), 20);
    expect(last(p, 'You')).toBe('You: Roger, Cessna SKY.');
    waits(p);
    p.desk.listen('runway 12 via juliett', p.scene());
    p.until(() => p.talk.some((t) => t.includes('negative, I say again')), 20);
    expect(last(p, 'You')).toContain('unway 12');
    waits(p);
    p.desk.listen('say again?', p.scene());
    p.second();
    waits(p);
    expect(p.desk.mind.phase).not.toBe('ready');
    p.desk.listen('three zero, sierra kilo yankee', p.scene());
    p.until(() => !p.desk.mind.reading, 20);
    expect(p.desk.mind.phase).toBe('taxi');
  });
});

describe('the recordings', () => {
  const words = new Set(recordings(false));
  const british = new Set(recordings(true));
  const missing = (l: Line, all: Set<string>) =>
    l.pieces.filter((p) => !all.has(clipOf(p)) && !all.has(p.say)).map((p) => p.say);

  it('cover everything that was said in all flights above', () => {
    expect(Pilot.said.length).toBeGreaterThan(200);
    const free = /lovely|raffic in sight$|eady to taxi$/;
    const all = Pilot.said.filter((l) => !free.test(l.text)).flatMap((l) => missing(l, words));
    expect([...new Set(all)]).toEqual([]);
  });

  it('cover what others say at every airport, also those from Europe', () => {
    let count = 0;
    for (const facts of RADIO) {
      const { ways } = new Pilot(facts.ident, null, undefined, false).live.field(facts.ident);
      for (const com of [...Object.values(facts.tower), ...Object.values(facts.ground)]) {
        const channel = new Channel();
        channel.say = (w) => {
          count++;
          const europe = w.voice.startsWith(EUROPE);
          expect(missing(w.line, europe ? british : words), w.line.text).toEqual([]);
          return { ...w, id: 0, until: 0, from: 0, seconds: 0 };
        };
        for (let id = 1; id < 150; id++) {
          const end = ways.ends[id % ways.ends.length]!.name;
          const carrier = facts.towered ? (id % (AIRLINES.length + 6)) - 6 : -1;
          const times = { takeoff: 102, touch: 100, left: 100, taxi: 100 };
          const craft = Object.keys(MAKERS)[id % 6]!;
          const flight = { ...times, id, craft, carrier, end, heavy: id % 5 === 0, pose: null };
          const what = id % 7 ? 'leave' : 'circle';
          new Others().step(
            {
              ...{ time: 100, com, wind: { from: id * 9, kt: id % 40 }, facts, ways, right: [] },
              flights: [{ ...flight, what, doing: 'taxi' } as unknown as FlightTimes],
              company: (k) => AIRLINES[k] ?? null,
            },
            channel,
          );
        }
      }
    }
    expect(count).toBeGreaterThan(3000);
  });

  it('are put together with rests, and from smaller parts where one is missing', () => {
    const l = line('{me}, runway {runway}, cleared to land.', {
      me: small('Cessna', 'N77SKY').short,
      runway: runway('28R'),
    });
    const there = new Set(['Cessna', 'sierra kilo yankee', 'runway', 'two eight right']);
    expect(takesOf(l, (c) => there.has(c))).toBeNull();
    there.add('cleared to land');
    expect(takesOf(l, (c) => there.has(c))).toEqual([
      { clip: 'Cessna', rest: 0.055 },
      { clip: 'sierra kilo yankee', rest: 0.11 },
      { clip: 'runway', rest: 0.055 },
      { clip: 'two eight right', rest: 0.11 },
      { clip: 'cleared to land', rest: 0 },
    ]);
  });

  it('are read by different people', () => {
    for (const { call, towered, area } of RADIO) {
      const crew = [`${call} Ground`, `${call} Tower`].map((s) => castOf(s).reader);
      if (towered) expect(new Set(crew).size, call).toBe(2);
      expect(castOf(area.call).reader).not.toBe(castOf('me').reader);
      for (let id = 0; id < 60; id++) {
        const pilot = castOf(`a${id}`, crew[1]);
        expect(pilot).toEqual(castOf(`a${id}`, crew[1]));
        expect([crew[1], castOf('me').reader]).not.toContain(pilot.reader);
        expect(['emma', 'george']).toContain(castOf(`eu:a${id}`, crew[1]).reader);
      }
    }
    const all = Array.from({ length: 200 }, (_, id) => castOf(`a${id}`));
    expect(new Set(all.map((p) => p.reader)).size).toBe(7);
    expect(new Set(all.map((p) => `${p.reader} ${p.rate}`)).size).toBeGreaterThan(30);
  });
});
