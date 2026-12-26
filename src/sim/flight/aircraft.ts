import type { Vec3 } from '../math/geo.ts';

/*
 * Everything the flight model knows about one aircraft. All positions are meters from a datum of
 * the aircraft's own: x forward, y right, z down. Angles are radians unless the name says so.
 */

/** A wing section. Coefficients per radian. */
export interface SectionData {
  liftSlope: number;
  zeroLift: number;
  clMax: number;
  /** Highest lift upside down, as a positive number. */
  clMin: number;
  /** Width of the change from attached to separated flow. Larger means a gentler stall. */
  softness: number;
  cd0: number;
  /** Drag that grows with the square of lift. */
  cdLift: number;
  cm0: number;
}

/** A hinged or sliding part of a surface, between two fractions of the half span. */
export interface FlapData {
  control: 'aileron' | 'flaps' | 'rudder' | 'elevator';
  from: number;
  to: number;
  /** Change of the zero-lift angle, of the highest lift, and of the moment, per radian. */
  alpha: number;
  clMax: number;
  cm: number;
  /** Extra section drag at one radian; it grows with the square of the angle. */
  cd: number;
}

export interface SurfaceData {
  /** Quarter-chord point at the root (for a mirrored surface: in the middle). */
  root: Vec3;
  halfSpan: number;
  rootChord: number;
  tipChord: number;
  /** How far the quarter-chord line moves back from root to tip. */
  sweepBack: number;
  /** Angle of the span above the horizontal: small for wings, 90 degrees for a fin. */
  dihedral: number;
  /** Both sides (wing, tailplane) or one side only (fin). */
  mirrored: boolean;
  /** For a one-sided surface: how well the body at its root acts as an end plate, 0 to 1. */
  endPlate: number;
  rootIncidence: number;
  tipIncidence: number;
  rootSection: SectionData;
  tipSection: SectionData;
  flaps: FlapData[];
  /** Strips on each side. */
  strips: number;
  /** Share of the free airflow that arrives behind wing and body. */
  flowShare: number;
}

export interface BodyStation {
  x: number;
  z: number;
  width: number;
  height: number;
}

export interface WheelData {
  name: string;
  /** Lowest point of the tire with the leg fully extended. */
  at: Vec3;
  stiffness: number;
  damping: number;
  travel: number;
  /** Largest steering angle with full pedal; 0 for a fixed wheel. */
  steer: number;
  /** Turns by itself into the direction of travel. */
  castering: boolean;
  /** Share of the brake force, by pedal. */
  brake: 'left' | 'right' | null;
}

export interface EngineData {
  ratedPowerW: number;
  ratedRpm: number;
  /**
   * Share of rated power = x * (a * intake + b * outside + c + d * x), with pressures in inches
   * of mercury and x = rpm / rated rpm, corrected for air temperature.
   */
  power: { intake: number; outside: number; constant: number; speed: number };
  /** Intake pressures between which a nearly closed throttle starts to burn cleanly, inHg. */
  cleanBurn: [number, number];
  /** Opening of the throttle at idle and full, relative to the engine's appetite for air. */
  throttleIdle: number;
  throttleFull: number;
  /** Share of the pressure of the oncoming air that reaches the intake. */
  ram: number;
  /** Fuel flow in kg/s at rated power, and the least that keeps the engine running. */
  fuelFull: number;
  fuelIdle: number;
}

export interface PropellerData {
  blades: number;
  diameter: number;
  hub: Vec3;
  /** Rotating mass of blades, hub and crankshaft, kg m2. */
  inertia: number;
  /** Chord in meters at equal steps from 20% to 100% of the radius. */
  chords: number[];
  /** Radius where the blade angle is stated. */
  angleRadius: number;
  /** Blade angle at which the blade is a clean screw: sets its twist. */
  designAngle: number;
  section: { liftSlope: number; zeroLift: number; clMax: number; cd0: number; cdLift: number };
  /** Mach number where the drag of the section starts to rise. */
  dragRiseMach: number;
  pitch:
    | { kind: 'fixed'; angle: number }
    | { kind: 'constantSpeed'; low: number; high: number; minRpm: number; maxRpm: number };
}

export interface AircraftData {
  id: string;
  name: string;
  mass: {
    emptyKg: number;
    emptyAt: Vec3;
    /** Moments of inertia of the empty aircraft about its own center, kg m2. */
    inertia: { xx: number; yy: number; zz: number; xz: number };
    maxKg: number;
    /** Places for people, bags and fuel. */
    places: Record<string, { at: Vec3; maxKg: number }>;
  };
  /** Mean chord and its front edge, for quoting the balance as a percentage. */
  meanChord: { length: number; frontX: number };
  wing: SurfaceData;
  tailplane: SurfaceData & { allMoving: { up: number; down: number } | null };
  fin: SurfaceData;
  body: {
    stations: BodyStation[];
    /** Drag of a long body across the flow, per area. */
    crossDrag: number;
    /** Drag area straight ahead of everything that is not a lifting surface, and its place. */
    dragArea: number;
    dragAt: Vec3;
    /** Share of that area that lies in the slipstream of the propeller. */
    dragInStream: number;
    /** Extra drag area with cowl flaps open. */
    cowlFlapArea: number;
  };
  controls: {
    aileronUp: number;
    aileronDown: number;
    rudder: number;
    /** Hinged elevator travel, when the tailplane itself does not move. */
    elevatorUp: number;
    elevatorDown: number;
    /** Small fixed angles, bent into tabs so that cruise needs no hands: right roll, right yaw. */
    rig: { aileron: number; rudder: number };
    /** Range of the trim, as tailplane or elevator angle. */
    trim: [number, number];
    flapsMax: number;
    /** Flap travel per second. */
    flapRate: number;
  };
  engine: EngineData | null;
  propeller: PropellerData | null;
  wheels: WheelData[];
  /** Where the pilot's eyes are. */
  eye: Vec3;
  /** Places that should never touch the ground. */
  strikePoints: { name: string; at: Vec3 }[];
  /** Never faster than this, calibrated, m/s. */
  neverExceed: number;
  /** Pairs of indicated and calibrated airspeed in knots, flaps up. */
  airspeed: [number, number][];
}

export interface LoadItem {
  kg: number;
  at: Vec3;
}

/** What the pilot, an autopilot or a test does. */
export interface Controls {
  /** -1 to 1: pull is positive, right is positive. */
  pitch: number;
  roll: number;
  yaw: number;
  /** -1 (nose down) to 1 (nose up). */
  trim: number;
  throttle: number;
  /** Propeller lever: 1 is full forward. */
  propeller: number;
  /** 0 to 1. */
  flaps: number;
  cowlFlaps: number;
  brakeLeft: number;
  brakeRight: number;
  ignition: boolean;
}

export const neutralControls = (): Controls => ({
  pitch: 0,
  roll: 0,
  yaw: 0,
  trim: 0,
  throttle: 0,
  propeller: 1,
  flaps: 0,
  cowlFlaps: 0,
  brakeLeft: 0,
  brakeRight: 0,
  ignition: true,
});
