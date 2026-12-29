import { DEG } from '../math/geo.ts';

/** What the autopilot is told by the instruments. Angles in rad, right and up positive. */
export interface Sensed {
  bank: number;
  pitch: number;
  heading: number;
  altitudeFt: number;
  /** Rate of climb and speed through the air, m/s. */
  climb: number;
  speed: number;
  /** The first course indicator. */
  course: number;
  needle: number;
  good: boolean;
  glide: number;
  glideGood: boolean;
  /** It is a beam along a runway, much narrower than the way to a station. */
  beam: boolean;
}

/** What the wings are led by, and what the nose is led by. */
export type RollMode = 'turn' | 'heading' | 'nav' | 'approach' | 'back';
export type PitchMode = 'pitch' | 'altitude' | 'glide';
export type AutopilotButton = 'heading' | 'nav' | 'approach' | 'back' | 'altitude';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const limit = (v: number, most: number) => Math.max(-most, Math.min(most, v));

/** Steepest bank, rad, and how fast it is taken up, rad/s. */
const BANK = 22 * DEG;
const ROLLING = 6 * DEG;
/** How far it turns toward a course for a full needle, rad. */
const CUT = { nav: 42 * DEG, beam: 26 * DEG };
/** The nose moves no faster than this, rad/s, and stays between these, rad. */
const NODDING = 1.6 * DEG;
const NOSE = { low: -12 * DEG, high: 13 * DEG };
/** Way down that it expects of a landing system, rad. */
const DOWN = 3 * DEG;
/** Closer to the middle than this it takes a course over. */
const TAKES = 0.85;

/**
 * An autopilot of the seventies for two axes: it holds wings, heading, course and height, and follows a
 * landing system down. It knows nothing but the instruments, so it errs with them. Speed is not its
 * business.
 */
export class Autopilot {
  on = false;
  roll: RollMode = 'turn';
  nose: PitchMode = 'pitch';
  /** Waits for the needle to come in. */
  armed: 'nav' | 'approach' | 'back' | null = null;
  glideArmed = false;
  /** The mark on the direction gyro, rad. */
  mark = 0;
  /** The knob for turns, -1 to 1. */
  knob = 0;
  /** Height to hold, ft on the altimeter. */
  height = 0;
  /** What it has just done, to be shown. */
  readonly news: string[] = [];
  private bank = 0;
  private pitch = 0;
  /** Heading against the course that the wind asks for, rad. */
  private crab = 0;
  private sink = 0;
  /** How far the nose stands above the way through the air, rad. */
  private ride = 0;
  private fresh = false;
  private before = 0;
  /** How fast the needle moves, and the same without its direction, a second. */
  private drift = 0;
  private rush = 0;
  /**
   * On which side of the way down it has been. Coming from below, the first one is the true one; a
   * steep false one lies above it.
   */
  private below = false;
  private above = false;

  engage(s: Sensed): void {
    this.on = true;
    this.roll = 'turn';
    this.nose = 'pitch';
    this.armed = null;
    this.glideArmed = false;
    this.knob = 0;
    this.bank = limit(s.bank, BANK);
    this.pitch = limit(s.pitch, 10 * DEG);
    this.ride = s.pitch - this.path(s);
    this.fresh = true;
  }

  off(): void {
    this.on = false;
    this.roll = 'turn';
    this.nose = 'pitch';
    this.armed = null;
    this.glideArmed = false;
    this.knob = 0;
  }

  /** Pressed a second time, a button lets go again. */
  press(button: AutopilotButton, s: Sensed): void {
    if (!this.on) return;
    if (button === 'altitude') {
      const held = this.nose === 'altitude';
      this.nose = held ? 'pitch' : 'altitude';
      // It levels off a little beyond the height at which it was asked to.
      this.height = s.altitudeFt + s.climb * 3.28 * 2;
      this.pitch = s.pitch;
      return;
    }
    if (button === 'heading') {
      this.armed = null;
      this.glideArmed = false;
      this.roll = this.roll === 'heading' ? 'turn' : 'heading';
      if (this.nose === 'glide') this.hold(s);
      return;
    }
    if (this.roll === button || this.armed === button) {
      if (this.roll === button) this.roll = 'turn';
      this.armed = null;
      this.glideArmed = false;
      if (this.nose === 'glide') this.hold(s);
      return;
    }
    this.armed = button;
    this.glideArmed = button === 'approach';
    this.below = this.above = false;
    if (this.nose === 'glide') this.hold(s);
    // Without a heading to follow it goes on straight ahead until the needle comes in.
    if (this.roll !== 'heading' && this.roll !== 'turn') this.roll = 'turn';
  }

  /** The knob for turns leads the wings itself. */
  turn(knob: number): void {
    this.knob = Math.abs(knob) < 0.06 ? 0 : limit(knob, 1);
    if (this.knob === 0) return;
    this.roll = 'turn';
    this.armed = null;
    this.glideArmed = false;
  }

  /** The wheel for the nose, rad; it lets go of height and way down. */
  nod(by: number, s: Sensed): void {
    if (this.nose !== 'pitch') this.hold(s);
    this.pitch = Math.max(NOSE.low, Math.min(NOSE.high, this.pitch + by));
  }

  private hold(s: Sensed): void {
    this.nose = 'pitch';
    this.pitch = s.pitch;
  }

  private path(s: Sensed): number {
    return Math.asin(limit(s.climb / Math.max(20, s.speed), 0.5));
  }

  /** Bank and pitch that it wants to see on the instruments, or null while it is off. */
  step(s: Sensed, dt: number): { bank: number; pitch: number } | null {
    if (!this.on) return null;
    this.capture(s, dt);
    this.bank += limit(this.wantedBank(s, dt) - this.bank, ROLLING * dt);
    this.lead(s, dt);
    return { bank: this.bank, pitch: this.pitch };
  }

  private capture(s: Sensed, dt: number): void {
    // Close to a station the needle rushes from side to side and says nothing.
    if (dt > 0) {
      const rate = limit((s.needle - this.before) / dt, 1);
      this.rush += (Math.abs(rate) - this.rush) * Math.min(1, dt / 1.5);
      this.drift += (rate - this.drift) * Math.min(1, dt / (s.beam ? 1.5 : 4));
    }
    this.before = s.needle;
    const { armed } = this;
    if (armed && s.good && Math.abs(s.needle) < TAKES) {
      this.roll = armed;
      this.armed = null;
      this.crab = 0;
      this.news.push(s.beam ? 'Autopilot: on the localizer' : 'Autopilot: on the course');
    }
    const following = this.roll === 'approach';
    if (!this.glideArmed || !s.glideGood) return;
    if (s.glide > 0.15 && !this.above) this.below = true;
    if (s.glide < -0.5 && following && !this.above) {
      this.above = true;
      this.below = false;
      this.news.push('Autopilot: above the glideslope. Go down to meet it.');
    }
    const joins = this.below || (this.above && s.climb < -1.5);
    if (following && joins && Math.abs(s.glide) < 0.1) {
      this.glideArmed = false;
      this.nose = 'glide';
      this.sink = 0;
      this.news.push('Autopilot: on the glideslope');
    }
  }

  private wantedBank(s: Sensed, dt: number): number {
    if (this.roll === 'turn') return this.knob * BANK;
    if (this.roll === 'heading') return limit(1.3 * wrap(this.mark - s.heading), BANK);
    const back = this.roll === 'back';
    const needle = back ? -s.needle : s.needle;
    const cut = s.beam ? CUT.beam : CUT.nav;
    const course = s.course + (back ? Math.PI : 0);
    // Without a signal it goes on as before.
    const blind = !s.good || (!s.beam && this.rush > 0.07);
    const toward = blind ? 0 : cut * needle;
    const off = wrap(course + this.crab + toward - s.heading);
    if (!blind && Math.abs(needle) < 1.1 && Math.abs(off) < 12 * DEG) {
      // A needle on its way in needs no help. One that stands still beside the middle tells of wind.
      const [calm, slow] = s.beam ? [12, 13] : [35, 40];
      const stuck = needle + calm * (back ? -this.drift : this.drift);
      this.crab = limit(this.crab + (cut * limit(stuck, 1) * dt) / slow, 30 * DEG);
    }
    return limit((s.beam ? 1.9 : 1.3) * off, BANK);
  }

  private lead(s: Sensed, dt: number): void {
    const path = this.path(s);
    if (this.fresh) this.ride = s.pitch - path;
    this.fresh = false;
    this.ride += (limit(s.pitch - path, 0.35) - this.ride) * Math.min(1, dt / 3.5);
    if (this.nose === 'pitch') return;
    let goal: number;
    if (this.nose === 'altitude') {
      const climb = limit((this.height - s.altitudeFt) * 0.3048 * 0.14, 2.6);
      goal = climb / Math.max(20, s.speed);
    } else if (s.glideGood) {
      if (Math.abs(s.glide) < 0.7) {
        this.sink = limit(this.sink + (1.6 * DEG * s.glide * dt) / 9, 2 * DEG);
      }
      goal = -DOWN + this.sink + limit(2.2 * DEG * s.glide, 2.6 * DEG);
    } else goal = -DOWN + this.sink;
    const want = Math.max(NOSE.low, Math.min(NOSE.high, goal + this.ride));
    this.pitch += limit(want - this.pitch, NODDING * dt);
  }
}
