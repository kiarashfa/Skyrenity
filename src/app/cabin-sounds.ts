import type { Cues } from '../audio/cues.ts';
import type { Knock, KnockName } from '../audio/knock.ts';
import { lengthOf, morse, type Note } from '../audio/speaker.ts';
import { CONTROL_PARTS, type ControlPart } from '../render/cockpit/controls.ts';
import type { FlightModel } from '../sim/flight/model.ts';
import type { Avionics } from '../sim/nav/avionics.ts';
import type { Systems } from '../sim/systems/systems.ts';
import type { Hands } from './hands.ts';

/** What each control sounds like when it has moved. */
const SOUNDS: Partial<Record<ControlPart, KnockName>> = {
  ...{ battery: 'master', alternator: 'master', ignition: 'key', primer: 'primer' },
  ...{ fuelPump: 'rocker', pitotHeat: 'rocker', navLights: 'rocker', beacon: 'rocker' },
  ...{ strobes: 'rocker', taxiLight: 'rocker', landingLight: 'rocker', pilotOn: 'toggle' },
  ...{ alternateStatic: 'pull', fuelShutoff: 'pull', parkingBrake: 'ratchet' },
  ...{ cowlLever: 'notch', flapLever: 'notch', fuelSelector: 'valve' },
  ...{ dmeSwitch: 'detent', codeMode: 'detent' },
  ...{ code1: 'detent', code2: 'detent', code3: 'detent', code4: 'detent' },
  ...{ com1Mhz: 'detent', com1Khz: 'detent', com2Mhz: 'detent', com2Khz: 'detent' },
  ...{ nav1Mhz: 'detent', nav1Khz: 'detent', nav2Mhz: 'detent', nav2Khz: 'detent' },
  ...{ courseKnob1: 'soft', courseKnob2: 'soft', markKnob: 'soft', altimeterKnob: 'soft' },
  ...{ headingKnob: 'soft', pilotNose: 'soft' },
};
/** Keys: a press counts, not how they stand. */
const KEYS: readonly ControlPart[] = [
  ...(['codeIdent', 'pilotHeading', 'pilotNav', 'pilotApproach', 'pilotBack'] as const),
  ...(['pilotAltitude', 'gpsKeyNear', 'gpsKeyDirect', 'gpsKeyPlan', 'gpsKeyIn'] as const),
  'gpsKeyOut',
];
/** Turned by the co-pilot all the time: only a hand on them is heard. */
const WHEELS: readonly ControlPart[] = ['trimWheel', 'rudderTrim', 'pilotTurn'];
/** Knobs on rods, and how loud they are at their ends. */
const RODS: Partial<Record<ControlPart, number>> = {
  ...{ carbHeat: 1, mixtureLever: 0.8, defrost: 0.8, cabinHeat: 0.8 },
  ...{ throttle: 0.5, propeller: 0.5 },
};
/** A rod that moves this far at once goes with one pull; slowly, each piece of its way is heard. */
const PULL = 0.2;
const PIECE = 0.09;
/** Seconds before the same control is heard again, and the most that is heard at once. */
const AGAIN = 0.035;
const MOST = 6;
/** Seconds that a new frequency must stay before one listens to the name of its station. */
const LISTEN = 1.2;
/** Seconds between two calls of a station. */
const CALLS = 3;
const near = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);

/** Hears what happens in the cockpit: whoever moves a control, a hand, the co-pilot or a spring. */
export class CabinSounds {
  /** What has just moved, and tones that begin now; both are taken away once a picture. */
  readonly knocks: Knock[] = [];
  notes: Note[] | null = null;
  private readonly before = new Map<ControlPart, number>();
  private readonly gathered = new Map<ControlPart, number>();
  private readonly heard = new Map<ControlPart, number>();
  private time = 0;
  private cranks = false;
  private closed = false;
  private flaps = 0;
  private small = 1;
  /** Frequency of each radio, how long it has been there, and whether its station has called. */
  private readonly tuned = [0, 1].map(() => ({ khz: 0, since: 0, called: true }));
  private calls = 0;
  private told: 'no' | 'soon' | 'now' = 'no';

  constructor(
    private readonly of: {
      hands: Hands;
      systems: Systems;
      avionics: Avionics;
      /** Where a control is for the pilot, left -1 to right 1. */
      side(part: ControlPart): number;
    },
  ) {}

  /** A flight begins anew: nothing of that is heard. */
  reset(model: FlightModel): void {
    const { hands, systems, avionics } = this.of;
    this.knocks.length = hands.touched.length = 0;
    this.gathered.clear();
    for (const part of CONTROL_PARTS) this.before.set(part, hands.controls[part].read());
    this.flaps = model.flaps;
    this.small = systems.electrical.at('turn');
    this.closed = systems.panel.battery;
    this.cranks = false;
    this.tuned.forEach((t, k) => {
      Object.assign(t, { khz: avionics.nav[k as 0 | 1].frequency, since: 0, called: true });
    });
    this.told = 'no';
    if (this.calls > 0) this.notes = [];
    this.calls = 0;
  }

  private add(name: KnockName, part: ControlPart, loud = 1): void {
    if (this.time - (this.heard.get(part) ?? -1) < AGAIN || this.knocks.length >= MOST) return;
    this.heard.set(part, this.time);
    this.knocks.push({ name, loud, side: this.of.side(part) });
  }

  /** Once a picture. Fills in the part of the cues that belongs to the cockpit. */
  update(model: FlightModel, cues: Cues, dt: number): void {
    const { hands, systems, avionics } = this.of;
    const { panel, electrical, gyros } = systems;
    this.time += dt;
    for (const part of CONTROL_PARTS) this.watch(part, hands.controls[part].read());
    for (const part of hands.touched.splice(0)) {
      if (KEYS.includes(part)) this.add('button', part);
      else if (WHEELS.includes(part)) this.add('soft', part, 0.8);
      // Its lever follows the hand a little later.
      else if (part === 'propeller') this.add('rub', part);
    }
    const closed = panel.battery && electrical.charge > 0.02;
    if (closed !== this.closed) this.add('relay', 'fuelSelector', closed ? 1 : 0.6);
    this.closed = closed;

    const pull = panel.starter ? model.service.starter : 0;
    if (pull > 0.1 !== this.cranks) {
      this.cranks = !this.cranks;
      if (this.cranks) this.add('pinion', 'primer', 1.2);
    }
    cues.starter = pull;
    cues.pump = panel.fuelPump ? electrical.at('fuelPump') : 0;
    const moves = dt > 0 && Math.abs(model.flaps - this.flaps) / dt > 0.004;
    if (dt > 0) this.flaps = model.flaps;
    cues.flapMotor = moves ? electrical.at('flaps') : 0;
    cues.gyros = gyros.spin;
    const goal = electrical.at('turn');
    this.small += (goal - this.small) * near(dt, goal > this.small ? 2.5 : 12);
    cues.turnGyro = this.small;
    this.listen(electrical.at('audio') > 0.4, dt);
    this.warn(avionics.gpsOn);
  }

  private watch(part: ControlPart, now: number): void {
    const before = this.before.get(part);
    this.before.set(part, now);
    if (before === undefined || now === before) return;
    if (part.startsWith('breaker')) return this.add(now > before ? 'push' : 'pop', part);
    const rod = RODS[part];
    if (rod !== undefined) return this.slide(part, before, now, rod);
    const sound = SOUNDS[part];
    // The plunger of the primer is heard once for its whole way.
    if (!sound || (part === 'primer' && before > 0)) return;
    // Letting the brake go is one movement without teeth.
    this.add(part === 'parkingBrake' && now < before ? 'pull' : sound, part);
  }

  private slide(part: ControlPart, before: number, now: number, loud: number): void {
    const way = Math.abs(now - before);
    if (way > PULL) return this.add('pull', part, loud);
    const atEnd = (v: number) => v < 0.002 || v > 0.998;
    if (atEnd(now) && !atEnd(before)) return this.add('stop', part, loud);
    // Keys and the co-pilot move the levers of the engine all the time.
    if (part === 'propeller') return;
    if (part === 'throttle' && !this.of.hands.touched.includes(part)) return;
    const sum = (this.gathered.get(part) ?? 0) + way;
    this.gathered.set(part, sum % PIECE);
    if (sum >= PIECE) this.add('rub', part, loud);
  }

  /** A newly tuned station says its name twice in Morse code, so that the pilot knows it is right. */
  private listen(speaker: boolean, dt: number): void {
    this.calls = Math.max(0, this.calls - dt);
    this.tuned.forEach((t, k) => {
      const radio = this.of.avionics.nav[k as 0 | 1];
      if (radio.frequency !== t.khz) {
        Object.assign(t, { khz: radio.frequency, since: 0, called: false });
        if (this.calls > 0) this.notes = [];
        this.calls = 0;
        return;
      }
      t.since += dt;
      const { station, strength } = radio.signal;
      if (t.called || !speaker || this.calls > 0 || t.since < LISTEN) return;
      if (!station || strength < 0.2) return;
      t.called = true;
      const loud = 0.5 + 0.5 * Math.min(1, strength);
      const name = morse(station.of.id, 0, loud);
      const again = lengthOf(name) + CALLS;
      this.notes = [...name, ...morse(station.of.id, again, loud)];
      this.calls = lengthOf(this.notes);
    });
  }

  /** The moving map speaks up before a turn, and once more when it begins. */
  private warn(on: boolean): void {
    const { alert } = this.of.avionics.gps;
    const told = !on || !alert ? 'no' : alert.seconds === null ? 'now' : 'soon';
    if (told !== this.told && told !== 'no') {
      const hz = 2050;
      this.notes =
        told === 'now'
          ? [[0, 0.2, hz, 0.7]]
          : [
              [0, 0.07, hz, 0.7],
              [0.14, 0.07, hz, 0.7],
            ];
      this.calls = 0;
    }
    this.told = told;
  }
}
