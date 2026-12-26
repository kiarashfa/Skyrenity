import { DEG } from '../math/geo.ts';
import { type Controls, neutralControls } from './aircraft.ts';
import type { FlightModel } from './model.ts';

/** What the person flying wants. Sticks go from -1 to 1: pull, right and right pedal positive. */
export interface Wishes {
  pitch: number;
  roll: number;
  yaw: number;
  throttle: number;
  flaps: number;
  brake: number;
  /** Slow shift of the nose that is held, up positive. */
  trim: number;
  /** Bring the wings level when the hand lets go. Otherwise the bank stays. */
  level: boolean;
  /** A direction to fly to: heading and angle of climb, rad. Pitch and roll wishes go first. */
  aim: { heading: number; climb: number } | null;
}

export const noWishes = (): Wishes => ({
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttle: 0,
  flaps: 0,
  brake: 0,
  trim: 0,
  level: true,
  aim: null,
});

const between = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** The short way from one direction to another. */
const swing = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const limit = (v: number, most = 1) => Math.max(-most, Math.min(most, v));
/** How firmly the nose is held, how fast that is trimmed out, and how much swings are damped. */
export const HANDS = { firm: 7, trim: 7, calm: 1.6 };
const STEEPEST_BANK = 45 * DEG;
/** Margin to the stall below which the nose is eased down. */
const CAREFUL = 3.5 * DEG;

/**
 * Hands and feet for someone without a yoke. A key or stick held moves the nose or the wings; let go,
 * the nose stays where it is and the wings come level or stay, as wished. With an aim it flies to a
 * direction instead, as far as wing and engine allow. The feet keep the flight straight, and the
 * propeller lever and cowl flaps look after themselves. It only moves the controls: the aircraft
 * obeys the same physics as without it.
 */
export class Assist {
  readonly controls: Controls = neutralControls();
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
  private wasDown = true;

  /** Takes over an aircraft as it is. */
  reset(m: FlightModel): void {
    const a = m.euler;
    this.pitch = a.pitch;
    this.bank = a.bank;
    this.heading = a.heading;
    this.pull = this.pedal = this.lean = this.closing = 0;
    this.margin = m.wing.stallMargin;
    this.wasDown = m.wheels.some((w) => w.onGround);
  }

  update(m: FlightModel, wish: Wishes, dt: number): void {
    const c = this.controls;
    const a = m.euler;
    const speed = Math.max(15, m.calibrated);
    // Controls bite harder as the airspeed grows, so the hands move less.
    const quick = Math.min(1.5, (45 / speed) ** 2);
    const down = m.wheels.some((w) => w.onGround);

    if (down) this.onGround(m, wish, a, dt);
    else {
      // Slow flight, close to the ground above all, asks for gentle hands.
      const gentle = 0.16 * Math.min(1, speed / 50);
      const aim = Math.abs(wish.pitch) + Math.abs(wish.roll) > 0.03 ? null : wish.aim;
      const over = Math.max(5, Math.hypot(m.velocity.x, m.velocity.y, m.velocity.z));
      const path = Math.asin(between(m.velocity.y / over, -1, 1));
      this.ride += (between(a.pitch - path, -0.1, 0.3) - this.ride) * Math.min(1, dt * 1.2);
      const rate = gentle * wish.pitch;
      this.pitch += (rate + 0.025 * wish.trim) * dt;
      const change = (m.wing.stallMargin - this.margin) / dt;
      this.margin = m.wing.stallMargin;
      this.closing += (between(change, -0.3, 0.3) - this.closing) * Math.min(1, dt * 2);
      if (aim) {
        // Close to the stall the nose does not go higher, wherever the aim is. The margin counts
        // as it will be in three seconds, because speed is lost before the wing shows it.
        const soon = m.wing.stallMargin + 3 * Math.min(0, this.closing);
        const room = between((soon - 5 * DEG) / (4 * DEG), 0, 1);
        if (soon < 5 * DEG) this.pitch -= 0.8 * (5 * DEG - soon) * dt;
        const more = 2 * (aim.climb + this.ride - this.pitch);
        this.pitch += between(more, -1.4 * gentle, 1.4 * gentle * room) * dt;
      }
      const short = CAREFUL - m.wing.stallMargin;
      if (short > 0) this.pitch -= 1.6 * short * dt;
      // The held pitch never runs far ahead of the aircraft.
      this.pitch = a.pitch + limit(this.pitch - a.pitch, 0.14);
      this.pitch = Math.max(-0.5, Math.min(0.45, this.pitch));

      if (Math.abs(wish.roll) > 0.03) {
        // The wanted bank leads the wings only a little, or a roll would go on after the key is up.
        this.bank += 1.2 * wish.roll * dt;
        this.bank = a.bank + limit(this.bank - a.bank, 0.04 + 0.28 * Math.abs(wish.roll));
      } else if (aim) {
        // The bank that brings the nose around in about two seconds.
        const want = limit(
          Math.atan((speed * 0.6 * swing(a.heading, aim.heading)) / 9.81),
          STEEPEST_BANK,
        );
        this.bank += limit(want - this.bank, 1.2 * dt);
        this.bank = a.bank + limit(this.bank - a.bank, 0.3);
      } else {
        const more = Math.abs(this.bank) > Math.abs(a.bank);
        if (more && Math.sign(a.bank) === Math.sign(this.bank)) this.bank = a.bank;
        // Almost level means level.
        if (wish.level || Math.abs(this.bank) < 4 * DEG) this.bank -= limit(this.bank, 0.45 * dt);
      }
      this.bank = limit(this.bank, STEEPEST_BANK);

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
      if (Math.abs(wish.yaw) < 0.03) this.pedal = limit(this.pedal + m.beta * dt * 1.5);
      const turning = (9.81 * Math.sin(a.bank)) / speed;
      c.yaw = limit(1.2 * m.beta + this.pedal - 0.4 * (m.rates.z - turning) + wish.yaw);
    }
    this.wasDown = down;

    c.throttle = Math.max(0, Math.min(1, wish.throttle));
    c.flaps = Math.max(0, Math.min(1, wish.flaps));
    c.brakeLeft = c.brakeRight = 0.55 * wish.brake;
    const fast = m.calibrated > 47 && c.throttle < 0.85;
    c.propeller += limit((fast ? 0.67 : 1) - c.propeller, 0.25 * dt);
    c.cowlFlaps += limit((m.calibrated < 44 ? 1 : 0) - c.cowlFlaps, 0.3 * dt);
  }

  private onGround(
    m: FlightModel,
    wish: Wishes,
    a: { heading: number; pitch: number; bank: number },
    dt: number,
  ): void {
    const c = this.controls;
    const along = Math.hypot(m.velocity.x, m.velocity.z);
    if (!this.wasDown) this.heading = a.heading;
    const aim = Math.abs(wish.pitch) + Math.abs(wish.yaw) > 0.03 ? null : wish.aim;
    // Fast enough to fly, an aim above the horizon lifts the nose.
    const lift = aim && m.calibrated > 27 && aim.climb > 2 * DEG ? Math.min(0.9, 6 * aim.climb) : 0;
    const pull = wish.pitch + lift;
    // The stick follows the hand; what it holds at lift-off carries over into the air.
    // It gives way as the nose comes up, so that the aircraft rotates and does not leap.
    const ease = 4 * m.rates.y + 2.5 * Math.max(0, a.pitch - 5 * DEG);
    const goal = pull > 0.03 ? Math.max(0, 0.7 * pull - ease) : 0.7 * pull;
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
  return wish.throttle;
}
