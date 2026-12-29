/** A drawing of 560 x 340: from the side, or from above. Everything in it is a few numbers. */
export interface Sketch {
  view: 'side' | 'top';
  /** Runway: from the side its two ends, from above its middle, length, width and direction. */
  runway: readonly number[];
  /** The way of the aircraft, as an SVG path, and a way that should not be flown. */
  way: string;
  wrong?: string;
  /** Aircraft on it: place, and angle of the nose, degrees; from above clockwise from the right. */
  craft: readonly (readonly [x: number, y: number, turn: number])[];
  /** Numbers of the steps, each on a thin line to the place it is about. */
  marks?: readonly (readonly [x: number, y: number, toX: number, toY: number])[];
  words?: readonly (readonly [x: number, y: number, text: string, soft?: boolean])[];
  /** Arrows, for wind and heights. */
  arrows?: readonly (readonly [x1: number, y1: number, x2: number, y2: number])[];
}

export interface Drawing {
  sketch: Sketch;
  /** One for each number. */
  steps: readonly string[];
  /** What is new, each with a drawing of its own. */
  ideas?: readonly { name: string; text: string; sketch: Sketch }[];
}

const GROUND = 280;
const FLARE: Sketch = {
  view: 'side',
  runway: [170, 560],
  way: `M20 128L262 232Q318 256 372 ${GROUND - 17}L520 ${GROUND - 17}`,
  wrong: `M262 232L372 ${GROUND - 4}`,
  craft: [
    [90, 158, 3],
    [300, 247, -3],
    [440, GROUND - 17, -7],
  ],
  words: [
    [262, 176, 'Nose up, power away'],
    [372, 226, 'It settles by itself', true],
    [286, 318, 'Without it: a hard landing', true],
  ],
  arrows: [
    [250, 186, 250, GROUND - 2],
    [250, GROUND - 2, 250, 186],
  ],
};

/** Drawings of the lessons that end on a runway. */
export const DRAWINGS: Readonly<Record<string, Drawing>> = {
  touch: {
    sketch: {
      view: 'side',
      runway: [250, 560],
      way: `M30 62L330 236Q376 258 420 ${GROUND - 17}L530 ${GROUND - 17}`,
      craft: [
        [58, 78, 4],
        [252, 191, 3],
        [505, GROUND - 17, 0],
      ],
      marks: [
        [252, 120, 252, 176],
        [352, 176, 344, 238],
        [492, 196, 500, 246],
        [100, 34, 70, 66],
      ],
      words: [[320, 312, 'Half Moon Bay', true]],
    },
    steps: [
      'Twenty seconds before the wheels touch. You have the nose, the co-pilot has the power.',
      'The same again, and now you take the power away as well.',
      'Once more, and on until you stand: brake, and steer.',
      'From farther out and beside the runway. First to the middle, then as before.',
    ],
    ideas: [
      {
        name: 'The flare',
        text: 'At about 15 feet, the height of a small house, you take the power away and raise the nose a little. The aircraft stops sinking so fast and settles on its main wheels. Pilots call that the flare.',
        sketch: { ...FLARE, words: [...FLARE.words!, [206, 240, '15 ft']] },
      },
    ],
  },
  landing: {
    sketch: {
      view: 'side',
      runway: [300, 560],
      way: `M24 40L384 240Q420 258 456 ${GROUND - 17}L536 ${GROUND - 17}`,
      craft: [
        [70, 66, 4],
        [400, 248, -4],
        [520, GROUND - 17, 0],
      ],
      marks: [
        [142, 34, 128, 94],
        [262, 104, 254, 164],
        [396, 172, 390, 232],
        [508, 194, 516, 244],
      ],
    },
    steps: [
      'Two miles out. All is set, so leave it alone, and look at the runway.',
      'Keep about 70 knots with small changes of the power.',
      'At 15 ft: power away, nose just above the horizon.',
      'Brake, and stay in the middle.',
    ],
  },
  pattern: {
    sketch: {
      view: 'top',
      runway: [290, 250, 190, 16, 0],
      way: 'M210 250L470 250Q500 250 500 220L500 120Q500 90 470 90L110 90Q80 90 80 120L80 220Q80 250 110 250L196 250',
      craft: [
        [300, 250, 0],
        [290, 90, 180],
        [80, 170, 90],
      ],
      marks: [
        [430, 300, 420, 256],
        [534, 170, 506, 170],
        [220, 44, 226, 84],
        [34, 176, 62, 172],
        [140, 304, 146, 256],
      ],
      words: [
        [364, 284, 'Runway', true],
        [404, 76, '1,000 ft high', true],
      ],
    },
    steps: [
      'Take off, and climb straight ahead.',
      'Turn left, still climbing.',
      'Fly back beside the runway, at the same height. Power back, first flaps.',
      'Turn toward it, and let it come down.',
      'The last turn, then land.',
    ],
  },
  around: {
    sketch: {
      view: 'side',
      runway: [250, 560],
      way: 'M24 82L250 216Q300 246 348 214L530 82',
      wrong: `M282 232L372 ${GROUND - 6}`,
      craft: [
        [90, 121, 4],
        [294, 233, -6],
        [470, 125, -12],
      ],
      marks: [
        [168, 104, 160, 158],
        [282, 156, 290, 214],
        [382, 124, 392, 176],
        [530, 176, 508, 106],
      ],
    },
    steps: [
      'An approach like any other.',
      'You do not like it: full power, at once.',
      'Now raise the nose, and climb.',
      'Flaps in, step by step, when it climbs well.',
    ],
  },
  cross: {
    sketch: {
      view: 'top',
      runway: [430, 170, 220, 28, 0],
      way: 'M20 170L536 170',
      craft: [
        [100, 170, -14],
        [260, 170, -14],
        [392, 170, 0],
      ],
      marks: [
        [120, 246, 106, 190],
        [262, 246, 262, 190],
        [388, 246, 392, 192],
        [500, 246, 500, 178],
      ],
      words: [
        [200, 40, 'Wind'],
        [470, 130, 'Runway', true],
      ],
      arrows: [
        [170, 54, 170, 122],
        [200, 54, 200, 122],
        [230, 54, 230, 122],
      ],
    },
    steps: [
      'Turn the nose a little into the wind, until the runway stays where it is.',
      'It flies sideways down the line. That is right.',
      'Just before the touch, bring the nose around with the pedal.',
      'Keep it straight while it rolls.',
    ],
    ideas: [
      {
        name: 'The crab',
        text: 'Wind from the side carries the aircraft away. With the nose a little into it, wind and flight add up to the way you want. Wheels do not like to roll sideways, so the nose has to come around at the very end.',
        sketch: {
          view: 'top',
          runway: [500, 190, 100, 30, 0],
          way: 'M60 190L440 190',
          wrong: 'M60 190L400 292',
          craft: [
            [130, 190, -14],
            [340, 190, -14],
          ],
          arrows: [
            [220, 60, 220, 140],
            [250, 60, 250, 140],
          ],
          words: [
            [236, 44, 'Wind'],
            [210, 312, 'Nose at the runway: it drifts away', true],
          ],
        },
      },
    ],
  },
  short: {
    sketch: {
      view: 'side',
      runway: [290, 500],
      way: `M30 40L318 236Q340 256 362 ${GROUND - 17}L448 ${GROUND - 17}`,
      wrong: `M30 82L318 246Q400 262 470 ${GROUND - 12}`,
      craft: [
        [78, 72, 5],
        [330, 246, -5],
        [440, GROUND - 17, 0],
      ],
      marks: [
        [140, 44, 126, 100],
        [236, 112, 226, 168],
        [336, 176, 334, 230],
        [440, 196, 440, 244],
      ],
      words: [[456, 314, 'Too fast: it floats', true]],
    },
    steps: [
      'All the flaps, two miles out.',
      '65 knots, and no more. Every knot too much is runway lost.',
      'Power away over the first stripes, and let it touch.',
      'Brake hard until you stand.',
    ],
  },
};
