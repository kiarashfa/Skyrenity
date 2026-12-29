import type { ControlPart } from '../../render/cockpit/controls.ts';
import type { Readings } from '../../sim/systems/instruments.ts';
import type { PanelState } from '../../sim/systems/panel.ts';

/** What a checklist can look at. */
export interface CheckState {
  panel: Readonly<PanelState>;
  read: Readonly<Readings>;
  /** Levers as they stand, 0 to 1; trim from -1 to 1. */
  levers: { throttle: number; propeller: number; cowlFlaps: number; flaps: number; trim: number };
  running: boolean;
  /** Enough fuel is primed for a cold engine. */
  primed: boolean;
  onGround: boolean;
  brake: boolean;
  /** Difference between the altimeter's window and the pressure outside, inches of mercury. */
  settingOff: number;
  /** Difference between heading indicator and compass, degrees. */
  headingOff: number;
  autopilot: boolean;
  /** The high voltage light is on. */
  warning: boolean;
}

export interface CheckItem {
  what: string;
  want: string;
  /** The control that belongs to it. */
  part?: ControlPart;
  done(s: CheckState): boolean;
  /** Once done it stays done: a test, or a moment of the flight. */
  once?: boolean;
  /** Steps that have to be seen one after the other before `done` counts. */
  first?: ((s: CheckState) => boolean)[];
  /** Left out while the co-pilot works the levers of the engine. */
  byHand?: boolean;
}

export interface Checklist {
  name: string;
  /** For trouble; these stand behind all others. */
  emergency?: boolean;
  items: CheckItem[];
}

const allOff = ({ panel: p }: CheckState) =>
  !(p.navLights || p.beacon || p.strobes || p.taxiLight || p.landingLight || p.pitotHeat) &&
  !p.fuelPump;
const rich = ({ panel }: CheckState) => panel.mixture > 0.7;
const bothOn: CheckItem = {
  what: 'Fuel selector',
  want: 'both on',
  part: 'fuelSelector',
  done: (s) => s.panel.selector === 'both',
};
const cold: CheckItem = {
  what: 'Carburetor heat',
  want: 'cold, pushed in',
  part: 'carbHeat',
  done: (s) => s.panel.carbHeat < 0.05,
};
const highRpm: CheckItem = {
  what: 'Propeller',
  want: 'high rpm, pushed in',
  part: 'propeller',
  done: (s) => s.levers.propeller > 0.95,
};
const mixtureRich: CheckItem = {
  what: 'Mixture',
  want: 'rich, pushed in',
  part: 'mixtureLever',
  done: rich,
};
const cowl = (open: boolean): CheckItem => ({
  what: 'Cowl flaps',
  want: open ? 'open' : 'closed',
  part: 'cowlLever',
  done: (s) => s.levers.cowlFlaps > 0.5 === open,
});
const flapsUp: CheckItem = {
  what: 'Wing flaps',
  want: 'up',
  part: 'flapLever',
  done: (s) => s.levers.flaps < 0.05,
};
const brakesSet: CheckItem = {
  what: 'Parking brake',
  want: 'set',
  part: 'parkingBrake',
  done: (s) => s.panel.parkingBrake,
};

const speed = (want: string, from: number, to: number): CheckItem => ({
  what: 'Speed',
  want,
  done: (s) => s.read.airspeedKt > from && s.read.airspeedKt < to,
});
const master = (on: boolean): CheckItem => ({
  what: 'Master switch, both halves',
  want: on ? 'on' : 'off',
  part: 'battery',
  done: (s) => s.panel.battery === on && s.panel.alternator === on,
});
const heatOn: CheckItem = {
  what: 'Carburetor heat',
  want: 'on, pulled out',
  part: 'carbHeat',
  done: (s) => s.panel.carbHeat > 0.8,
};

/** Emergency procedures of the same handbook, section 3, as far as this simulator has them. */
const EMERGENCIES: readonly Checklist[] = [
  {
    name: 'Engine stops in flight',
    emergency: true,
    items: [
      speed('75 knots', 69, 82),
      heatOn,
      bothOn,
      {
        what: 'Fuel shutoff',
        want: 'on, pushed in',
        part: 'fuelShutoff',
        done: (s) => s.panel.fuelOpen,
      },
      mixtureRich,
      {
        what: 'Fuel pump',
        want: 'on, off again if pressure stays',
        part: 'fuelPump',
        once: true,
        done: (s) => s.panel.fuelPump,
      },
      {
        what: 'Ignition',
        want: 'both, or start if the propeller stands',
        part: 'ignition',
        done: (s) => s.panel.magnetos === 'both' && s.running,
      },
    ],
  },
  {
    name: 'Landing without power',
    emergency: true,
    items: [
      speed('75 knots, 65 with flaps', 60, 82),
      {
        what: 'Mixture',
        want: 'idle cut-off, pulled out',
        part: 'mixtureLever',
        done: (s) => s.panel.mixture < 0.03,
      },
      {
        what: 'Fuel shutoff',
        want: 'off, pulled out',
        part: 'fuelShutoff',
        done: (s) => !s.panel.fuelOpen,
      },
      {
        what: 'Ignition',
        want: 'off',
        part: 'ignition',
        done: (s) => s.panel.magnetos === 'off',
      },
      {
        what: 'Wing flaps',
        want: '30° when the field is reached',
        part: 'flapLever',
        done: (s) => s.levers.flaps > 0.95,
      },
      master(false),
    ],
  },
  {
    name: 'Engine runs rough',
    emergency: true,
    items: [
      { ...heatOn, once: true },
      mixtureRich,
      {
        what: 'Ignition',
        want: 'try right, then left',
        part: 'ignition',
        once: true,
        first: [(s) => s.panel.magnetos === 'right'],
        done: (s) => s.panel.magnetos === 'left',
      },
      {
        what: 'Ignition',
        want: 'where it runs best',
        part: 'ignition',
        done: (s) => s.panel.magnetos !== 'off' && s.running,
      },
    ],
  },
  {
    name: 'High voltage light',
    emergency: true,
    items: [
      { ...master(false), once: true },
      master(true),
      {
        what: 'Light',
        want: 'out; if it comes back, land soon',
        done: (s) => s.panel.battery && !s.warning,
      },
    ],
  },
  {
    name: 'Ammeter shows a discharge',
    emergency: true,
    items: [
      {
        what: 'Master switch, alternator half',
        want: 'off',
        part: 'alternator',
        done: (s) => !s.panel.alternator,
      },
      { what: 'Lights, pitot heat, fuel pump', want: 'off if not needed', done: allOff },
    ],
  },
  {
    name: 'Altimeter stands still',
    emergency: true,
    items: [
      {
        what: 'Alternate static source',
        want: 'on, pulled out',
        part: 'alternateStatic',
        done: (s) => s.panel.alternateStatic,
      },
    ],
  },
];

/**
 * Normal procedures of the 1977 handbook, section 4, in short words and without what this cabin does
 * not have. For simulation only, not for real flying.
 */
export const CARDINAL_CHECKLISTS: readonly Checklist[] = [
  {
    name: 'Before starting the engine',
    items: [
      bothOn,
      {
        what: 'Fuel shutoff',
        want: 'on, pushed in',
        part: 'fuelShutoff',
        done: (s) => s.panel.fuelOpen,
      },
      { what: 'Lights, pitot heat, fuel pump', want: 'off', done: allOff },
      brakesSet,
      cowl(true),
    ],
  },
  {
    name: 'Starting the engine',
    items: [
      mixtureRich,
      highRpm,
      cold,
      {
        what: 'Master switch, both halves',
        want: 'on',
        part: 'battery',
        done: (s) => s.panel.battery && s.panel.alternator,
      },
      {
        what: 'Primer',
        want: '1 to 6 strokes, none when warm',
        part: 'primer',
        done: (s) => s.primed || s.running,
        once: true,
      },
      {
        what: 'Throttle',
        want: 'open half an inch',
        part: 'throttle',
        done: (s) => (s.levers.throttle > 0.04 && s.levers.throttle < 0.4) || s.running,
        once: true,
      },
      {
        what: 'Ignition',
        want: 'start, let go when it runs',
        part: 'ignition',
        done: (s) => s.running && !s.panel.starter,
      },
      { what: 'Oil pressure', want: 'rises above 25 psi', done: (s) => s.read.oilPsi > 25 },
    ],
  },
  {
    name: 'Before takeoff',
    items: [
      brakesSet,
      {
        what: 'Altimeter',
        want: 'set',
        part: 'altimeterKnob',
        done: (s) => Math.abs(s.settingOff) < 0.035,
      },
      {
        what: 'Heading indicator',
        want: 'set by the compass',
        part: 'headingKnob',
        done: (s) => Math.abs(s.headingOff) < 4,
      },
      { what: 'Autopilot', want: 'off', part: 'pilotOn', done: (s) => !s.autopilot },
      bothOn,
      mixtureRich,
      {
        what: 'Fuel pump',
        want: 'test, then off',
        part: 'fuelPump',
        once: true,
        first: [(s) => s.panel.fuelPump && s.read.fuelPsi > 2],
        done: (s) => !s.panel.fuelPump,
      },
      {
        what: 'Trim',
        want: 'takeoff',
        part: 'trimWheel',
        done: (s) => Math.abs(s.levers.trim) < 0.2,
      },
      {
        what: 'Throttle',
        want: '1,800 rpm',
        part: 'throttle',
        once: true,
        done: (s) => s.read.rpm > 1700,
      },
      {
        what: 'Magnetos',
        want: 'right, left, both',
        part: 'ignition',
        once: true,
        first: [(s) => s.panel.magnetos === 'right', (s) => s.panel.magnetos === 'left'],
        done: (s) => s.panel.magnetos === 'both',
      },
      {
        what: 'Propeller',
        want: 'pull once, then high rpm',
        part: 'propeller',
        once: true,
        byHand: true,
        first: [(s) => s.levers.propeller < 0.5],
        done: (s) => s.levers.propeller > 0.95,
      },
      {
        what: 'Carburetor heat',
        want: 'test, then cold',
        part: 'carbHeat',
        once: true,
        first: [(s) => s.panel.carbHeat > 0.8],
        done: (s) => s.panel.carbHeat < 0.05,
      },
      {
        what: 'Suction and ammeter',
        want: 'in the green, charging',
        once: true,
        done: (s) => s.read.suctionInHg > 4.5 && s.read.amps > -1,
      },
      { what: 'Beacon', want: 'on', part: 'beacon', done: (s) => s.panel.beacon },
      {
        what: 'Parking brake',
        want: 'release when ready',
        part: 'parkingBrake',
        once: true,
        first: [(s) => s.panel.parkingBrake],
        done: (s) => !s.panel.parkingBrake,
      },
    ],
  },
  {
    name: 'Takeoff',
    items: [
      {
        what: 'Wing flaps',
        want: 'up or 10°',
        part: 'flapLever',
        once: true,
        done: (s) => s.onGround && s.levers.flaps < 0.4,
      },
      { ...cold, once: true },
      {
        what: 'Power',
        want: 'full throttle, 2,700 rpm',
        part: 'throttle',
        once: true,
        done: (s) => s.levers.throttle > 0.97 && s.read.rpm > 2450,
      },
      {
        what: 'Nose wheel',
        want: 'lift at 50 knots',
        once: true,
        done: (s) => !s.onGround,
      },
      {
        what: 'Climb',
        want: '65 to 75 knots',
        once: true,
        done: (s) => !s.onGround && s.read.airspeedKt > 63 && s.read.climbFpm > 200,
      },
      { ...flapsUp, once: true, done: (s) => !s.onGround && s.levers.flaps < 0.05 },
    ],
  },
  {
    name: 'Climb',
    items: [
      {
        what: 'Speed',
        want: '75 to 85 knots',
        done: (s) => s.read.airspeedKt > 73 && s.read.airspeedKt < 88,
      },
      {
        what: 'Power',
        want: '24 inches or full, 2,500 to 2,700 rpm',
        part: 'throttle',
        done: (s) => (s.read.manifoldInHg > 22.5 || s.levers.throttle > 0.95) && s.read.rpm > 2350,
      },
      mixtureRich,
      cowl(true),
    ],
  },
  {
    name: 'Cruise',
    items: [
      {
        what: 'Power',
        want: '15 to 24 inches, 2,100 to 2,700 rpm',
        part: 'throttle',
        done: (s) =>
          s.read.manifoldInHg > 14.5 &&
          s.read.manifoldInHg < 24.5 &&
          s.read.rpm > 2050 &&
          s.read.rpm < 2720,
      },
      {
        what: 'Mixture',
        want: 'lean',
        part: 'mixtureLever',
        done: (s) => s.panel.mixture < 0.93 && s.running,
      },
      cowl(false),
    ],
  },
  {
    name: 'Before landing',
    items: [
      bothOn,
      mixtureRich,
      {
        what: 'Carburetor heat',
        want: 'on before closing the throttle',
        part: 'carbHeat',
        done: (s) => s.panel.carbHeat > 0.8,
        once: true,
      },
      highRpm,
      {
        what: 'Wing flaps',
        want: '10° below 115 knots, more below 90',
        part: 'flapLever',
        done: (s) => s.levers.flaps > 0.3 && s.read.airspeedKt < (s.levers.flaps > 0.4 ? 90 : 115),
      },
      {
        what: 'Speed',
        want: '60 to 70 knots',
        done: (s) => s.read.airspeedKt > 57 && s.read.airspeedKt < 73,
      },
    ],
  },
  {
    name: 'After landing',
    items: [{ ...flapsUp, done: (s) => s.onGround && s.levers.flaps < 0.05 }, cold, cowl(true)],
  },
  {
    name: 'Securing the aircraft',
    items: [
      brakesSet,
      { what: 'Lights, pitot heat, fuel pump', want: 'off', done: allOff },
      {
        what: 'Mixture',
        want: 'idle cut-off, pulled out',
        part: 'mixtureLever',
        done: (s) => s.panel.mixture < 0.03,
      },
      {
        what: 'Ignition',
        want: 'off',
        part: 'ignition',
        done: (s) => s.panel.magnetos === 'off',
      },
      {
        what: 'Master switch, both halves',
        want: 'off',
        part: 'battery',
        done: (s) => !s.panel.battery && !s.panel.alternator,
      },
      {
        what: 'Fuel selector',
        want: 'right',
        part: 'fuelSelector',
        done: (s) => s.panel.selector === 'right',
      },
    ],
  },
  ...EMERGENCIES,
];
