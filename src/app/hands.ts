import type { ControlPart } from '../render/cockpit/controls.ts';
import type { GpsButton, GpsUnit } from './gps-unit.ts';
import type { Assist, Wishes } from '../sim/flight/assist.ts';
import type { AutopilotButton, Sensed } from '../sim/nav/autopilot.ts';
import { type Avionics, BANDS, type Transponder } from '../sim/nav/avionics.ts';
import type { Instruments } from '../sim/systems/instruments.ts';
import { type Circuit, CIRCUITS } from '../sim/systems/data.ts';
import type { PanelState } from '../sim/systems/panel.ts';
import type { Systems } from '../sim/systems/systems.ts';

const share = (v: number) => Math.max(0, Math.min(1, v));
const percent = (v: number) => `${Math.round(v * 100)}%`;

/** One control: what it is called, how it stands, and what moving it does. */
export interface Control {
  name: string;
  /** A switch flips, a knob or lever slides, a dial turns without end, a choice has places. */
  kind: 'switch' | 'slide' | 'dial' | 'choice' | 'press';
  /** 0 to 1, the number of the place, or an angle. */
  read(): number;
  write(v: number): void;
  /** How it stands, in words. */
  says(): string;
  /** How far one notch of the wheel goes. */
  notch?: number;
  /** A dial that goes in steps: angle of one of them, rad. */
  step?: number;
  /** Number of places of a choice. */
  places?: number;
  /** A drag to the right or up makes it less. */
  inward?: boolean;
  /** A click goes all the way, or one step on, instead of nothing. */
  clicks?: boolean;
  /** The co-pilot works it at this help level. */
  coPilot?(): boolean;
}

const KEY = ['off', 'right', 'left', 'both'] as const;
const TANKS = ['left', 'both', 'right'] as const;
const CODE_MODES: Transponder[] = ['off', 'standby', 'on', 'altitude'];
const DME_PLACES = ['off', 0, 1] as const;
const DEG = Math.PI / 180;
/** Directions from 1 to 360. */
const degrees = (a: number) => (Math.round(a / DEG) + 720) % 360 || 360;
const three = (a: number) => String(degrees(a)).padStart(3, '0');

type Breaker = `breaker${Capitalize<Circuit>}`;
/** What hangs on each breaker. */
const FEEDS: Record<Circuit, string> = {
  alternator: 'alternator',
  field: 'alternator control and warning light',
  fuelPump: 'fuel pump and starter key',
  flaps: 'wing flaps',
  beacon: 'flashing beacon',
  instruments: 'engine gauges and panel lights',
  navLights: 'navigation lights',
  landing: 'landing and taxi light',
  strobes: 'strobe lights',
  turn: 'turn coordinator',
  pitotHeat: 'pitot heat',
  lighter: 'cigarette lighter',
  audio: 'speaker amplifier',
  autopilot: 'autopilot',
  radio1: 'NAV/COM 1',
  radio2: 'NAV/COM 2',
  radio3: 'distance reader',
  radio4: 'transponder',
  radio5: 'GPS on the panel',
};

/** Flap lever stops, as shares of full. */
export const FLAP_STOPS = [0, 1 / 3, 2 / 3, 1];

/**
 * The hands in the cockpit. Mouse, controller, checklists and the start by one key all go through
 * here, so that every control has one meaning.
 */
export class Hands {
  /** Shown beside a control that the pilot tries to take from the co-pilot. */
  static readonly TAKEN = 'The co-pilot sets this. L changes the help.';
  /** Angles of the knobs that turn without end, rad. */
  private readonly turned = { altimeter: 0, heading: 0 };
  /** Part of a step that a slow pull has gathered so far. */
  private gathered = { part: '', steps: 0 };
  /** Seconds that a key stays in: that of the transponder, or one of the map. */
  private keyed = 0;
  private mapKey: GpsButton | null = null;
  /** The plunger of the primer: out and on its way in again, seconds. */
  private stroke = 0;
  readonly controls: Record<ControlPart, Control>;
  /** What a hand has just moved, for the sound; whoever listens takes it away. */
  readonly touched: ControlPart[] = [];

  constructor(
    private readonly of: {
      systems: Systems;
      assist: Assist;
      wish: Wishes;
      instruments: Instruments;
      avionics: Avionics;
      gps: GpsUnit;
      /** What the autopilot sees at this moment. */
      sensed(): Sensed;
      landingLight: { read(): boolean; write(on: boolean): void };
      /** The pressure in the window of the altimeter has changed. */
      pressure(pa: number): void;
    },
  ) {
    const { assist, wish, systems, instruments, avionics } = of;
    const panel = () => systems.panel;
    type Flag = {
      [K in keyof PanelState]: PanelState[K] extends boolean ? K : never;
    }[keyof PanelState];
    type Share = {
      [K in keyof PanelState]: PanelState[K] extends number ? K : never;
    }[keyof PanelState];
    const flip = (name: string, key: Flag, on = 'on', off = 'off'): Control => ({
      name,
      kind: 'switch',
      read: () => +panel()[key],
      write: (v) => {
        panel()[key] = v > 0.5;
        systems.mine.add(key);
      },
      says: () => (panel()[key] ? on : off),
    });
    const slide = (name: string, key: Share, says: (v: number) => string): Control => ({
      name,
      kind: 'slide',
      clicks: true,
      read: () => panel()[key],
      write: (v) => {
        panel()[key] = share(v);
        systems.mine.add(key);
      },
      says: () => says(panel()[key]),
    });
    const heat = (v: number) => (v < 0.03 ? 'in, cold' : v > 0.97 ? 'out, full heat' : percent(v));
    const engineHelp = () => assist.help.engine;

    this.controls = {
      battery: flip('Master switch, battery', 'battery'),
      alternator: flip('Master switch, alternator', 'alternator'),
      fuelPump: flip('Auxiliary fuel pump', 'fuelPump'),
      pitotHeat: flip('Pitot heat', 'pitotHeat'),
      navLights: flip('Navigation lights', 'navLights'),
      beacon: flip('Flashing beacon', 'beacon'),
      strobes: flip('Strobe lights', 'strobes'),
      taxiLight: flip('Taxi light', 'taxiLight'),
      landingLight: {
        name: 'Landing light',
        kind: 'switch',
        read: () => +of.landingLight.read(),
        write: (v) => of.landingLight.write(v > 0.5),
        says: () => (of.landingLight.read() ? 'on' : 'off'),
      },
      ignition: {
        name: 'Ignition',
        kind: 'choice',
        places: 4,
        read: () => (panel().starter ? 4 : KEY.indexOf(panel().magnetos)),
        write: (v) => {
          panel().magnetos = KEY[Math.max(0, Math.min(3, Math.round(v)))]!;
          panel().starter = v > 3.5;
        },
        says: () =>
          panel().starter
            ? 'start'
            : panel().magnetos === 'both'
              ? 'both, hold to start'
              : panel().magnetos,
      },
      primer: {
        name: 'Primer',
        kind: 'press',
        read: () => Math.sin(Math.PI * Math.min(1, this.stroke)),
        write: () => this.prime(),
        says: () => {
          const n = Math.round(systems.primed);
          return n ? `${n} ${n === 1 ? 'stroke' : 'strokes'}` : 'locked';
        },
      },
      panelLights: { ...slide('Panel lights', 'panelLights', percent), clicks: false, notch: 0.1 },
      radioLights: { ...slide('Radio lights', 'radioLights', percent), clicks: false, notch: 0.1 },
      alternateStatic: flip('Alternate static source', 'alternateStatic', 'pulled, on', 'in, off'),
      carbHeat: slide('Carburetor heat', 'carbHeat', heat),
      mixtureLever: {
        ...slide('Mixture', 'mixture', (v) =>
          v < 0.03 ? 'idle cut-off' : v > 0.97 ? 'full rich' : `${percent(v)} rich`,
        ),
        inward: true,
      },
      defrost: slide('Defroster', 'defrost', heat),
      cabinHeat: slide('Cabin air and heat', 'cabinHeat', heat),
      fuelShutoff: {
        name: 'Fuel shutoff',
        kind: 'switch',
        read: () => +!panel().fuelOpen,
        write: (v) => (panel().fuelOpen = v < 0.5),
        says: () => (panel().fuelOpen ? 'in, fuel on' : 'pulled, fuel off'),
      },
      parkingBrake: flip('Parking brake', 'parkingBrake', 'set', 'released'),
      fuelSelector: {
        name: 'Fuel selector',
        kind: 'choice',
        places: 3,
        read: () => TANKS.indexOf(panel().selector),
        write: (v) => (panel().selector = TANKS[Math.max(0, Math.min(2, Math.round(v)))]!),
        says: () => (panel().selector === 'both' ? 'both on' : panel().selector),
      },
      altimeterKnob: {
        name: 'Altimeter setting',
        kind: 'dial',
        step: this.step,
        read: () => this.turned.altimeter,
        write: (v) => {
          // One step of the wheel is a hundredth of an inch.
          const steps = Math.round((v - this.turned.altimeter) / this.step);
          if (!steps) return;
          this.turned.altimeter += steps * this.step;
          const pa = instruments.settingPa + steps * 33.8639;
          of.pressure(Math.max(94_800, Math.min(105_000, pa)));
        },
        says: () => `${(instruments.settingPa / 3386.39).toFixed(2)} inHg`,
      },
      headingKnob: {
        name: 'Heading indicator',
        kind: 'dial',
        step: this.step,
        read: () => this.turned.heading,
        write: (v) => {
          systems.gyros.error.heading += ((v - this.turned.heading) / this.step) * 0.0175;
          this.turned.heading = v;
        },
        says: () => {
          const { heading, compass } = instruments.readings;
          return `${degrees(heading)}°, compass ${degrees(compass)}°`;
        },
      },
      rudderTrim: {
        name: 'Rudder trim',
        kind: 'dial',
        notch: 0.05,
        read: () => wish.rudderTrim,
        write: (v) => (wish.rudderTrim = Math.max(-1, Math.min(1, v))),
        says: () => {
          const v = Math.round(wish.rudderTrim * 100);
          return v ? `${Math.abs(v)}% ${v > 0 ? 'right' : 'left'}` : 'middle';
        },
        coPilot: () => assist.help.rudder,
      },
      throttle: {
        name: 'Throttle',
        kind: 'slide',
        inward: true,
        read: () => wish.throttle,
        write: (v) => (wish.throttle = share(v)),
        says: () => (wish.throttle < 0.005 ? 'idle' : percent(wish.throttle)),
      },
      propeller: {
        name: 'Propeller',
        kind: 'slide',
        inward: true,
        clicks: true,
        read: () => assist.controls.propeller,
        write: (v) => (wish.propeller = share(v)),
        says: () => {
          const v = assist.controls.propeller;
          return v > 0.97 ? 'in, high rpm' : v < 0.03 ? 'out, low rpm' : percent(v);
        },
        coPilot: engineHelp,
      },
      cowlLever: {
        name: 'Cowl flaps',
        kind: 'switch',
        read: () => wish.cowlFlaps,
        write: (v) => (wish.cowlFlaps = v > 0.5 ? 1 : 0),
        says: () => (assist.controls.cowlFlaps > 0.5 ? 'open' : 'closed'),
        coPilot: engineHelp,
      },
      flapLever: {
        name: 'Wing flaps',
        kind: 'choice',
        places: 4,
        read: () => {
          const off = FLAP_STOPS.map((s) => Math.abs(s - wish.flaps));
          return off.indexOf(Math.min(...off));
        },
        write: (v) => (wish.flaps = FLAP_STOPS[Math.max(0, Math.min(3, Math.round(v)))]!),
        says: () => `${Math.round(wish.flaps * 30)}°`,
      },
      trimWheel: {
        name: 'Stabilator trim',
        kind: 'dial',
        notch: 0.03,
        read: () => assist.controls.trim,
        write: (v) => (assist.controls.trim = Math.max(-1, Math.min(1, v))),
        says: () => {
          const v = Math.round(assist.controls.trim * 100);
          return v ? `${Math.abs(v)}% nose ${v > 0 ? 'up' : 'down'}` : 'takeoff';
        },
        coPilot: () => assist.help.hold,
      },
      ...this.radios(avionics),
      ...this.autopilot(avionics),
      ...this.mapKeys(of.gps),
      ...this.breakers(),
    };
  }

  /** A knob that turns without end and does something at every step. */
  private stepped(name: string, step: number, move: (by: number) => void, says: () => string) {
    let turned = 0;
    return {
      name,
      kind: 'dial' as const,
      step,
      clicks: true,
      read: () => turned,
      write: (v: number) => {
        const by = Math.round((v - turned) / step);
        if (!by) return;
        turned += by * step;
        move(by);
      },
      says,
    };
  }

  private radios(a: Avionics) {
    const mhz = (khz: number) => (Math.floor(khz / 10) / 100).toFixed(2);
    /** Moves a frequency around within its band; each knob leaves the other half alone. */
    const around = (khz: number, by: number, band: keyof typeof BANDS, whole: boolean) => {
      const { from, to, step } = BANDS[band];
      const [first, last] = [Math.floor(from / 1000), Math.floor(to / 1000)];
      const [big, small] = [Math.floor(khz / 1000), khz % 1000];
      const count = last - first + 1;
      if (whole) return (first + ((((big - first + by) % count) + count) % count)) * 1000 + small;
      return big * 1000 + ((((small + by * step) % 1000) + 1000) % 1000);
    };
    const com = (k: 0 | 1, whole: boolean) =>
      this.stepped(
        `COM ${k + 1}, ${whole ? 'MHz' : 'kHz'}`,
        0.35,
        (by) => (a.com[k] = around(a.com[k], by, 'com', whole)),
        () => `${mhz(a.com[k])} MHz`,
      );
    const nav = (k: 0 | 1, whole: boolean) =>
      this.stepped(
        `NAV ${k + 1}, ${whole ? 'MHz' : 'kHz'}`,
        0.35,
        (by) => a.nav[k].tune(around(a.nav[k].frequency, by, 'nav', whole)),
        () => `${mhz(a.nav[k].frequency)} MHz, ${this.heard(a, k)}`,
      );
    const course = (k: 0 | 1) =>
      this.stepped(
        `Course ${k + 1}`,
        6 * DEG,
        (by) => {
          const g = a.indicators[k];
          g.course = Math.round(g.course / DEG + by) * DEG;
        },
        () => {
          const g = a.indicators[k];
          const beam = a.nav[k].signal.station?.kind === 'ils';
          const way = beam
            ? 'on a landing beam'
            : { '1': 'to', '0': 'no signal', '-1': 'from' }[g.to];
          return `${three(g.course)}°, ${way}`;
        },
      );
    const digit = (k: number) =>
      this.stepped(
        `Transponder, digit ${k + 1}`,
        Math.PI / 4,
        (by) => {
          const { code } = a.transponder;
          code[k] = (((code[k]! + by) % 8) + 8) % 8;
        },
        () => a.transponder.code.join(''),
      );
    return {
      com1Mhz: com(0, true),
      com1Khz: com(0, false),
      com2Mhz: com(1, true),
      com2Khz: com(1, false),
      nav1Mhz: nav(0, true),
      nav1Khz: nav(0, false),
      nav2Mhz: nav(1, true),
      nav2Khz: nav(1, false),
      courseKnob1: course(0),
      courseKnob2: course(1),
      code1: digit(0),
      code2: digit(1),
      code3: digit(2),
      code4: digit(3),
      codeMode: {
        name: 'Transponder',
        kind: 'choice',
        places: 4,
        read: () => CODE_MODES.indexOf(a.transponder.mode),
        write: (v) => (a.transponder.mode = CODE_MODES[Math.max(0, Math.min(3, Math.round(v)))]!),
        says: () => a.transponder.mode,
      },
      codeIdent: {
        name: 'Transponder ident',
        kind: 'press',
        read: () => +(this.keyed > 0 && !this.mapKey),
        write: () => {
          this.keyed = 0.25;
          this.mapKey = null;
          a.transponder.ident = 18;
        },
        says: () => (a.transponder.ident > 0 && a.answers ? 'sending' : 'press'),
      },
      dmeSwitch: {
        name: 'Distance to a station',
        kind: 'choice',
        places: 3,
        read: () => DME_PLACES.indexOf(a.dme),
        write: (v) => (a.dme = DME_PLACES[Math.max(0, Math.min(2, Math.round(v)))]!),
        says: () => (a.dme === 'off' ? 'off' : `station of NAV ${a.dme + 1}`),
      },
    } satisfies Partial<Record<ControlPart, Control>>;
  }

  /** Name of the station that a radio receives. */
  private heard(a: Avionics, k: 0 | 1): string {
    const { station, strength } = a.nav[k].signal;
    if (!station || strength < 0.15) return 'no station';
    if (station.kind === 'vor') return `${station.of.id} ${station.of.name}`;
    return `${station.of.id}, runway ${station.of.runway}`;
  }

  private breakers(): Record<Breaker, Control> {
    const { breakers } = this.of.systems.electrical;
    const one = (c: Circuit): [string, Control] => [
      `breaker${c[0]!.toUpperCase()}${c.slice(1)}`,
      {
        name: `Breaker, ${FEEDS[c]}`,
        kind: 'switch',
        read: () => +breakers[c],
        write: (v) => (breakers[c] = v > 0.5),
        says: () => (breakers[c] ? 'in' : 'out, a click pushes it in'),
      },
    ];
    return Object.fromEntries(CIRCUITS.map(one)) as Record<Breaker, Control>;
  }

  /** Keys beside the screen of the portable map. */
  private mapKeys(gps: GpsUnit) {
    const button = (name: string, key: GpsButton): Control => ({
      name: `GPS, ${name}`,
      kind: 'press',
      read: () => +(this.keyed > 0 && this.mapKey === key),
      write: () => {
        this.keyed = 0.2;
        this.mapKey = key;
        gps.press(key);
      },
      says: () =>
        key === 'in' || key === 'out' ? `${gps.range} nm` : gps.page === key ? 'open' : 'closed',
    });
    return {
      gpsKeyNear: button('nearest airports', 'near'),
      gpsKeyDirect: button('direct to', 'direct'),
      gpsKeyPlan: button('flight plan', 'plan'),
      gpsKeyIn: button('closer', 'in'),
      gpsKeyOut: button('farther', 'out'),
    } satisfies Partial<Record<ControlPart, Control>>;
  }

  private autopilot(a: Avionics) {
    const pilot = a.autopilot;
    const button = (name: string, key: AutopilotButton): Control => {
      const active = () => (key === 'altitude' ? pilot.nose === key : pilot.roll === key);
      return {
        name: `Autopilot, ${name}`,
        kind: 'press',
        read: () => +(active() || (key !== 'altitude' && pilot.armed === key)),
        write: () => {
          // A plan has no way down and no back course: those come from the radio.
          if (key === 'approach' || key === 'back') a.source = 'nav';
          pilot.press(key, this.of.sensed());
        },
        says: () =>
          !pilot.on
            ? 'autopilot is off'
            : active()
              ? 'on'
              : key !== 'altitude' && pilot.armed === key
                ? 'waits for the needle'
                : 'off',
      };
    };
    return {
      markKnob: this.stepped(
        'Heading mark',
        6 * DEG,
        (by) => (pilot.mark = Math.round(pilot.mark / DEG + by) * DEG),
        () => `${three(pilot.mark)}°`,
      ),
      pilotOn: {
        name: 'Autopilot',
        kind: 'switch',
        read: () => +pilot.on,
        write: (v) => {
          if (v < 0.5) pilot.off();
          else if (!pilot.on && this.of.systems.electrical.at('autopilot') > 0.5)
            pilot.engage(this.of.sensed());
        },
        says: () =>
          pilot.on ? 'on' : this.of.systems.electrical.at('autopilot') > 0.5 ? 'off' : 'no current',
      },
      pilotHeading: button('heading', 'heading'),
      pilotNav: button('course of NAV 1', 'nav'),
      pilotApproach: button('approach of NAV 1', 'approach'),
      pilotBack: button('back course', 'back'),
      pilotAltitude: button('height', 'altitude'),
      pilotTurn: {
        name: 'Autopilot, turn',
        kind: 'dial',
        notch: 0.1,
        read: () => pilot.knob,
        write: (v) => pilot.turn(Math.round(v * 20) / 20),
        says: () =>
          pilot.knob
            ? `${Math.round(Math.abs(pilot.knob) * 100)}% ${pilot.knob > 0 ? 'right' : 'left'}`
            : 'wings level',
      },
      pilotNose: this.stepped(
        'Autopilot, nose',
        0.2,
        (by) => pilot.nod(by * 0.5 * DEG, this.of.sensed()),
        () =>
          pilot.nose === 'pitch'
            ? 'holds the nose'
            : pilot.nose === 'glide'
              ? 'follows the way down'
              : 'holds the height',
      ),
    } satisfies Partial<Record<ControlPart, Control>>;
  }

  /** Angle of an endless knob for one step of the wheel. */
  private readonly step = 0.12;

  private prime(): void {
    if (this.stroke > 0 && this.stroke < 0.8) return;
    this.stroke = 0.001;
    if (this.of.systems.panel.fuelOpen) this.of.systems.primed++;
  }

  update(dt: number): void {
    this.keyed = Math.max(0, this.keyed - dt);
    if (this.stroke > 0) this.stroke = this.stroke + dt / 0.7 < 1 ? this.stroke + dt / 0.7 : 0;
  }

  /** Changes a control unless the co-pilot holds it. Gives a word to show when he does. */
  private put(part: ControlPart, v: number): string | null {
    const c = this.controls[part];
    if (c.coPilot?.()) return Hands.TAKEN;
    c.write(v);
    if (this.touched.length < 20) this.touched.push(part);
    return null;
  }

  /** One click, or a click with the other button. */
  click(part: ControlPart, back = false): string | null {
    const c = this.controls[part];
    if (c.kind === 'switch') return this.put(part, c.read() > 0.5 ? 0 : 1);
    if (c.kind === 'press') return this.put(part, 1);
    if (c.kind === 'slide' && c.clicks) return this.put(part, c.read() > 0.5 ? 0 : 1);
    if (c.kind === 'dial' && c.clicks) return this.put(part, c.read() + (back ? -1 : 1) * c.step!);
    if (c.kind === 'choice') {
      const last = c.places! - 1;
      return this.put(part, Math.max(0, Math.min(last, c.read() + (back ? -1 : 1))));
    }
    return null;
  }

  /** Notches of the wheel, up positive. */
  roll(part: ControlPart, notches: number): string | null {
    const c = this.controls[part];
    if (c.kind === 'switch') return this.put(part, notches > 0 ? 1 : 0);
    if (c.kind === 'press') return this.put(part, 1);
    if (c.kind === 'choice') {
      // Down with the wheel is down with the flaps.
      const way = part === 'flapLever' ? -1 : 1;
      return this.put(part, Math.max(0, Math.min(c.places! - 1, c.read() + way * notches)));
    }
    if (c.kind === 'dial') {
      return this.put(part, c.read() + notches * (c.step ?? c.notch!));
    }
    return this.put(part, c.read() + notches * (c.notch ?? 0.05));
  }

  /** A pull with the mouse held, as a share of the picture's height: right and up positive. */
  drag(part: ControlPart, right: number, up: number): string | null {
    const c = this.controls[part];
    if (c.kind === 'slide') {
      const dial = part === 'panelLights' || part === 'radioLights';
      // Knobs are pulled out toward the pilot, that is down.
      const way = dial ? right + up : c.inward ? up : -up;
      return this.put(part, c.read() + way * 3.2);
    }
    if (c.kind === 'dial') {
      if (!c.step) return this.put(part, c.read() + (right + up) * 2.4);
      const { gathered } = this;
      if (gathered.part !== part) this.gathered = { part, steps: 0 };
      this.gathered.steps += (right + up) * 100;
      const whole = Math.trunc(this.gathered.steps);
      if (!whole) return c.coPilot?.() ? Hands.TAKEN : null;
      this.gathered.steps -= whole;
      return this.put(part, c.read() + whole * c.step);
    }
    return null;
  }

  says(part: ControlPart): { name: string; state: string } {
    const c = this.controls[part];
    return { name: c.name, state: c.says() };
  }
}
