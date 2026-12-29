import type { Cues } from './cues.ts';
import { type Noise, Resonance, Soft } from './parts.ts';

/** Teeth of the ring around the flywheel that the starter turns. */
const TEETH = 122;
/** Turns a second of the vacuum gyros and of the small electric one at full speed. */
const GYRO = 185;
const SMALL_GYRO = 410;

/** Everything that turns apart from the engine: starter, flap motor, fuel pump, gyros. */
export class MotorVoice {
  /** The starter as heard through the wall and outside; flap motor and pump; the gyros. */
  starter = 0;
  motors = 0;
  gyros = 0;

  private readonly brush: Resonance;
  private readonly case: Resonance;
  private readonly air: Resonance;
  private readonly buzz: Soft;
  private readonly hum: Soft;
  private readonly phase = { ring: 0, flap: 0, pump: 0, gyro: 0, small: 0 };
  private now = { starter: 0, rpm: 0, flap: 0, pump: 0, gyro: 0, small: 0 };

  constructor(
    private readonly rate: number,
    private readonly noise: Noise,
  ) {
    this.brush = new Resonance(rate).set(1900, 1.2);
    this.case = new Resonance(rate).set(620, 1.5);
    this.air = new Resonance(rate).set(2300, 1.8);
    this.buzz = new Soft(rate).set(1400);
    this.hum = new Soft(rate).set(900);
  }

  set(c: Cues): void {
    this.now = {
      starter: c.starter,
      rpm: c.rpm,
      flap: c.flapMotor,
      pump: c.pump,
      gyro: c.gyros,
      small: c.turnGyro,
    };
  }

  private turn(name: keyof MotorVoice['phase'], hz: number): number {
    return 2 * Math.PI * (this.phase[name] = (this.phase[name] + hz / this.rate) % 1);
  }

  /** `crank` counts turns of the engine: each of its four cylinders holds against the starter. */
  run(crank: number): void {
    const { now, noise } = this;
    if (now.starter > 0.002) {
      const push = 0.5 + 0.5 * Math.cos(4 * Math.PI * crank);
      // The motor slows down where a cylinder is pressed together, and draws more current.
      const a = this.turn(
        'ring',
        (TEETH * Math.max(25, Math.min(230, now.rpm)) * (1.09 - 0.2 * push)) / 60,
      );
      const teeth = Math.sin(a) + 0.55 * Math.sin(2 * a + 0.6) + 0.35 * Math.sin(3 * a);
      const hash = this.brush.run(noise.next()) * (0.7 + 0.5 * Math.sin(a));
      const strain = 0.55 + 0.75 * push;
      this.starter = this.case.run(teeth * 0.5 + hash * 0.6) + 0.25 * teeth + 0.12 * hash;
      this.starter *= strain * now.starter;
    } else this.starter = 0;

    this.motors = 0;
    if (now.flap > 0.002) {
      const a = this.turn('flap', 265 * Math.sqrt(now.flap));
      const gear = Math.sin(a) + 0.5 * Math.sin(2 * a) + 0.3 * Math.sin(5 * a + 0.4);
      this.motors += this.buzz.run(gear + 0.8 * noise.next()) * 0.5 * now.flap;
    }
    if (now.pump > 0.002) {
      // A small pump that knocks about fifty times a second.
      const a = this.turn('pump', 52 * (0.7 + 0.3 * now.pump));
      const knock = Math.max(0, Math.sin(a)) ** 6;
      this.motors += this.hum.run(knock - 0.3 + 0.25 * noise.next() * knock) * 0.5 * now.pump;
    }
    this.gyros = 0;
    if (now.gyro > 0.01) {
      const a = this.turn('gyro', GYRO * now.gyro);
      const wheel = Math.sin(a) + 0.4 * Math.sin(2 * a) + 0.25 * Math.sin(4 * a);
      const drawn = this.air.run(noise.next()) * 0.5;
      this.gyros += (0.5 * wheel + drawn) * now.gyro ** 2;
    }
    if (now.small > 0.01) {
      const a = this.turn('small', SMALL_GYRO * now.small);
      this.gyros += (Math.sin(a) + 0.3 * Math.sin(3 * a)) * 0.45 * now.small ** 2;
    }
  }
}
