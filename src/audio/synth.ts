import { AirVoice } from './air.ts';
import { type Cues, plainTone, restingCues, type Tone, type VoiceData } from './cues.ts';
import { EngineVoice } from './engine.ts';
import { GroundVoice } from './ground.ts';
import { type Knock, KnockVoice } from './knock.ts';
import { MotorVoice } from './motors.ts';
import { Noise, Resonance, Soft, Way } from './parts.ts';
import { PropellerVoice } from './propeller.ts';
import { type Note, SpeakerVoice } from './speaker.ts';
import { WeatherVoice } from './weather.ts';

const SOUND_SPEED = 340;
/** Sound from farther away than this is not kept, m. */
const FARTHEST = 900;
/** Distance at which the outside levels are meant, m. */
const NEAR = 12;
/** Loudness of the cabin against the view from outside. */
const CABIN = 0.72;
/** Seconds until the ear is mostly used to a steady noise. */
const USED = 22;
/** Seconds until a value has mostly followed, for those that must not follow at once. */
const FOLLOW: Partial<Record<keyof Cues, number>> = {
  distance: 0.05,
  echo: 0.05,
  pan: 0.05,
  inside: 0.025,
  awake: 0.12,
  weight: 0.03,
  thrust: 0.08,
};
const USUAL = 0.03;

/**
 * Makes the whole sound of one aircraft from a list of numbers. It knows nothing about the browser,
 * so it can run in an audio thread, in tests and in tools alike.
 */
export class Synth {
  /** Loudness of everything, 0 to 1. */
  volume = 1;
  tone: Tone = plainTone();
  private readonly now = restingCues();
  private goal = restingCues();
  private readonly engine: EngineVoice;
  private readonly propeller: PropellerVoice;
  private readonly air: AirVoice;
  private readonly ground: GroundVoice;
  private readonly weather: WeatherVoice;
  private readonly knocks: KnockVoice;
  private readonly motors: MotorVoice;
  private readonly speaker: SpeakerVoice;
  private readonly room: Resonance[];
  private readonly wall: Soft[];
  private readonly boom: Resonance;
  /** The last seconds of sound outside: whoever stands far away hears the past. */
  private readonly line: Float32Array;
  private at = 0;
  private ways: { block: number; straight: Way; byGround: Way } | null = null;
  private readonly far: Soft;
  private readonly lawn: Soft;
  private readonly drift: Soft[];
  private gate = 1;
  private jump = false;
  private loud = 0;
  private lift = 1;
  /** How loud the cabin has been lately, 0 to 1. */
  private used = 0;

  constructor(
    private readonly rate: number,
    private readonly data: VoiceData,
  ) {
    const noise = new Noise();
    this.engine = new EngineVoice(rate, data, noise);
    this.propeller = new PropellerVoice(rate, data.blades, noise);
    this.air = new AirVoice(rate, data, noise);
    this.ground = new GroundVoice(rate, noise);
    this.weather = new WeatherVoice(rate, noise);
    this.knocks = new KnockVoice(rate, noise);
    this.motors = new MotorVoice(rate, noise);
    this.speaker = new SpeakerVoice(rate);
    this.room = data.cabin.map(([hz, sharp]) => new Resonance(rate).set(hz, sharp));
    this.wall = [new Soft(rate), new Soft(rate)];
    this.boom = new Resonance(rate).set(85, 0.75);
    this.line = new Float32Array(Math.ceil((FARTHEST / SOUND_SPEED) * rate) + 4);
    this.far = new Soft(rate);
    this.lawn = new Soft(rate);
    this.drift = [new Soft(rate).set(12), new Soft(rate).set(12)];
  }

  cue(next: Cues): void {
    // A jump to another place is not a fast flight: it would whistle.
    if (Math.abs(next.distance - this.goal.distance) > 15) this.jump = true;
    if (next.impact > 0) this.ground.strike(next.impact);
    if (next.thunder > 0) this.weather.thunder.strike(next.thunder, next.flash, next.side);
    this.goal = next;
  }

  knock(knocks: Knock[]): void {
    for (const k of knocks) this.knocks.strike(k, this.tone.clickPitch);
  }

  play(notes: Note[]): void {
    this.speaker.play(notes);
  }

  private heard(back: number): number {
    const { line } = this;
    const whole = Math.floor(back);
    const part = back - whole;
    let i = this.at - whole;
    if (i < 0) i += line.length;
    const j = i === 0 ? line.length - 1 : i - 1;
    return line[i]! * (1 - part) + line[j]! * part;
  }

  /** Fills one short block, usually 128 samples. */
  fill(left: Float32Array, right: Float32Array): void {
    const { now, goal, tone, engine, propeller, air, ground, room, data, drift } = this;
    const n = left.length;
    const time = n / this.rate;
    const before = { rpm: now.rpm, inside: now.inside, pan: now.pan };
    for (const key of Object.keys(now) as (keyof Cues)[]) {
      const share = 1 - Math.exp(-time / (FOLLOW[key] ?? USUAL));
      now[key] += (goal[key] - now[key]) * share;
      // It would come closer forever and never arrive; an alarm must end.
      if (Math.abs(goal[key] - now[key]) < 1e-3) now[key] = goal[key];
    }
    if (this.jump && this.gate < 0.01) {
      this.jump = false;
      now.distance = goal.distance;
      now.echo = goal.echo;
      this.ways = null;
    }
    // The ear gets used to a quiet cabin; without that, idling could hardly be heard.
    const busy = Math.min(1, Math.max(now.rpm / 2400, now.speed / 62));
    this.lift += (1 + 3.4 * tone.lift * (1 - busy) ** 2 - this.lift) * (1 - Math.exp(-time / 0.7));
    this.used += (busy * now.inside - this.used) * (1 - Math.exp(-time / USED));
    const steady = 1 / (1 + 0.8 * tone.calm * this.used);
    // Never brought up with the quiet moments: soft at idle, and still heard at full power.
    const hornLoud = (0.13 * tone.warning) / this.lift;
    // Clicks and tones are as loud with the engine running; in a quiet cabin they grow only a little.
    const near = 1 / this.lift ** 0.75;
    const clickLoud = 0.65 * tone.clicks * near;
    const motorLoud = 0.12 * tone.motors * near;
    const signalLoud = 0.075 * tone.signals * near;
    const loudAtEnd = this.volume * now.awake * this.lift;
    if (loudAtEnd < 1e-5 && this.loud < 1e-5) {
      this.loud = 0;
      left.fill(0);
      right.fill(0);
      return;
    }
    engine.set(now, tone);
    propeller.set(now);
    air.set(now, tone);
    ground.set(now, tone);
    const { weather, knocks, motors, speaker } = this;
    weather.set(now, tone);
    motors.set(now);
    for (const w of this.wall) w.set(1250 * tone.cabin);
    if (this.ways?.block !== n) {
      const way = () => new Way(this.rate, n, SOUND_SPEED, FARTHEST);
      this.ways = { block: n, straight: way(), byGround: way() };
      this.ways.straight.settle(now.distance);
      this.ways.byGround.settle(now.echo);
    }
    const { straight, byGround } = this.ways;
    let [back, backByGround] = [straight.delay, byGround.delay];
    const { distance } = straight.next(now.distance);
    const echo = byGround.next(now.echo).distance;
    this.far.set(17000 / (1 + distance / 220));
    this.lawn.set(5000 / (1 + distance / 220));

    // Going the whole way at once would click, so everything moves a little with every sample.
    const step = 1 / n;
    let { rpm, inside, pan } = before;
    const [dRpm, dInside, dPan] = [now.rpm - rpm, now.inside - inside, now.pan - pan];
    let { loud } = this;
    const dLoud = (loudAtEnd - loud) * step;
    const dBack = (straight.delay - back) * step;
    const dBackByGround = (byGround.delay - backByGround) * step;
    const direct = (NEAR / Math.max(5, distance)) ** 0.85;
    const mirrored = 0.55 * (NEAR / Math.max(5, echo)) ** 0.85;
    const dGate = 1 / (0.012 * this.rate);

    for (let k = 0; k < n; k++) {
      rpm += dRpm * step;
      inside += dInside * step;
      pan += dPan * step;
      loud += dLoud;
      back += dBack;
      backByGround += dBackByGround;
      this.gate = this.jump ? Math.max(0, this.gate - dGate) : Math.min(1, this.gate + dGate);

      engine.run(rpm);
      propeller.run(engine.crank);
      air.run();
      ground.run();
      weather.run();
      knocks.run();
      motors.run(engine.crank);
      speaker.run();
      const thump = ground.thump * tone.thump;
      const squeal = ground.squeal * tone.squeal;

      const outside =
        0.5 * engine.exhaust * tone.exhaust +
        (0.34 * propeller.beat + 0.5 * propeller.rush) * tone.propeller +
        0.05 * engine.clatter * tone.machinery +
        0.45 * air.outside * tone.wind +
        0.1 * air.shaking * tone.buffet +
        0.05 * air.horn * tone.warning +
        0.08 * motors.starter * tone.starter +
        0.03 * motors.motors * tone.motors +
        0.3 * ground.roll +
        0.3 * squeal +
        0.35 * thump;
      this.line[this.at] = outside;
      const far = this.far.run(this.heard(back)) * direct;
      const mirror = this.lawn.run(this.heard(backByGround)) * mirrored;
      this.at = this.at + 1 === this.line.length ? 0 : this.at + 1;
      const there = (far + mirror) * this.gate * (1 - inside);

      // The cabin shakes with the engine and hears propeller and exhaust through its walls.
      const drive =
        0.3 * engine.shake * tone.exhaust +
        0.35 * engine.exhaust * tone.exhaust +
        0.55 * propeller.near * tone.propeller;
      let sung = 0;
      let aside = 0;
      for (let i = 0; i < room.length; i++) {
        const note = room[i]!.run(drive) * data.cabin[i]![2];
        sung += note;
        // Each note of the cabin is a little stronger on one side.
        aside += i & 1 ? note : -note;
      }
      const dull =
        (sung + 0.09 * propeller.rush * tone.propeller) * steady +
        0.5 * ground.roll +
        0.075 * motors.starter * tone.starter +
        motorLoud * motors.motors +
        0.3 * air.shaking * tone.buffet;
      const wallLeft = this.wall[0]!.run(dull + 0.3 * steady * aside);
      const wallRight = this.wall[1]!.run(dull - 0.3 * steady * aside);
      const boom = 0.7 * this.boom.run(drive) * tone.boom * steady;
      const middle = boom + 0.02 * engine.clatter * tone.machinery + 0.6 * thump + 0.3 * squeal;
      const wind = 0.3 * tone.wind * steady;
      const horn = hornLoud * air.horn;
      const extra = 0.0042 * motors.gyros * tone.gyros * steady + signalLoud * speaker.out;

      const cabin = CABIN * inside;
      // Heard where the listener is, not where the aircraft is. The cabin keeps half of it out.
      const roll = tone.thunder * (0.75 - 0.35 * inside);
      const around = weather.outside * (1 - inside);
      const l =
        (wallLeft +
          middle +
          wind * air.left +
          weather.left +
          horn +
          extra +
          clickLoud * knocks.left) *
          cabin +
        there * (1 - 0.65 * Math.max(0, pan)) +
        weather.thunder.left * roll +
        around;
      const r =
        (wallRight +
          middle +
          wind * air.right +
          weather.right +
          0.45 * horn +
          extra +
          clickLoud * knocks.right) *
          cabin +
        there * (1 + 0.65 * Math.min(0, pan)) +
        weather.thunder.right * roll +
        around;
      left[k] = Math.tanh((l - drift[0]!.run(l)) * loud);
      right[k] = Math.tanh((r - drift[1]!.run(r)) * loud);
    }
    this.loud = loudAtEnd;
  }
}
