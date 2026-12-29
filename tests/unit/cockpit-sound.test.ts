import { describe, expect, it } from 'vitest';
import list from '../../src/data/stations/bay.json';
import { CabinSounds } from '../../src/app/cabin-sounds.ts';
import { GpsUnit } from '../../src/app/gps-unit.ts';
import { Hands } from '../../src/app/hands.ts';
import { StartUp } from '../../src/app/start-up.ts';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { type Cues, restingCues } from '../../src/audio/cues.ts';
import { KNOCKS, type KnockName } from '../../src/audio/knock.ts';
import { lengthOf, morse } from '../../src/audio/speaker.ts';
import { Synth } from '../../src/audio/synth.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { CARDINAL_VOICE } from '../../src/data/aircraft/cessna-177b-sound.ts';
import { CONTROL_PARTS } from '../../src/render/cockpit/controls.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { Assist, noWishes } from '../../src/sim/flight/assist.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { geoDeg } from '../../src/sim/math/geo.ts';
import { Avionics } from '../../src/sim/nav/avionics.ts';
import { Instruments } from '../../src/sim/systems/instruments.ts';
import { Systems } from '../../src/sim/systems/systems.ts';

/** A cockpit with somebody who listens. */
function cockpit(dark = false) {
  const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
  const lowest = Math.max(...AIRCRAFT.wheels.map((w) => w.at.z)) - model.mass.cg.z;
  const at = geoDeg(37.5, -122.3, dark ? lowest - 0.08 : 900);
  model.place(at, { heading: 1, pitch: 0, bank: 0 }, dark ? 0 : 55, 0, dark ? 0 : 2300);
  const assist = new Assist();
  assist.help = HELP.real;
  const wish = noWishes();
  const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
  systems.coPilot = false;
  model.service.fire = !dark;
  systems.reset(model, dark);
  const instruments = new Instruments();
  instruments.update(model, systems, 0);
  const avionics = new Avionics();
  avionics.use(list);
  avionics.reset(dark);
  let landing = false;
  const hands = new Hands({
    systems,
    assist,
    wish,
    instruments,
    avionics,
    gps: new GpsUnit(avionics, () => 0, 'yoke'),
    sensed: () => avionics.sensed(model, systems, instruments.readings.altitudeFt),
    landingLight: { read: () => landing, write: (on) => (landing = on) },
    pressure: (pa) => (instruments.settingPa = pa),
  });
  const sounds = new CabinSounds({
    hands,
    systems,
    avionics,
    side: (part) => (part.startsWith('breaker') ? 1 : 0),
  });
  sounds.reset(model);
  const startUp = new StartUp();
  const cues: Cues = restingCues();
  /** Everything heard while time goes on. */
  const wait = (seconds: number, fly = false) => {
    const heard: KnockName[] = [];
    const notes: number[] = [];
    for (let t = 0; t < seconds; t += 1 / 60) {
      wish.brake = systems.panel.parkingBrake ? 1 : 0;
      if (fly) {
        for (let k = 0; k < 4; k++) {
          assist.update(model, wish, 1 / 240);
          model.step(assist.controls, 1 / 240);
        }
      }
      hands.update(1 / 60);
      const strokes = systems.wants - 0.8 - systems.primed;
      const { oilPsi } = systems.engine;
      startUp.step(hands, { running: systems.running, strokes, oilPsi, dark: false }, 1 / 60);
      systems.step(model, 1 / 60);
      avionics.step(model, systems, 1 / 60);
      sounds.update(model, cues, 1 / 60);
      heard.push(...sounds.knocks.splice(0).map((k) => k.name));
      if (sounds.notes) notes.push(sounds.notes.length);
      sounds.notes = null;
    }
    return { heard, notes };
  };
  return { model, systems, avionics, hands, wish, cues, sounds, startUp, wait };
}

describe('what is heard in the cockpit', () => {
  it('is nothing while nobody touches anything', () => {
    for (const dark of [false, true]) {
      const { heard, notes } = cockpit(dark).wait(5);
      expect([heard, notes]).toEqual([[], []]);
    }
  });

  it('every control that a hand moves makes a sound, once', () => {
    for (const part of CONTROL_PARTS) {
      // These turn without a click.
      if (part === 'panelLights' || part === 'radioLights') continue;
      const c = cockpit();
      c.avionics.autopilot.on = part.startsWith('pilot') && part !== 'pilotOn';
      c.sounds.reset(c.model);
      // The key stands at its last place already.
      const back = part === 'ignition';
      c.hands.click(part, back);
      if (!c.hands.touched.length) c.hands.roll(part, 3);
      const { heard } = c.wait(0.1);
      const own = heard.filter((n) => n !== 'relay');
      expect(own.length, part).toBe(1);
    }
  });

  it('a rod that is pulled slowly rubs, and stops at its end', () => {
    const c = cockpit();
    const heard: KnockName[] = [];
    for (let k = 0; k < 40; k++) {
      c.hands.roll('carbHeat', 1);
      heard.push(...c.wait(0.05).heard);
    }
    expect(heard.filter((n) => n === 'rub').length).toBeGreaterThan(6);
    expect(heard.filter((n) => n === 'stop')).toHaveLength(1);
    c.hands.click('carbHeat');
    expect(c.wait(0.1).heard).toEqual(['pull']);
  });

  it('a breaker is heard when it jumps out by itself, on the right', () => {
    const c = cockpit();
    c.systems.failures.set('radio1Short', true);
    const { heard } = c.wait(2);
    expect(heard).toEqual(['pop']);
    c.hands.click('breakerBeacon');
    c.sounds.update(c.model, c.cues, 1 / 60);
    expect(c.sounds.knocks).toMatchObject([{ name: 'pop', side: 1 }]);
  });

  it('the whole start: switches, primer, key, and the starter while it turns', () => {
    const c = cockpit(true);
    c.startUp.begin();
    let turned = 0;
    const all: KnockName[] = [];
    for (let t = 0; t < 30; t += 0.1) {
      all.push(...c.wait(0.1, true).heard);
      if (c.cues.starter > 0.3) turned += 0.1;
    }
    expect(c.systems.running).toBe(true);
    for (const name of ['master', 'relay', 'primer', 'key', 'pinion', 'rocker'] as const) {
      expect(all, name).toContain(name);
    }
    expect(all.filter((n) => n === 'pinion')).toHaveLength(1);
    expect(turned).toBeGreaterThan(0.8);
    expect(turned).toBeLessThan(9);
    expect(c.cues.starter).toBe(0);
    expect(c.cues.turnGyro).toBeGreaterThan(0.95);
  });

  it('flap motor and fuel pump are heard while they run, and not without current', () => {
    const c = cockpit();
    c.wish.flaps = 1;
    c.wait(0.5, true);
    expect(c.cues.flapMotor).toBeGreaterThan(0.8);
    c.wait(20, true);
    expect(c.cues.flapMotor).toBe(0);
    c.systems.panel.fuelPump = true;
    c.wait(0.2);
    expect(c.cues.pump).toBeGreaterThan(0.8);
    c.systems.electrical.breakers.fuelPump = false;
    c.wait(0.2);
    expect(c.cues.pump).toBe(0);
  });

  it('a station that is tuned says its name twice, one out of reach says nothing', () => {
    const c = cockpit();
    c.avionics.nav[0].tune(115_800);
    c.avionics.nav[0].tune(113_900);
    c.wait(3);
    c.avionics.nav[0].tune(115_800);
    // The one before is silenced first.
    const calls = c.wait(20).notes.filter((n) => n > 0);
    expect(calls).toEqual([2 * morse('SFO').length]);
    c.avionics.nav[0].tune(108_000);
    expect(c.wait(5).notes.filter((n) => n > 0)).toEqual([]);
    c.systems.electrical.breakers.audio = false;
    c.avionics.nav[0].tune(115_800);
    expect(c.wait(5).notes.filter((n) => n > 0)).toEqual([]);
  });
});

describe('the sounds themselves', () => {
  const RATE = 48000;
  function play(cues: Partial<Cues>, seconds: number, begin: (s: Synth) => void = () => undefined) {
    const synth = new Synth(RATE, CARDINAL_VOICE);
    const [left, right] = [new Float32Array(128), new Float32Array(128)];
    synth.cue({ ...restingCues(), awake: 1, inside: 1, ...cues });
    for (let k = 0; k < 400; k++) synth.fill(left, right);
    begin(synth);
    const n = Math.round((seconds * RATE) / 128);
    const [l, r] = [new Float32Array(n * 128), new Float32Array(n * 128)];
    for (let k = 0; k < n; k++) {
      synth.fill(left, right);
      l.set(left, k * 128);
      r.set(right, k * 128);
    }
    return { l, r };
  }
  const level = (x: Float32Array) =>
    10 * Math.log10(x.reduce((a, v) => a + v * v, 0) / x.length + 1e-12);
  const peak = (x: Float32Array) => 20 * Math.log10(Math.max(...x.map(Math.abs)) + 1e-9);
  const tone = (x: Float32Array, hz: number) => {
    let [a, b] = [0, 0];
    x.forEach((v, k) => {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / x.length);
      a += v * w * Math.cos((2 * Math.PI * hz * k) / RATE);
      b += v * w * Math.sin((2 * Math.PI * hz * k) / RATE);
    });
    return 20 * Math.log10(Math.hypot(a, b) / x.length + 1e-9);
  };

  it('every knock is heard, is never harsh, and is over within a second', () => {
    for (const name of Object.keys(KNOCKS) as KnockName[]) {
      const { l } = play({}, 1.5, (s) => s.knock([{ name, loud: 1, side: 0 }]));
      expect(peak(l), name).toBeLessThan(-7);
      expect(peak(l), name).toBeGreaterThan(name === 'rub' ? -40 : -31);
      expect(peak(l.slice(RATE)), name).toBeLessThan(-50);
    }
  });

  it('comes from where the control is, and only inside', () => {
    const hit = (side: number, inside = 1) =>
      play({ inside }, 0.3, (s) => s.knock([{ name: 'pop', loud: 1, side }]));
    const { l, r } = hit(1);
    expect(level(r) - level(l)).toBeGreaterThan(3);
    expect(peak(hit(0, 0).l)).toBeLessThan(peak(hit(0).l) - 30);
  });

  it('many knocks at once stay clean', () => {
    const { l } = play({}, 1, (s) => {
      const names = Object.keys(KNOCKS) as KnockName[];
      for (let k = 0; k < 60; k++) {
        s.knock([{ name: names[k % names.length]!, loud: 1, side: 0 }]);
      }
    });
    expect(l.every(Number.isFinite)).toBe(true);
    expect(peak(l)).toBeLessThanOrEqual(0);
  });

  it('Morse code is what the station sends, and is heard over the engine', () => {
    // Three dots, two dots and a dash and a dot, three dashes.
    expect(morse('SFO').map(([, length]) => (length > 0.2 ? '-' : '.'))).toEqual([...'.....-.---']);
    expect(lengthOf(morse('SFO'))).toBeCloseTo(31 * 0.14, 5);
    const cruise = { rpm: 2400, intake: 0.77, burning: 1, speed: 62, thrust: 0.4, tipMach: 0.74 };
    const { l } = play(cruise, 1, (s) => s.play([[0, 1, 1020, 0.8]]));
    expect(tone(l, 1020) - Math.max(tone(l, 980), tone(l, 1060))).toBeGreaterThan(12);
    // The horn stays the louder one.
    const horn = play({ ...cruise, warning: 1 }, 1).l;
    expect(tone(horn, 890)).toBeGreaterThan(tone(l, 1020));
  });

  it('the starter labors against each cylinder, twice in every turn', () => {
    const { l } = play({ rpm: 150, starter: 0.9 }, 4);
    // Its loudness swings five times a second at 150 turns a minute.
    const swing = new Float32Array(l.length);
    let soft = 0;
    l.forEach((v, k) => (swing[k] = soft += (Math.abs(v) - soft) * 0.004));
    expect(tone(swing, 5)).toBeGreaterThan(Math.max(tone(swing, 3.4), tone(swing, 6.8)) + 10);
  });

  it('gyros are a whisper that sinks when they run down', () => {
    const [full, half] = [play({ gyros: 1 }, 1).l, play({ gyros: 0.5 }, 1).l];
    expect(level(full)).toBeLessThan(-40);
    expect(level(full) - level(half)).toBeGreaterThan(6);
    expect(tone(full, 185) - tone(full, 92.5)).toBeGreaterThan(10);
    expect(tone(half, 92.5) - tone(half, 185 * 1.3)).toBeGreaterThan(6);
  });
});
