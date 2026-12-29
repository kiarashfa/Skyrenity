import type { PanelFaces } from '../../render/cockpit/dials.ts';

const GREEN = '#3f9e4d';
const YELLOW = '#d8b02a';
const WHITE = '#e9e7dc';

/** Faces of the round instruments. Colored ranges and limits: pilot's operating handbook. */
export const CARDINAL_PANEL: PanelFaces = {
  airspeed: {
    scale: [
      [0, 0],
      [40, 34],
      [60, 78],
      [80, 124],
      [100, 170],
      [120, 212],
      [140, 250],
      [160, 285],
      [180, 317],
      [200, 345],
    ],
    major: 20,
    minor: 5,
    numbers: [40, 60, 80, 100, 120, 140, 160, 180, 200],
    arcs: [
      { from: 45, to: 90, color: WHITE, inset: 0.06, width: 0.045 },
      { from: 54, to: 138, color: GREEN, width: 0.055 },
      { from: 138, to: 167, color: YELLOW, width: 0.055 },
    ],
    limits: [167],
    words: [
      ['AIRSPEED', 0, -0.3, 0.085],
      ['KNOTS', 0, 0.36, 0.095],
    ],
  },
  climb: {
    scale: [
      [-2000, 98],
      [-1500, 138],
      [-1000, 190],
      [-500, 234],
      [0, 270],
      [500, 306],
      [1000, 350],
      [1500, 402],
      [2000, 442],
    ],
    major: 500,
    minor: 100,
    numbers: [-2000, -1500, -1000, -500, 0, 500, 1000, 1500, 2000],
    text: (v) => String(Math.abs(v) / 100),
    arcs: [],
    limits: [],
    words: [
      ['VERTICAL SPEED', 0.02, -0.22, 0.072],
      ['100 FEET PER MIN', 0.02, 0.24, 0.062],
      ['UP', -0.42, -0.16, 0.075],
      ['DN', -0.42, 0.16, 0.075],
    ],
  },
  manifold: {
    scale: [
      [10, -140],
      [35, 140],
    ],
    major: 5,
    minor: 1,
    numbers: [10, 15, 20, 25, 30, 35],
    arcs: [{ from: 15, to: 24, color: GREEN }],
    limits: [],
    words: [
      ['MANIFOLD', 0, -0.3, 0.09],
      ['PRESSURE', 0, 0.3, 0.09],
      ['IN. HG', 0, 0.8, 0.085],
    ],
  },
  rpm: {
    scale: [
      [0, -125],
      [3500, 125],
    ],
    major: 500,
    minor: 100,
    numbers: [0, 500, 1000, 1500, 2000, 2500, 3000, 3500],
    text: (v) => String(v / 100),
    arcs: [{ from: 2100, to: 2700, color: GREEN }],
    limits: [2700],
    words: [
      ['RPM', 0, -0.3, 0.12],
      ['HUNDREDS', 0, 0.3, 0.075],
      ['177.0 HOURS', 0, 0.68, 0.1],
    ],
  },
  suction: {
    scale: [
      [3, -120],
      [7, 120],
    ],
    major: 1,
    minor: 0.2,
    numbers: [3, 4, 5, 6, 7],
    size: 0.26,
    arcs: [{ from: 4.6, to: 5.4, color: GREEN, width: 0.09 }],
    limits: [],
    words: [['SUCTION', 0, 0.72, 0.17]],
  },
  fuelPressure: {
    scale: [
      [0, -120],
      [10, 120],
    ],
    major: 2,
    minor: 1,
    numbers: [0, 2, 4, 6, 8, 10],
    size: 0.24,
    arcs: [{ from: 2, to: 8, color: GREEN, width: 0.09 }],
    limits: [2, 8],
    words: [
      ['FUEL', 0, 0.5, 0.17],
      ['PSI', 0, 0.76, 0.17],
    ],
  },
  mixture: {
    scale: [
      [0, -120],
      [1, 120],
    ],
    major: 0.25,
    minor: 0.05,
    numbers: [],
    arcs: [],
    limits: [],
    words: [
      ['EGT', 0, -0.35, 0.17],
      ['25 F PER DIV.', 0, 0.45, 0.105],
    ],
  },
};
