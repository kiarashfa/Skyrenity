import { describe, expect, it } from 'vitest';
import { Ears } from '../../src/app/ears.ts';
import { type Cues, readTone, restingCues } from '../../src/audio/cues.ts';
import { SCENES, soundingCues } from '../../src/audio/scenes.ts';
import { readSettings } from '../../src/audio/settings.ts';
import { Synth } from '../../src/audio/synth.ts';
import { cessna177b } from '../../src/data/aircraft/cessna-177b.ts';
import { CARDINAL_VOICE } from '../../src/data/aircraft/cessna-177b-sound.ts';
import { field, REAR, stallSpeed } from './flight/measure.ts';
import { airborne, KT, run, STEP } from './flight/pilot.ts';

const RATE = 48000;
const BLOCK = 128;

/** Plays for some seconds and gives the left side, after some time for settling. */
function play(
  cues: (t: number) => Cues,
  seconds = 1,
  synth = new Synth(RATE, CARDINAL_VOICE),
  settle = 1,
) {
  const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  const out = new Float32Array(Math.round((seconds * RATE) / BLOCK) * BLOCK);
  synth.cue(cues(0));
  for (let k = 0; k < (settle * RATE) / BLOCK; k++) synth.fill(left, right);
  for (let k = 0; k < out.length; k += BLOCK) {
    synth.cue(cues(k / RATE));
    synth.fill(left, right);
    out.set(left, k);
  }
  return out;
}

const loudness = (x: Float32Array) =>
  10 * Math.log10(x.reduce((a, v) => a + v * v, 0) / x.length + 1e-12);

/** Strength of one tone in dB. */
function tone(x: Float32Array, hz: number): number {
  let [a, b] = [0, 0];
  x.forEach((v, k) => {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / x.length);
    a += v * w * Math.cos((2 * Math.PI * hz * k) / RATE);
    b += v * w * Math.sin((2 * Math.PI * hz * k) / RATE);
  });
  return 20 * Math.log10(Math.hypot(a, b) / x.length + 1e-9);
}

const scene = (id: string, inside = true) => {
  const { at } = SCENES.find((s) => s.id === id)!;
  return soundingCues(at, cessna177b.propeller!.diameter, inside);
};

describe('the sound itself', () => {
  it('stays clean in every scene, inside and outside', () => {
    for (const s of SCENES) {
      for (const inside of [true, false]) {
        const at = (t: number) => {
          const c = scene(s.id, inside);
          s.change?.(t * 8, c);
          return c;
        };
        const x = play(at, s.seconds ? s.seconds / 8 : 0.2, undefined, 0.4);
        expect(x.every(Number.isFinite), s.id).toBe(true);
        expect(Math.max(...x.map(Math.abs)), s.id).toBeLessThan(0.97);
        // Nothing of a dark cockpit is heard outside.
        if (s.id !== 'dark') expect(loudness(x), s.id).toBeGreaterThan(-52);
      }
    }
  });

  it('beats twice in every turn of the engine', () => {
    const x = play(() => scene('climb'));
    // 2,700 turns a minute with four cylinders and two blades.
    for (const hz of [90, 180, 270]) expect(tone(x, hz) - tone(x, hz + 10)).toBeGreaterThan(20);
  });

  it('is louder with more power and more speed', () => {
    const idle = loudness(play(() => scene('idle')));
    const cruise = loudness(play(() => scene('cruise')));
    const climb = loudness(play(() => scene('climb')));
    expect(cruise - idle).toBeGreaterThan(6);
    expect(climb).toBeGreaterThan(cruise);
    const quiet = { ...scene('glide'), rpm: 0, burning: 0, tipMach: 0, thrust: 0, wash: 0 };
    const slow = loudness(play(() => ({ ...quiet, speed: 35 })));
    const fast = loudness(play(() => ({ ...quiet, speed: 70 })));
    expect(fast - slow).toBeGreaterThan(6);
  });

  it('warns with a clean tone that rises a little', () => {
    const [from, to] = CARDINAL_VOICE.warningHz;
    const at = (warning: number) =>
      play(() => ({ ...scene('glide'), rpm: 0, burning: 0, tipMach: 0, speed: 25, warning }));
    const [first, full] = [at(0.01), at(1)];
    expect(loudness(full) - loudness(first)).toBeLessThan(5);
    for (const [x, hz] of [
      [first, from + 0.01 * (to - from)],
      [full, to],
    ] as const) {
      expect(tone(x, hz) - tone(x, hz * 1.1)).toBeGreaterThan(20);
      // No overtones: neither an octave nor a twelfth above.
      for (const k of [2, 3]) expect(tone(x, hz) - tone(x, k * hz)).toBeGreaterThan(25);
    }
    expect(loudness(at(0))).toBeLessThan(loudness(first) - 10);
  });

  it('can be heard as a warning at idle and at full power', () => {
    const { warningHz } = CARDINAL_VOICE;
    for (const id of ['glide', 'climb']) {
      const x = play(() => ({ ...scene(id), warning: 1 }));
      const beside = Math.max(...[800, 840, 860, 920, 960].map((hz) => tone(x, hz)));
      expect(tone(x, warningHz[1]) - beside, id).toBeGreaterThan(6);
    }
  });

  it('stops warning when the danger is over', () => {
    const calm = { ...scene('glide'), rpm: 0, burning: 0, tipMach: 0, thrust: 0, wash: 0 };
    const never = loudness(play(() => calm));
    // A chirp at lift-off, then normal flight.
    const synth = new Synth(RATE, CARDINAL_VOICE);
    play(() => ({ ...calm, warning: 0.1 }), 0.5, synth);
    play(() => calm, 1, synth);
    const after = loudness(play(() => calm, 1, synth, 2));
    expect(Math.abs(after - never)).toBeLessThan(1);
  });

  it('lets a steady cabin noise fade, but not an alarm', () => {
    const synth = new Synth(RATE, CARDINAL_VOICE);
    const fresh = loudness(play(() => scene('cruise'), 1, synth));
    const later = loudness(play(() => scene('cruise'), 1, synth, 50));
    expect(fresh - later).toBeGreaterThan(2);
    expect(fresh - later).toBeLessThan(6);
  });

  it('is silent while the flight stands still', () => {
    const synth = new Synth(RATE, CARDINAL_VOICE);
    play(() => scene('cruise'), 0.2, synth);
    const x = play(() => ({ ...scene('cruise'), awake: 0 }), 1, synth);
    expect(Math.max(...x.slice(RATE / 2).map(Math.abs))).toBe(0);
  });

  it('is higher when the aircraft comes than when it leaves', () => {
    const steady = { ...scene('climb', false), beside: 0.6 };
    const at = (speed: number) => (t: number) => {
      const distance = 350 + speed * t;
      return { ...steady, distance, echo: distance + 200 };
    };
    // 60 m/s against 340 m/s: 180 Hz becomes 218 or 153.
    // What is heard at first left the aircraft before it began to move.
    const late = (speed: number) => play(at(speed), 3).slice(2 * RATE);
    const [comes, leaves] = [late(-60), late(60)];
    expect(tone(comes, 218.6) - tone(comes, 180)).toBeGreaterThan(8);
    expect(tone(leaves, 153) - tone(leaves, 180)).toBeGreaterThan(8);
  });

  it('jumps to another place without a crack', () => {
    const calm = { ...scene('idle', false), rpm: 0, burning: 0, tipMach: 0, speed: 20, wash: 0 };
    const x = play((t) => ({ ...calm, distance: t < 0.5 ? 12 : 400, echo: 500 }));
    let steepest = 0;
    for (let k = 1; k < x.length; k++) steepest = Math.max(steepest, Math.abs(x[k]! - x[k - 1]!));
    expect(steepest).toBeLessThan(0.05);
  });
});

describe('what the flight tells the sound', () => {
  it('warns 5 to 10 knots before the stall, and not in normal flight', () => {
    const ears = new Ears();
    const from = 72;
    const p = airborne({
      data: cessna177b,
      load: REAR,
      heightFt: 4000,
      speedKt: from,
      rpm: 1300,
      set: {},
    });
    const aim = { speed: from * KT };
    run(p, 12, aim);
    expect(ears.update(p.model, STEP, null, true).warning).toBe(0);
    let heard = 0;
    run(p, 45, aim, () => {
      aim.speed -= KT * STEP;
      if (ears.update(p.model, STEP, null, true).warning > 0) {
        heard = p.model.calibrated / KT / Math.sqrt(p.model.loadFactor);
      }
      return !heard;
    });
    const early = heard - stallSpeed(cessna177b, REAR, 0, from).speed;
    expect(early).toBeGreaterThan(5);
    expect(early).toBeLessThan(10);
  });

  it('reports a touchdown once for each wheel, with the chirp of standing tires', () => {
    const ears = new Ears();
    const world = field(0, 0);
    const p = airborne({
      data: cessna177b,
      load: REAR,
      world,
      heightFt: 5.2,
      speedKt: 58,
      rpm: 900,
      set: { flaps: 1 },
    });
    const blows: number[] = [];
    let slide = 0;
    let after = 0;
    run(p, 6, { pitch: 0.06, heading: 0 }, (t) => {
      const c = ears.update(p.model, STEP, null, true);
      if (c.impact) blows.push(c.impact);
      if (blows.length) slide = Math.max(slide, c.slide);
      if (t > 5) after = Math.max(after, c.slide);
      return true;
    });
    expect(blows.length).toBeGreaterThan(0);
    expect(blows.length).toBeLessThan(8);
    expect(Math.max(...blows)).toBeGreaterThan(0.2);
    expect(slide).toBeGreaterThan(20);
    expect(after).toBeLessThan(2);
    expect(ears.cues.roll).toBeGreaterThan(5);
    expect(ears.cues.rough).toBeLessThan(0.01);
  });
});

it('reads stored settings and ignores nonsense', () => {
  expect(readSettings(null)).toEqual({ on: true, volume: 0.7, radio: true, talk: false });
  expect(readSettings({ on: false, volume: 0.2 })).toEqual({
    on: false,
    volume: 0.2,
    radio: true,
    talk: false,
  });
  expect(readSettings({ volume: 'loud' }).volume).toBe(0.7);
  const read = readTone({ wind: 0.5, exhaust: -3, propeller: 'x', other: 7 });
  expect(read.wind).toBe(0.5);
  expect(read.exhaust).toBe(1);
  expect(read.propeller).toBe(1);
  expect('other' in read).toBe(false);
  expect(restingCues().awake).toBe(0);
});

describe('rain and thunder', () => {
  it('rain is heard over the engine, but does not drown it', () => {
    const dry = loudness(play(() => scene('cruise')));
    const wet = loudness(play(() => scene('rain')));
    expect(wet - dry).toBeGreaterThan(0.5);
    expect(wet - dry).toBeLessThan(5);
  });

  it('rain in the cabin knocks and never scratches', () => {
    const rain = () => ({ ...restingCues(), awake: 1, inside: 1, rain: 0.7 });
    const x = play(rain, 3);
    // Differences between neighbors are large for sharp sounds. Two softened copies would be alike.
    const steps = x.map((v, k) => (k ? v - x[k - 1]! : 0));
    expect(loudness(steps) - loudness(x)).toBeLessThan(-20);
    // Single knocks stand out from the wash, but never as clicks.
    const crest = x.reduce((a, v) => Math.max(a, Math.abs(v)), 0) / 10 ** (loudness(x) / 20);
    expect(crest).toBeGreaterThan(3.5);
    expect(crest).toBeLessThan(12);
    expect(loudness(play(() => ({ ...rain(), rain: 0 }), 1))).toBeLessThan(loudness(x) - 35);
  });

  it('thunder cracks close by, rolls far away, has sides, and ends', () => {
    const roll = (flash: number, side = 0) => {
      const synth = new Synth(RATE, CARDINAL_VOICE);
      const [left, right] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
      const n = Math.round((24 * RATE) / BLOCK) * BLOCK;
      const [l, r] = [new Float32Array(n), new Float32Array(n)];
      for (let k = 0; k < n; k += BLOCK) {
        synth.cue({ ...restingCues(), awake: 1, inside: 1, thunder: k ? 0 : 1, flash, side });
        synth.fill(left, right);
        l.set(left, k);
        r.set(right, k);
      }
      return { l, r };
    };
    const part = (x: Float32Array, from: number, to: number) =>
      loudness(x.subarray(from * RATE, to * RATE));
    const sharp = (x: Float32Array) =>
      loudness(x.map((v, k) => (k ? v - x[k - 1]! : 0))) - loudness(x);
    const [close, far] = [roll(500), roll(9000)];
    expect(part(close.l, 0, 1)).toBeGreaterThan(part(far.l, 0, 4) + 8);
    expect(sharp(close.l.subarray(0, RATE / 4))).toBeGreaterThan(
      sharp(far.l.subarray(0, RATE)) + 4,
    );
    // It goes on for seconds, because the far pieces of the channel are heard later.
    expect(part(close.l, 4, 6)).toBeGreaterThan(-60);
    expect(part(close.l, 22, 24)).toBeLessThan(part(close.l, 0, 1) - 40);
    const right = roll(1500, 0.8);
    expect(part(right.r, 0, 1)).toBeGreaterThan(part(right.l, 0, 1) + 3);
    for (const x of [close.l, far.r]) expect(x.every((v) => Math.abs(v) <= 1)).toBe(true);
  });
});
