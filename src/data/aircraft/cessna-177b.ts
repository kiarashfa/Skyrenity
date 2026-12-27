import type { AircraftData, SectionData } from '../../sim/flight/aircraft.ts';
import { DEG, type Vec3 } from '../../sim/math/geo.ts';

/*
 * Cessna 177B Cardinal, 1977. For simulation only, not for real flying.
 *
 * Sizes, weights, arms and limits: pilot's operating handbook D1084-13. Control areas and angles:
 * NASA CR-2337, a flight test of this type. Wing angles: service manual of the 177RG. Lengths that
 * no table states are measured in the three-view drawing. Estimated: moments of inertia, wing
 * sections, blade shape, springs and dampers of the landing gear.
 */

const INCH = 0.0254;
const LB = 0.45359237;

/** Handbook station (inches behind the datum), inches right and inches above the propeller axis. */
const at = (station: number, right: number, above: number): Vec3 => ({
  x: -station * INCH,
  y: right * INCH,
  z: -above * INCH,
});

const wingSection: SectionData = {
  liftSlope: 6.0,
  zeroLift: -2.1 * DEG,
  clMax: 1.6,
  clMin: 1.0,
  softness: 0.025,
  cd0: 0.0085,
  // Includes what the joints of wing, body and tail cost as lift grows (flight test: e = 0.564).
  cdLift: 0.038,
  cm0: -0.048,
};

const tailSection: SectionData = {
  liftSlope: 6.0,
  zeroLift: 0,
  clMax: 1.3,
  clMin: 1.3,
  softness: 0.025,
  cd0: 0.0095,
  cdLift: 0.008,
  cm0: 0,
};

// A lifting line overrates a surface as short as this fin, so its section is given less lift.
const finSection: SectionData = { ...tailSection, liftSlope: 5.0 };

export const cessna177b: AircraftData = {
  id: 'cessna-177b',
  name: 'Cessna 177B Cardinal',
  mass: {
    emptyKg: 1560 * LB,
    emptyAt: at(103.6, 0, 4),
    inertia: { xx: 1150, yy: 1500, zz: 2450, xz: 60 },
    maxKg: 2500 * LB,
    places: {
      pilot: { at: at(93, -10, -4), maxKg: 130 },
      copilot: { at: at(93, 10, -4), maxKg: 130 },
      rearLeft: { at: at(134, -10, -4), maxKg: 120 },
      rearRight: { at: at(134, 10, -4), maxKg: 120 },
      baggage: { at: at(162, 0, -4), maxKg: 120 * LB },
      fuelLeft: { at: at(112, -65, 23), maxKg: 24.5 * 6 * LB },
      fuelRight: { at: at(112, 65, 23), maxKg: 24.5 * 6 * LB },
    },
  },
  meanChord: { length: 1.518, frontX: -99.9 * INCH },
  wing: {
    root: at(117.4, 0, 23.6),
    halfSpan: 5.385,
    rootChord: 1.775,
    tipChord: 1.227,
    sweepBack: -0.137,
    dihedral: 1.5 * DEG,
    mirrored: true,
    endPlate: 0,
    rootIncidence: 4.12 * DEG,
    tipIncidence: 0.72 * DEG,
    rootSection: wingSection,
    tipSection: wingSection,
    flaps: [
      { control: 'flaps', from: 0.11, to: 0.655, alpha: 0.4, clMax: 2.1, cm: -0.36, cd: 0.055 },
      { control: 'aileron', from: 0.655, to: 0.97, alpha: 0.38, clMax: 0.6, cm: -0.35, cd: 0.08 },
    ],
    strips: 12,
    flowShare: 1,
  },
  tailplane: {
    root: at(289.5, 0, -3),
    halfSpan: 1.803,
    rootChord: 0.902,
    tipChord: 0.902,
    sweepBack: 0,
    dihedral: 0,
    mirrored: true,
    endPlate: 0,
    // Zero of the angle scale against the body, from the trim angles of the flight test.
    rootIncidence: 3.8 * DEG,
    tipIncidence: 3.8 * DEG,
    rootSection: tailSection,
    tipSection: tailSection,
    flaps: [],
    strips: 4,
    flowShare: 0.9,
    allMoving: { up: 20 * DEG, down: 5 * DEG },
  },
  fin: {
    root: at(266.3, 0, 6.9),
    halfSpan: 1.458,
    rootChord: 1.544,
    tipChord: 0.853,
    sweepBack: 1.039,
    dihedral: 90 * DEG,
    mirrored: false,
    endPlate: 0.5,
    rootIncidence: 0,
    tipIncidence: 0,
    rootSection: finSection,
    tipSection: finSection,
    flaps: [{ control: 'rudder', from: 0, to: 1, alpha: 0.55, clMax: 0.8, cm: -0.5, cd: 0.11 }],
    strips: 5,
    flowShare: 0.82,
  },
  body: {
    stations: [
      { x: -24 * INCH, z: 0.13, width: 0.84, height: 0.69 },
      { x: -60 * INCH, z: 0.18, width: 1.12, height: 0.94 },
      { x: -95 * INCH, z: 0, width: 1.18, height: 1.32 },
      { x: -130 * INCH, z: -0.05, width: 1.17, height: 1.32 },
      { x: -165 * INCH, z: 0.02, width: 1.1, height: 1.0 },
      { x: -200 * INCH, z: 0.06, width: 0.8, height: 0.66 },
      { x: -250 * INCH, z: 0.03, width: 0.42, height: 0.5 },
      { x: -300 * INCH, z: 0.02, width: 0.12, height: 0.3 },
    ],
    crossDrag: 0.6,
    dragArea: 0.21,
    dragAt: at(110, 0, -10),
    dragInStream: 0.8,
    cowlFlapArea: 0.015,
  },
  controls: {
    aileronUp: 20 * DEG,
    aileronDown: 15 * DEG,
    rudder: 24 * DEG,
    elevatorUp: 0,
    elevatorDown: 0,
    // Estimated: what level flight at 107 knots needs in this model.
    rig: { aileron: 0.18 * DEG, rudder: 0.95 * DEG },
    trim: [-13 * DEG, 2 * DEG],
    flapsMax: 30 * DEG,
    flapRate: 4.3 * DEG,
  },
  engine: {
    // Lycoming O-360-A1F6D. Fitted to 91 points of the cruise tables, within 1% on average.
    ratedPowerW: 180 * 745.7,
    ratedRpm: 2700,
    power: { intake: 0.04539, outside: -0.0154, constant: 0.45821, speed: -0.3271 },
    cleanBurn: [7, 16],
    throttleIdle: 0.092,
    throttleFull: 1.6,
    ram: 0.7,
    fuelFull: (13.2 * 6 * LB) / 3600,
    fuelIdle: (1.2 * 6 * LB) / 3600,
  },
  propeller: {
    // McCauley B2D34C211/82PCA-6.
    blades: 2,
    diameter: 76 * INCH,
    hub: at(21, 0, 0),
    inertia: 2.6,
    chords: [0.153, 0.171, 0.177, 0.167, 0.142, 0.094],
    angleRadius: 30 * INCH,
    designAngle: 19.8 * DEG,
    section: { liftSlope: 5.9, zeroLift: -4 * DEG, clMax: 1.35, cd0: 0.02, cdLift: 0.028 },
    dragRiseMach: 0.79,
    pitch: {
      kind: 'constantSpeed',
      low: 12.1 * DEG,
      high: 26 * DEG,
      minRpm: 1800,
      maxRpm: 2700,
    },
  },
  // The main legs are plain steel springs that give back most of a blow; the nose leg has a damper.
  wheels: [
    {
      name: 'nose',
      at: { x: -47.2 * INCH, y: 0, z: 1.26 },
      stiffness: 22000,
      damping: 2000,
      travel: 0.14,
      steer: 15 * DEG,
      castering: false,
      brake: null,
    },
    {
      name: 'left',
      at: { x: -123.5 * INCH, y: -1.264, z: 1.27 },
      stiffness: 46000,
      damping: 800,
      travel: 0.25,
      steer: 0,
      castering: false,
      brake: 'left',
    },
    {
      name: 'right',
      at: { x: -123.5 * INCH, y: 1.264, z: 1.27 },
      stiffness: 46000,
      damping: 800,
      travel: 0.25,
      steer: 0,
      castering: false,
      brake: 'right',
    },
  ],
  eye: at(102, -10.2, 15.75),
  strikePoints: [
    { name: 'propeller', at: { x: -21 * INCH, y: 0, z: 0.965 } },
    { name: 'nose', at: { x: -30 * INCH, y: 0, z: 0.55 } },
    { name: 'tail', at: { x: -277 * INCH, y: 0, z: 0.3 } },
    { name: 'left wing', at: { x: -112 * INCH, y: -5.4, z: -0.72 } },
    { name: 'right wing', at: { x: -112 * INCH, y: 5.4, z: -0.72 } },
    { name: 'fin', at: { x: -310 * INCH, y: 0, z: -1.63 } },
  ],
  neverExceed: 161 * 0.514444,
  airspeed: [
    [40, 44],
    [60, 63],
    [80, 81],
    [100, 99],
    [120, 118],
    [140, 136],
    [160, 154],
  ],
};
