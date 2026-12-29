import type { ControlPart } from '../render/cockpit/controls.ts';
import type { Assist, Wishes } from '../sim/flight/assist.ts';
import type { Instruments } from '../sim/systems/instruments.ts';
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
  /** Number of places of a choice. */
  places?: number;
  /** A drag to the right or up makes it less. */
  inward?: boolean;
  /** A click goes all the way instead of nothing. */
  clicks?: boolean;
  /** The co-pilot works it at this help level. */
  coPilot?(): boolean;
}

const KEY = ['off', 'right', 'left', 'both'] as const;
const TANKS = ['left', 'both', 'right'] as const;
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
  /** The plunger of the primer: out and on its way in again, seconds. */
  private stroke = 0;
  readonly controls: Record<ControlPart, Control>;

  constructor(
    private readonly of: {
      systems: Systems;
      assist: Assist;
      wish: Wishes;
      instruments: Instruments;
      landingLight: { read(): boolean; write(on: boolean): void };
      /** The pressure in the window of the altimeter has changed. */
      pressure(pa: number): void;
    },
  ) {
    const { assist, wish, systems, instruments } = of;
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
        notch: 1,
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
        notch: 1,
        read: () => this.turned.heading,
        write: (v) => {
          systems.gyros.error.heading += ((v - this.turned.heading) / this.step) * 0.0175;
          this.turned.heading = v;
        },
        says: () => {
          const degrees = (a: number) => (Math.round((a * 180) / Math.PI) + 720) % 360 || 360;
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
    };
  }

  /** Angle of an endless knob for one step of the wheel. */
  private readonly step = 0.12;

  private prime(): void {
    if (this.stroke > 0 && this.stroke < 0.8) return;
    this.stroke = 0.001;
    if (this.of.systems.panel.fuelOpen) this.of.systems.primed++;
  }

  update(dt: number): void {
    if (this.stroke > 0) this.stroke = this.stroke + dt / 0.7 < 1 ? this.stroke + dt / 0.7 : 0;
  }

  /** Changes a control unless the co-pilot holds it. Gives a word to show when he does. */
  private put(part: ControlPart, v: number): string | null {
    const c = this.controls[part];
    if (c.coPilot?.()) return Hands.TAKEN;
    c.write(v);
    return null;
  }

  /** One click, or a click with the other button. */
  click(part: ControlPart, back = false): string | null {
    const c = this.controls[part];
    if (c.kind === 'switch') return this.put(part, c.read() > 0.5 ? 0 : 1);
    if (c.kind === 'press') return this.put(part, 1);
    if (c.kind === 'slide' && c.clicks) return this.put(part, c.read() > 0.5 ? 0 : 1);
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
      const one = part === 'altimeterKnob' || part === 'headingKnob' ? this.step : c.notch!;
      return this.put(part, c.read() + notches * one);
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
      const fine = part === 'altimeterKnob' || part === 'headingKnob' ? 12 : 2.4;
      return this.put(part, c.read() + (right + up) * fine);
    }
    return null;
  }

  says(part: ControlPart): { name: string; state: string } {
    const c = this.controls[part];
    return { name: c.name, state: c.says() };
  }
}
