import type { Cues, Tone, VoiceData } from './cues.ts';
import { type Noise, Pipe, Resonance, Soft } from './parts.ts';

const TABLE = 2048;
/** Speed of sound in the exhaust gas near the engine and behind the muffler, m/s. */
const HOT = 560;
const WARM = 460;

/**
 * Gas leaving one cylinder over the two turns of a cycle: a burst when the valve opens, then a
 * slower push while the piston comes up.
 */
const FLOW = Float32Array.from({ length: TABLE + 1 }, (_, k) => {
  const degrees = (k / TABLE) * 720;
  const burst = (degrees / 14) * Math.exp(1 - degrees / 14);
  const push = degrees < 230 ? Math.sin((degrees / 230) * Math.PI) ** 2 : 0;
  return burst + 0.22 * push;
});

/** A piston engine: pulses of its cylinders in their pipes, the muffler, and the valve gear. */
export class EngineVoice {
  /** Exhaust as heard outside, the shaking of the engine, and the clatter of the valves. */
  exhaust = 0;
  shake = 0;
  clatter = 0;
  /** Turns of the crank, 0 to 2, for whatever is bolted to it. */
  crank = 0;

  private readonly count: number;
  private readonly now: Float32Array;
  private readonly risers: Pipe[];
  private readonly tail: Pipe;
  private readonly muffler: Resonance;
  private readonly leak: Soft;
  private readonly floor: Soft;
  private readonly tap: Resonance;
  private tapping = 0;
  private lastEvent = 0;
  private strength = 0;
  private spread = 0;
  private uneven = 1;
  private pipes = 1;
  private fade: number;

  constructor(
    private readonly rate: number,
    private readonly data: VoiceData,
    private readonly noise: Noise,
  ) {
    this.count = data.cylinders.length;
    this.now = new Float32Array(this.count).fill(1);
    this.risers = data.risers.map((length) => new Pipe(rate).set(length, HOT));
    this.tail = new Pipe(rate).set(data.tailpipe, WARM);
    this.muffler = new Resonance(rate);
    this.leak = new Soft(rate).set(2600);
    this.floor = new Soft(rate).set(110);
    this.tap = new Resonance(rate).set(2700, 1.6);
    this.fade = Math.exp(-1 / (0.0016 * rate));
  }

  set(c: Cues, tone: Tone): void {
    // A cylinder that does not burn still pumps air.
    const load = Math.max(0, c.intake) ** 1.1;
    this.strength = load * (0.12 + 0.88 * c.burning);
    // Little fresh gas among the old burns differently every time.
    const lean = Math.max(0, 0.62 - c.intake) / 0.3;
    this.spread = ((0.05 + 0.3 * Math.min(1, lean)) * tone.uneven + 0.6 * c.misfire) * c.burning;
    this.uneven = tone.uneven;
    this.pipes = tone.pipes;
    this.muffler.set(this.data.mufflerHz * tone.muffler, 0.8);
  }

  run(rpm: number): void {
    const { count, data, now, noise } = this;
    this.crank += rpm / 60 / this.rate;
    if (this.crank >= 2) this.crank -= 2;
    const cycle = this.crank / 2;
    let gas = 0;
    let pulse = 0;
    for (let i = 0; i < count; i++) {
      let phase = cycle - i / count;
      if (phase < 0) phase += 1;
      if (phase * this.rate * 120 < rpm) {
        const own = 1 + (data.cylinders[i]! - 1) * this.uneven;
        now[i] = Math.max(0.1, own * (1 + this.spread * (noise.next() + noise.next())));
      }
      const at = phase * TABLE;
      const k = at | 0;
      const flow = (FLOW[k]! + (FLOW[k + 1]! - FLOW[k]!) * (at - k)) * now[i]!;
      pulse += flow;
      // Fast gas hisses.
      gas += this.risers[i]!.run(flow * (1 + 0.35 * noise.next()), 0.62 * this.pipes);
    }
    pulse *= this.strength;
    gas *= this.strength;
    this.muffler.run(gas);
    const through = this.muffler.low + 0.05 * (gas - this.leak.run(gas));
    const out = this.tail.run(through, 0.55 * this.pipes);
    // Only changes of the flow are heard.
    this.exhaust = out - this.floor.run(out);
    this.shake = pulse;

    // Two valves for each cylinder in every cycle.
    const event = (cycle * count * 2) | 0;
    if (event !== this.lastEvent) {
      this.lastEvent = event;
      this.tapping = 0.6 + 0.4 * noise.next() + (event & 1 ? 0.25 : 0);
    }
    this.tapping *= this.fade;
    this.clatter = this.tap.run(this.tapping * noise.next()) * Math.min(1.2, rpm / 1600);
  }
}
