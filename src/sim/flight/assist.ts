import { DEG } from '../math/geo.ts';
import { type Controls, neutralControls } from './aircraft.ts';
import { type Help, HELP } from './help.ts';
import type { FlightModel } from './model.ts';

/** What the person flying wants. Sticks go from -1 to 1: pull, right and right pedal positive. */
export interface Wishes {
  pitch: number;
  roll: number;
  yaw: number;
  throttle: number;
  flaps: number;
  brake: number;
  /** Each toe brake on its own, 0 to 1. */
  toes: { left: number; right: number };
  /** Trim wheel, nose up positive: how fast it is turned. */
  trim: number;
  /** The last bank came from a key, not from a stick. */
  byKey: boolean;
  /** Positions of propeller lever and cowl flaps, used when they are worked by hand. */
  propeller: number;
  cowlFlaps: number;
  /** Rudder trim wheel, right positive. */
  rudderTrim: number;
  /** A direction to fly to: heading and angle of climb, rad. Pitch and roll wishes go first. */
  aim: { heading: number; climb: number } | null;
  /** Bank and pitch that the servos of an autopilot bring about, rad. They move yoke and trim wheel. */
  servo: { bank: number; pitch: number } | null;
}

export const noWishes = (): Wishes => ({
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttle: 0,
  flaps: 0,
  brake: 0,
  toes: { left: 0, right: 0 },
  trim: 0,
  byKey: true,
  propeller: 1,
  cowlFlaps: 0,
  rudderTrim: 0,
  aim: null,
  servo: null,
});

const between = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** The short way from one direction to another. */
const swing = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const limit = (v: number, most = 1) => Math.max(-most, Math.min(most, v));
/** How firmly the nose is held, how fast that is trimmed out, and how much swings are damped. */
export const HANDS = { firm: 7, trim: 7, calm: 1.6 };
const STEEPEST_BANK = 45 * DEG;
/** Limits for a relaxed flight. */
const EASY = { bank: 30 * DEG, up: 15 * DEG, down: -12 * DEG };
/** Share of the pedals that the rudder trim reaches. */
const TAB = 0.3;
/** Seconds in which the pull of a landing is mostly given up. */
const FLARE = 1.6;
/** Margin to the stall below which the nose is eased down. */
const CAREFUL = 3.5 * DEG;

/**
 * Hands and feet between a person and the aircraft. How much they do is set by `help`. With all of
 * it, a key or stick held moves the nose or the wings; let go, the nose stays and the wings come
 * level or stay. With an aim it flies to a direction instead, as far as wing and engine allow. The
 * feet keep the flight straight. With none of it, sticks and keys move yoke, pedals, trim and levers
 * themselves. It only moves the controls: the aircraft obeys the same physics either way.
 */
export class Assist {
  readonly controls: Controls = neutralControls();
  help: Help = HELP.assisted;
  /** Pitch and bank that are being held, rad. */
  pitch = 0;
  bank = 0;
  private pull = 0;
  private pedal = 0;
  private lean = 0;
  private heading = 0;
  /** How far the nose stands above the flight path, smoothed. */
  private ride = 0.05;
  /** Margin to the stall a moment ago, and how fast it changes. */
  private margin = 0.2;
  private closing = 0;
  /** The same over a longer time: a gust passes, a stall keeps coming. */
  private trend = 0;
  private wasDown = true;
  /** Pull that the hands had at touchdown, given up slowly. */
  private flare = 0;

  /** Takes over an aircraft as it is. */
  reset(m: FlightModel): void {
    const a = m.euler;
    this.pitch = a.pitch;
    this.bank = a.bank;
    this.heading = a.heading;
    this.pull = this.pedal = this.lean = this.closing = this.trend = this.flare = 0;
    this.margin = m.wing.stallMargin;
    this.wasDown = m.wheels.some((w) => w.onGround);
  }

  /** Changes the help in flight, without a jerk. */
  setHelp(help: Help, m: FlightModel): void {
    const held = this.help.hold;
    this.help = help;
    if (help.hold === held) return;
    if (help.hold) {
      this.reset(m);
      return;
    }
    const c = this.controls;
    if (!m.wheels.some((w) => w.onGround)) {
      // What the hands were holding goes into the trim wheel, so that they can let go.
      const [low, high] = m.data.controls.trim;
      c.trim = limit((low + high - 2 * m.elevator) / (high - low));
    }
    c.pitch = c.roll = 0;
    if (!help.rudder) c.yaw = 0;
  }

  /** Margin to the stall as it will be in three seconds: speed is lost before the wing shows it. */
  private soon(m: FlightModel): number {
    return m.wing.stallMargin + 3 * Math.min(0, Math.max(this.closing, this.trend));
  }

  update(m: FlightModel, wish: Wishes, dt: number): void {
    const { help } = this;
    const c = this.controls;
    const a = m.euler;
    const speed = Math.max(15, m.calibrated);
    // Controls bite harder as the airspeed grows, so the hands move less.
    const quick = Math.min(1.5, (45 / speed) ** 2);
    const down = m.wheels.some((w) => w.onGround);

    const change = (m.wing.stallMargin - this.margin) / dt;
    this.margin = m.wing.stallMargin;
    this.closing += (between(change, -0.3, 0.3) - this.closing) * Math.min(1, dt * 2);
    this.trend += (this.closing - this.trend) * Math.min(1, dt * 0.8);
    const fast = m.calibrated / m.data.neverExceed;
    const firm = help.guard === 'firm';

    if (wish.servo && !down) this.follow(m, wish, wish.servo, a.bank, dt);
    else if (!help.hold) this.byHand(m, wish, a, down, dt);
    else if (down) this.onGround(m, wish, a, dt);
    else {
      // Slow flight, close to the ground above all, asks for gentle hands.
      const gentle = 0.16 * Math.min(1, speed / 50);
      const aim = Math.abs(wish.pitch) + Math.abs(wish.roll) > 0.03 ? null : wish.aim;
      const over = Math.max(5, Math.hypot(m.velocity.x, m.velocity.y, m.velocity.z));
      const path = Math.asin(between(m.velocity.y / over, -1, 1));
      this.ride += (between(a.pitch - path, -0.1, 0.3) - this.ride) * Math.min(1, dt * 1.2);
      // Close to the stall the nose does not go higher, wherever the hand or the aim is.
      const soon = this.soon(m);
      const room = between((soon - 5 * DEG) / (4 * DEG), 0, 1);
      const rate = gentle * wish.pitch * (firm && wish.pitch > 0 ? room : 1);
      this.pitch += (rate + 0.025 * wish.trim) * dt;
      if ((aim || firm) && soon < 5 * DEG) this.pitch -= 0.8 * (5 * DEG - soon) * dt;
      if (aim) {
        const more = 2 * (aim.climb + this.ride - this.pitch);
        this.pitch += between(more, -1.4 * gentle, 1.4 * gentle * room) * dt;
      }
      const short = CAREFUL - m.wing.stallMargin;
      if (short > 0 && help.guard !== 'off') this.pitch -= 1.6 * short * dt;
      if (firm && fast > 0.9) this.pitch += 4 * (fast - 0.9) * dt;
      else if (help.guard === 'soft' && fast > 0.97) this.pitch += (fast - 0.97) * dt;
      // The held pitch never runs far ahead of the aircraft.
      this.pitch = a.pitch + limit(this.pitch - a.pitch, 0.14);
      this.pitch = Math.max(-0.5, Math.min(0.45, this.pitch));
      if (help.limits) this.pitch = between(this.pitch, EASY.down, EASY.up);
      const steepest = help.limits ? EASY.bank : STEEPEST_BANK;

      if (Math.abs(wish.roll) > 0.03) {
        // The wanted bank leads the wings only a little, or a roll would go on after the key is up.
        this.bank += 1.2 * wish.roll * dt;
        this.bank = a.bank + limit(this.bank - a.bank, 0.04 + 0.28 * Math.abs(wish.roll));
      } else if (aim) {
        // The bank that brings the nose around in about two seconds.
        const want = limit(
          Math.atan((speed * 0.6 * swing(a.heading, aim.heading)) / 9.81),
          steepest,
        );
        this.bank += limit(want - this.bank, 1.2 * dt);
        this.bank = a.bank + limit(this.bank - a.bank, 0.3);
      } else {
        const more = Math.abs(this.bank) > Math.abs(a.bank);
        if (more && Math.sign(a.bank) === Math.sign(this.bank)) this.bank = a.bank;
        // Almost level means level.
        if (this.levels(wish) || Math.abs(this.bank) < 4 * DEG)
          this.bank -= limit(this.bank, 0.45 * dt);
      }
      this.bank = limit(this.bank, steepest);

      // A turn needs more lift, so the nose is held a little higher.
      const turn = 0.11 * (1 / Math.cos(Math.min(1, Math.abs(a.bank))) - 1);
      const off = this.pitch + turn - a.pitch;
      this.pull = limit(this.pull + off * dt * HANDS.trim * quick);
      c.pitch = limit(quick * (HANDS.firm * off - HANDS.calm * (m.rates.y - rate)) + this.pull);
      // The propeller turns the aircraft the other way; a little steady aileron holds against it.
      const tilt = this.bank - a.bank;
      if (Math.abs(this.bank) < 0.01 && Math.abs(tilt) < 0.07)
        this.lean = limit(this.lean + tilt * dt, 0.3);
      c.roll = limit(quick * (2.2 * tilt - 0.7 * m.rates.x) + this.lean);
      if (help.rudder) this.feet(m, wish, a.bank, dt);
      else c.yaw = limit(wish.yaw + TAB * wish.rudderTrim);
    }
    this.wasDown = down;

    c.throttle = Math.max(0, Math.min(1, wish.throttle));
    if (firm && fast > 0.9) c.throttle = Math.min(c.throttle, Math.max(0, 1 - 12 * (fast - 0.9)));
    c.flaps = Math.max(0, Math.min(1, wish.flaps));
    c.brakeLeft = 0.55 * Math.max(wish.brake, wish.toes.left);
    c.brakeRight = 0.55 * Math.max(wish.brake, wish.toes.right);
    const cruise = m.calibrated > 47 && c.throttle < 0.85;
    const lever = help.engine ? (cruise ? 0.67 : 1) : wish.propeller;
    const cowl = help.engine ? (m.calibrated < 44 ? 1 : 0) : wish.cowlFlaps;
    c.propeller += limit(lever - c.propeller, (help.engine ? 0.25 : 2) * dt);
    c.cowlFlaps += limit(cowl - c.cowlFlaps, 0.3 * dt);
  }

  /** The servos of an autopilot: they turn yoke and trim wheel, and leave the feet to the pilot. */
  private follow(
    m: FlightModel,
    wish: Wishes,
    goal: { bank: number; pitch: number },
    bank: number,
    dt: number,
  ): void {
    const { controls: c, help } = this;
    const quick = Math.min(1.5, (45 / Math.max(15, m.calibrated)) ** 2);
    this.pitch = goal.pitch;
    this.bank = goal.bank;
    const short = CAREFUL - m.wing.stallMargin;
    if (help.guard !== 'off' && short > 0) this.pitch -= 1.5 * short;
    const turn = 0.11 * (1 / Math.cos(Math.min(1, Math.abs(bank))) - 1);
    const off = limit(this.pitch + turn - m.euler.pitch, 0.14);
    this.pull = limit(this.pull + off * dt * HANDS.trim * quick);
    c.pitch = limit(quick * (HANDS.firm * off - HANDS.calm * m.rates.y) + this.pull);
    // A steady pull goes into the trim wheel, so that nothing leaps when the pilot takes over.
    if (Math.abs(this.pull) > 0.02) c.trim = limit(c.trim + 0.05 * Math.sign(this.pull) * dt);
    const tilt = this.bank - bank;
    if (Math.abs(tilt) < 0.09) this.lean = limit(this.lean + tilt * dt, 0.3);
    c.roll = limit(quick * (2.2 * tilt - 0.7 * m.rates.x) + this.lean, 0.8);
    if (help.rudder) this.feet(m, wish, bank, dt);
    else c.yaw = limit(wish.yaw + TAB * wish.rudderTrim);
  }

  private levels(wish: Wishes): boolean {
    return this.help.level === 'always' || (this.help.level === 'keys' && wish.byKey);
  }

  /** Feet in the air: no sideslip, the right rate of turn for the bank. */
  private feet(m: FlightModel, wish: Wishes, bank: number, dt: number): void {
    if (Math.abs(wish.yaw) < 0.03) this.pedal = limit(this.pedal + m.beta * dt * 1.5);
    const turning = (9.81 * Math.sin(bank)) / Math.max(15, m.calibrated);
    this.controls.yaw = limit(1.2 * m.beta + this.pedal - 0.4 * (m.rates.z - turning) + wish.yaw);
  }

  /**
   * The hand moves the yoke itself. Air pushes back harder the faster it flows, so an arm of the
   * same strength reaches less far at speed.
   */
  private byHand(
    m: FlightModel,
    wish: Wishes,
    a: { heading: number; pitch: number; bank: number },
    down: boolean,
    dt: number,
  ): void {
    const { controls: c, help } = this;
    const speed = Math.max(15, m.calibrated);
    c.trim = limit(c.trim + 0.12 * wish.trim * dt);
    let pitch = wish.pitch * Math.min(1, (33 / speed) ** 2);
    let roll = wish.roll * Math.min(1, 55 / speed);
    if (!down) {
      const fast = m.calibrated / m.data.neverExceed;
      if (help.guard === 'firm') {
        pitch -= Math.max(0, 5 * (6 * DEG - this.soon(m)));
        pitch += Math.max(0, 3 * (fast - 0.9));
      } else if (help.guard === 'soft') {
        pitch -= Math.max(0, 3 * (CAREFUL - m.wing.stallMargin));
        pitch += Math.max(0, 1.5 * (fast - 0.97));
      }
      if (Math.abs(wish.roll) < 0.03 && this.levels(wish)) roll = -1.2 * a.bank - 0.4 * m.rates.x;
      if (help.limits) {
        const steep = a.bank - limit(a.bank, EASY.bank);
        if (steep !== 0) roll = limit(roll, 0.3) - 4 * steep - 0.4 * m.rates.x;
        pitch -= 4 * (a.pitch - between(a.pitch, EASY.down, EASY.up));
      }
    }
    c.pitch += limit(limit(pitch) - c.pitch, 5 * dt);
    c.roll += limit(limit(roll) - c.roll, 6 * dt);
    if (down) {
      if (!this.wasDown) this.heading = this.way(m, a.heading);
      this.wheels(m, wish, a, dt);
    } else if (help.rudder) this.feet(m, wish, a.bank, dt);
    else c.yaw = limit(wish.yaw + TAB * wish.rudderTrim);
  }

  private onGround(
    m: FlightModel,
    wish: Wishes,
    a: { heading: number; pitch: number; bank: number },
    dt: number,
  ): void {
    const c = this.controls;
    const along = Math.hypot(m.velocity.x, m.velocity.z);
    if (!this.wasDown) this.heading = this.way(m, a.heading);
    const aim = Math.abs(wish.pitch) + Math.abs(wish.yaw) > 0.03 ? null : wish.aim;
    // Fast enough to fly, an aim above the horizon lifts the nose.
    const lift = aim && m.calibrated > 27 && aim.climb > 2 * DEG ? Math.min(0.9, 6 * aim.climb) : 0;
    const pull = wish.pitch + lift;
    // The stick follows the hand; what it holds at lift-off carries over into the air.
    // It gives way as the nose comes up, so that the aircraft rotates and does not leap.
    const ease = 4 * m.rates.y + 2.5 * Math.max(0, a.pitch - 5 * DEG);
    const hand = pull > 0.03 ? Math.max(0, 0.7 * pull - ease) : 0.7 * pull;
    // Nobody lets go of the yoke at touchdown: the nose wheel comes down by and by.
    if (!this.wasDown) this.flare = Math.max(0, c.pitch);
    this.flare *= Math.exp(-dt / FLARE);
    const goal = pull < -0.03 ? hand : Math.max(hand, this.flare);
    c.pitch += limit(goal - c.pitch, 2.5 * dt);
    this.pull = c.pitch;
    this.pitch = a.pitch;
    this.bank = 0;
    c.roll = limit(wish.roll - 1.5 * a.bank);
    if (aim) {
      // At speed the wheels follow the aim only a little at a time.
      const most = 0.6 / (1 + (along / 8) ** 2);
      this.heading = a.heading + limit(swing(a.heading, aim.heading), most);
    }
    this.wheels(m, wish, a, dt);
  }

  /** In a wind from the side the aircraft does not go where its nose points: the wheels follow its way. */
  private way({ velocity: v }: FlightModel, nose: number): number {
    if (Math.hypot(v.x, v.z) < 8) return nose;
    return nose + limit(swing(nose, Math.atan2(v.x, -v.z)), 0.35);
  }

  /** Feet on the ground: steer the nose wheel. */
  private wheels(m: FlightModel, wish: Wishes, a: { heading: number }, dt: number): void {
    const c = this.controls;
    const along = Math.hypot(m.velocity.x, m.velocity.z);
    if (!this.help.rudder) {
      // Pedals get stiff as the wheel rolls faster.
      c.yaw = wish.yaw / (1 + (along / 22) ** 2);
      return;
    }
    if (Math.abs(wish.yaw) > 0.03) {
      this.heading = a.heading;
      c.yaw = wish.yaw / (1 + (along / 14) ** 2);
    } else {
      const off = swing(a.heading, this.heading);
      // The engine pulls to the left; steady pedal builds up against it.
      this.pedal = along > 1 ? limit(this.pedal + 2 * off * dt, 0.5) : 0;
      c.yaw = along > 1 ? limit(5 * off - 2 * m.rates.z + this.pedal) : 0;
    }
  }
}

/**
 * Finds steady flight at a speed and rate of climb by flying there, then puts the aircraft back
 * where it was. Returns the throttle that holds it.
 */
export function settleInAir(
  m: FlightModel,
  assist: Assist,
  aim: { calibrated: number; climb: number; flaps: number },
  dt = 1 / 240,
): number {
  const { help } = assist;
  assist.setHelp(HELP.assisted, m);
  const start = { ...m.position };
  const { heading } = m.euler;
  const wish = { ...noWishes(), throttle: 0.5, flaps: aim.flaps };
  m.flaps = aim.flaps * m.data.controls.flapsMax;
  m.settle(assist.controls, 0.5);
  assist.reset(m);
  const engine = m.engine !== null;
  for (let t = 0; t < 40; t += dt) {
    assist.pitch += limit(0.01 * (aim.climb - m.velocity.y), 0.04) * dt;
    assist.update(m, wish, dt);
    m.step(assist.controls, dt);
    // Height and speed are put back each step. What the speed wanted to gain or lose shows
    // whether there is too much power or too little.
    m.position.height = start.height;
    const k = aim.calibrated / Math.max(1, m.calibrated);
    const gain = (m.airspeed * (1 - k)) / dt;
    m.velocity.x *= k;
    m.velocity.y *= k;
    m.velocity.z *= k;
    if (engine) wish.throttle = Math.max(0, Math.min(1, wish.throttle - 0.08 * gain * dt));
  }
  Object.assign(m.position, start);
  // The turn that built up meanwhile is taken back.
  m.face(heading);
  assist.setHelp(help, m);
  return wish.throttle;
}
