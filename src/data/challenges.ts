import type { Challenge, ScorePart, TaskGate } from '../game/challenge.ts';
import type { Rule } from '../game/rules.ts';

/** Hours that the sun dial knows as well. */
const [MORNING, NOON, EVENING, SUNSET, NIGHT] = [14, 19.7, 26.2, 27.4, 29.25];

const more = (measure: string, value: number, holdSeconds?: number): Rule => ({
  ...{ measure, is: '>', value },
  ...(holdSeconds && { holdSeconds }),
});
const less = (measure: string, value: number, holdSeconds?: number): Rule => ({
  ...{ measure, is: '<', value },
  ...(holdSeconds && { holdSeconds }),
});
const within = (measure: string, a: number, b: number): Rule => ({
  ...{ measure, is: 'between', value: [a, b] },
});
const all = (...rules: Rule[]): Rule => ({ all: rules });
const any = (...rules: Rule[]): Rule => ({ any: rules });

/** Down and slow again. */
const LANDED = all(more('landed', 0), less('groundKt', 8));
const BESIDE = {
  when: all(more('landed', 0), less('onRunway', 1)),
  say: 'You came down beside the runway.',
};
const NOWHERE = {
  when: all(more('landed', 0), less('onAny', 1)),
  say: 'You are down in one piece, and that counts most. But no runway was under you.',
};
/** The points for the landing itself, as after every landing. */
const landing = (points: number, good = 92, bad = 35): ScorePart => ({
  ...{ name: 'Landing', of: { measure: 'points' }, good, bad, points, unit: 'points' },
});

const RINGS: TaskGate[] = [
  { lat: 37.797, lon: -122.512, heightFt: 1400 },
  { lat: 37.8078, lon: -122.4945, heightFt: 1250 },
  { lat: 37.8199, lon: -122.4783, heightFt: 1100 },
  { lat: 37.829, lon: -122.458, heightFt: 950 },
  { lat: 37.834, lon: -122.437, heightFt: 800 },
  { lat: 37.8395, lon: -122.418, heightFt: 750 },
  { lat: 37.852, lon: -122.4075, heightFt: 850 },
  { lat: 37.867, lon: -122.411, heightFt: 1000 },
  { lat: 37.8775, lon: -122.426, heightFt: 1100 },
  { lat: 37.875, lon: -122.446, heightFt: 1200 },
  { lat: 37.861, lon: -122.458, heightFt: 1000 },
  { lat: 37.845, lon: -122.464, heightFt: 800 },
].map((g) => ({ ...g, radius: 75 }));

const COAST: TaskGate[] = [
  { lat: 37.655, lon: -122.506 },
  { lat: 37.632, lon: -122.51 },
  { lat: 37.612, lon: -122.522 },
  { lat: 37.595, lon: -122.533 },
  { lat: 37.576, lon: -122.531 },
  { lat: 37.558, lon: -122.527 },
  { lat: 37.539, lon: -122.527 },
  { lat: 37.52, lon: -122.527 },
  { lat: 37.503, lon: -122.516 },
  { lat: 37.49, lon: -122.501 },
].map((g) => ({ ...g, heightFt: 350, radius: 60 }));

const SPOT: Challenge = {
  ...{ id: 'spot', name: 'On the spot', kind: 'Landing', minutes: 3 },
  text: 'A mark lies 1,000 feet behind the beginning of the runway. Put the wheels on it.',
  goals: ['Touch down close to the mark', 'Softly, and in the middle'],
  ...{ from: 'KLVK', runway: 'KLVK 25R', to: 'KLVK 25R', begin: { final: 3400 } },
  ...{ hour: MORNING, sky: 'clear' },
  sign: { past: 305, side: 0, aboveFt: 0, name: 'Mark' },
  read: ['speedKt', 'aglFt'],
  done: LANDED,
  lost: [BESIDE],
  score: [
    {
      name: 'From the mark',
      of: { measure: 'markFt', abs: true },
      ...{ good: 60, bad: 700, points: 60, unit: 'ft' },
    },
    landing(40),
  ],
  medals: [60, 78, 92],
  vary: {
    own: { windFrom: [230, 310], windKt: [2, 13], gustKt: [0, 4] },
    hours: [MORNING, NOON, EVENING],
  },
};

const SIDE: Challenge = {
  ...{ id: 'side', name: 'Wind from the ocean', kind: 'Crosswind', minutes: 3 },
  text: 'Seventeen knots across the runway of Half Moon Bay. Stay in the middle, and straighten the nose before the wheels touch.',
  goals: ['Touch down on the middle line', 'With the nose along the runway'],
  ...{ from: 'KHAF', runway: 'KHAF 30', to: 'KHAF 30', begin: { final: 3400 } },
  ...{ hour: NOON, sky: 'crosswind' },
  own: {
    ...{ low: 0.3, baseFt: 5000, windFrom: 230, windKt: 17, gustKt: 3 },
    ...{ aloftFrom: 230, aloftKt: 21, thermals: 0.2 },
  },
  read: ['speedKt', 'aglFt', 'sideFt'],
  done: LANDED,
  lost: [BESIDE],
  score: [
    {
      name: 'From the middle',
      of: { measure: 'touchSideFt', abs: true },
      ...{ good: 6, bad: 55, points: 30, unit: 'ft' },
    },
    {
      name: 'On the line all the way',
      of: { share: within('sideFt', -90, 90) },
      ...{ good: 95, bad: 40, points: 20, unit: '%' },
    },
    landing(50),
  ],
  medals: [55, 72, 88],
  vary: { own: { windKt: [12, 20], gustKt: [1, 6] }, hours: [NOON, EVENING] },
};

const SHORT: Challenge = {
  ...{ id: 'short', name: 'Short field at San Carlos', kind: 'Short field', minutes: 3 },
  text: 'The runway has 2,620 feet, and nine knots blow from the side. Every foot counts.',
  goals: ['Stand still as early as you can', 'Stay on the runway'],
  ...{ from: 'KSQL', runway: 'KSQL 30', to: 'KSQL 30', begin: { final: 3000 } },
  ...{ hour: EVENING, sky: 'fair' },
  own: {
    low: 0.35,
    baseFt: 4500,
    windFrom: 240,
    windKt: 9,
    gustKt: 2,
    aloftFrom: 250,
    aloftKt: 14,
  },
  read: ['speedKt', 'aglFt', 'pastFt'],
  done: all(more('landed', 0), less('groundKt', 2)),
  lost: [BESIDE],
  score: [
    {
      name: 'Runway used',
      of: { measure: 'pastFt' },
      ...{ good: 1150, bad: 2500, points: 60, unit: 'ft' },
    },
    landing(40),
  ],
  medals: [55, 72, 88],
  vary: { own: { windKt: [3, 13], windFrom: [230, 330] }, hours: [MORNING, NOON, EVENING] },
};

const LOW: Challenge = {
  ...{ id: 'low', name: 'Under a low ceiling', kind: 'Instruments', minutes: 8 },
  text: 'San Francisco in rain, clouds from 1,000 feet up. Two needles lead you to runway 28R.',
  goals: ['Keep both needles in the middle', 'Land out of the clouds'],
  ...{ from: 'KSFO', runway: 'KSFO 28R', to: 'KSFO 28R', view: 'inside' },
  begin: { at: { past: -13500, side: 0, aboveFt: 1900 }, course: 0, kt: 85 },
  ...{ hour: NOON, sky: 'rain' },
  own: {
    ...{ low: 1, baseFt: 1000, seeMi: 4, rain: 0.45, windFrom: 270, windKt: 12, gustKt: 3 },
    ...{ aloftFrom: 270, aloftKt: 18, thermals: 0, celsius: 11 },
  },
  read: ['needle', 'glide', 'speedKt', 'aglFt'],
  done: LANDED,
  lost: [
    BESIDE,
    {
      when: all(more('aglFt', 300), any(less('needle', -1.2, 8), more('needle', 1.2, 8))),
      say: 'The beam is lost. A real pilot climbs away here and begins anew.',
    },
  ],
  score: [
    {
      name: 'Left and right',
      of: { measure: 'needle', take: 'mean', abs: true },
      while: more('aglFt', 300),
      ...{ good: 0.1, bad: 0.7, points: 30, unit: 'dots' },
    },
    {
      name: 'Up and down',
      of: { measure: 'glide', take: 'mean', abs: true },
      while: all(more('aglFt', 300), less('aglFt', 1600)),
      ...{ good: 0.15, bad: 0.8, points: 30, unit: 'dots' },
    },
    landing(40),
  ],
  medals: [60, 75, 88],
  vary: {
    own: { rain: [0.2, 0.8], windKt: [5, 16], windFrom: [250, 310], seeMi: [3, 7] },
    hours: [MORNING, NOON, NIGHT],
  },
};

const FOG: Challenge = {
  ...{ id: 'fog', name: 'Before the fog', kind: 'Race', minutes: 12 },
  text: 'Fog comes in from the ocean. In twelve minutes nobody will see the runway of Half Moon Bay any more. You start at San Carlos, on the other side of the hills.',
  goals: ['Cross the hills above 1,800 feet', 'Land before the twelve minutes are over'],
  ...{ from: 'KSQL', runway: 'KSQL 30', to: 'KHAF 30', begin: 'runway' },
  ...{ hour: EVENING, sky: 'high' },
  sign: { past: 0, side: 0, aboveFt: 150, name: 'Half Moon Bay' },
  turns: { after: 540, sky: 'fog', say: 'The fog is coming in' },
  read: ['time', 'speedKt', 'heightFt'],
  done: LANDED,
  lost: [
    BESIDE,
    { when: more('time', 720), say: 'Twelve minutes are over, and the fog is there.' },
  ],
  score: [
    {
      name: 'Time',
      of: { measure: 'time' },
      ...{ good: 560, bad: 735, points: 50, unit: 's' },
    },
    landing(50),
  ],
  medals: [55, 74, 90],
  vary: { own: { windKt: [3, 12], windFrom: [280, 330] }, hours: [EVENING, SUNSET] },
};

const GLIDE: Challenge = {
  ...{ id: 'glide', name: 'Engine out over the Bay', kind: 'Glide', minutes: 5 },
  text: 'The engine stops in the first second, 4,000 feet over the water. Several runways are in reach. Which one do you take?',
  goals: ['Land on any runway', 'Without power'],
  from: 'bay',
  begin: { at: { lat: 37.676, lon: -122.188, heightFt: 4000 }, course: 330, kt: 90 },
  ...{ hour: MORNING, sky: 'fair', fail: 'engine' },
  read: ['speedKt', 'heightFt'],
  done: LANDED,
  lost: [NOWHERE],
  score: [
    {
      name: 'Good gliding speed',
      of: { share: within('speedKt', 66, 86) },
      while: more('aglFt', 300),
      ...{ good: 90, bad: 30, points: 25, unit: '%' },
    },
    landing(75, 82, 15),
  ],
  medals: [50, 70, 86],
  vary: {
    own: { windFrom: [230, 330], windKt: [2, 16], thermals: [0, 1] },
    hours: [MORNING, NOON, EVENING],
  },
};

const COASTGLIDE: Challenge = {
  ...{ id: 'home', name: 'Back to the coast', kind: 'Glide', minutes: 5 },
  text: 'Three miles out over the ocean, 4,500 feet high, and the engine is gone. The wind blows against you.',
  goals: ['Reach Half Moon Bay', 'Land on runway 30'],
  ...{ from: 'coast', to: 'KHAF 30' },
  begin: { at: { lat: 37.472, lon: -122.549, heightFt: 4500 }, course: 45, kt: 85 },
  ...{ hour: EVENING, sky: 'clear', fail: 'engine' },
  own: { windFrom: 50, windKt: 9, aloftFrom: 50, aloftKt: 13, thermals: 0 },
  sign: { past: 0, side: 0, aboveFt: 150, name: 'Half Moon Bay' },
  read: ['speedKt', 'heightFt'],
  done: LANDED,
  lost: [NOWHERE],
  score: [
    {
      name: 'Good gliding speed',
      of: { share: within('speedKt', 66, 88) },
      while: more('aglFt', 300),
      ...{ good: 90, bad: 30, points: 25, unit: '%' },
    },
    landing(75, 82, 15),
  ],
  medals: [45, 66, 84],
  vary: { own: { windFrom: [30, 80], windKt: [4, 11] }, hours: [NOON, EVENING, SUNSET] },
};

const COURSE: Challenge = {
  ...{ id: 'rings', name: 'Rings of the Golden Gate', kind: 'Course', minutes: 6 },
  text: 'Twelve rings lead over the bridge and once around Angel Island. The clock runs.',
  goals: ['Fly through all twelve rings', 'As fast as you can'],
  from: 'gate',
  begin: { at: { lat: 37.7885, lon: -122.5265, heightFt: 1500 }, course: 53, kt: 105 },
  ...{ hour: EVENING, sky: 'high', gates: RINGS },
  read: ['time', 'speedKt', 'heightFt'],
  done: more('gates', 11),
  score: [
    { name: 'Rings', of: { measure: 'hit' }, good: 12, bad: 4, points: 50, unit: 'rings' },
    { name: 'Time', of: { measure: 'time' }, good: 285, bad: 480, points: 50, unit: 's' },
  ],
  medals: [55, 75, 92],
  vary: {
    own: { windFrom: [240, 330], windKt: [2, 18], gustKt: [0, 6] },
    hours: [MORNING, EVENING, SUNSET],
  },
};

const SHORE: Challenge = {
  ...{ id: 'shore', name: 'Low along the coast', kind: 'Race', minutes: 5 },
  text: 'From Pacifica past Devil’s Slide to Half Moon Bay, close over the water. Ten rings, and the cliffs beside you.',
  goals: ['Fly through all ten rings', 'Stay below 500 feet'],
  from: 'coast',
  begin: { at: { lat: 37.672, lon: -122.506, heightFt: 450 }, course: 180, kt: 110 },
  ...{ hour: SUNSET, sky: 'high', gates: COAST },
  read: ['time', 'heightFt', 'speedKt'],
  done: more('gates', 9),
  score: [
    { name: 'Rings', of: { measure: 'hit' }, good: 10, bad: 3, points: 40, unit: 'rings' },
    { name: 'Time', of: { measure: 'time' }, good: 275, bad: 450, points: 40, unit: 's' },
    {
      name: 'Below 500 feet',
      of: { share: less('heightFt', 500) },
      ...{ good: 98, bad: 60, points: 20, unit: '%' },
    },
  ],
  medals: [55, 75, 92],
  vary: {
    own: { windFrom: [250, 330], windKt: [2, 16], gustKt: [0, 5] },
    hours: [NOON, EVENING, SUNSET],
  },
};

const BESIDES: Challenge = {
  ...{ id: 'pair', name: 'Side by side', kind: 'Formation', minutes: 4 },
  text: 'Another aircraft flies ahead of you over the Bay. Come up beside it and stay there, also when it turns.',
  goals: ['Stay within 300 feet', 'Never closer than 50'],
  from: 'bay',
  begin: { at: { lat: 37.7185, lon: -122.3617, heightFt: 2970 }, course: 330, kt: 105 },
  ...{ hour: EVENING, sky: 'clear' },
  leader: {
    ...{ lat: 37.72, lon: -122.363, heightFt: 3000, course: 330, kt: 104 },
    legs: [
      [40, 0, 0],
      [34, 60, 0],
      [22, 0, 200],
      [40, -90, 0],
      [20, 0, -200],
      [34, 60, 0],
      [20, 0, 0],
    ],
  },
  read: ['leaderFt', 'time', 'speedKt'],
  done: more('time', 200),
  lost: [
    {
      when: less('leaderFt', 45),
      say: 'That was too close. Real pilots would not talk to you any more.',
    },
    { when: more('leaderFt', 5000), say: 'The other aircraft is gone.' },
  ],
  score: [
    {
      name: 'Within 300 feet',
      of: { share: less('leaderFt', 300) },
      while: more('time', 20),
      ...{ good: 90, bad: 10, points: 60, unit: '%' },
    },
    {
      name: 'Distance on average',
      of: { measure: 'leaderFt', take: 'mean' },
      while: more('time', 20),
      ...{ good: 200, bad: 1000, points: 40, unit: 'ft' },
    },
  ],
  medals: [45, 68, 88],
  vary: {
    own: { windFrom: [240, 330], windKt: [2, 14], gustKt: [0, 5], thermals: [0, 0.8] },
    hours: [MORNING, EVENING, SUNSET],
  },
};

const FUEL: Challenge = {
  ...{ id: 'fuel', name: 'Three gallons', kind: 'Economy', minutes: 16 },
  text: 'From Hayward over the Bay and the hills to Half Moon Bay, with three gallons in the tanks. Climb no higher than you have to, and be gentle with the power.',
  goals: ['Reach Half Moon Bay', 'Use as little fuel as you can'],
  ...{ from: 'KHWD', runway: 'KHWD 28L', to: 'KHAF 30', begin: 'runway', fuelGal: 3 },
  ...{ hour: MORNING, sky: 'clear' },
  sign: { past: 0, side: 0, aboveFt: 150, name: 'Half Moon Bay' },
  read: ['usedGal', 'speedKt', 'heightFt'],
  done: LANDED,
  lost: [NOWHERE],
  score: [
    {
      name: 'Fuel',
      of: { measure: 'usedGal' },
      ...{ good: 1.6, bad: 2.9, points: 60, unit: 'gal' },
    },
    landing(40),
  ],
  medals: [50, 70, 88],
  vary: { own: { windFrom: [240, 330], windKt: [2, 12] }, hours: [MORNING, NOON, EVENING] },
};

const STORM: Challenge = {
  ...{ id: 'storm', name: 'Race the storm', kind: 'Weather', minutes: 9 },
  text: 'A thunderstorm follows you from the east. Livermore lies behind the hills. Be on the ground before the gusts arrive.',
  goals: ['Land at Livermore', 'The sooner, the calmer the air'],
  ...{ from: 'KLVK', to: 'KLVK 25R' },
  begin: { at: { lat: 37.712, lon: -121.555, heightFt: 3000 }, course: 268, kt: 110 },
  ...{ hour: EVENING, sky: 'towers' },
  own: { windFrom: 270, windKt: 8, gustKt: 5, aloftFrom: 260, aloftKt: 14, thermals: 0.8 },
  sign: { past: 0, side: 0, aboveFt: 150, name: 'Livermore' },
  turns: {
    ...{ after: 400, sky: 'storm', say: 'The gust front is here' },
    own: { windFrom: 90, windKt: 18, gustKt: 14, aloftFrom: 90, aloftKt: 28 },
  },
  read: ['time', 'speedKt', 'heightFt'],
  done: LANDED,
  lost: [BESIDE],
  score: [
    { name: 'Time', of: { measure: 'time' }, good: 440, bad: 640, points: 50, unit: 's' },
    landing(50),
  ],
  medals: [50, 70, 88],
  vary: { own: { windKt: [4, 14], gustKt: [3, 9] }, hours: [NOON, EVENING, SUNSET] },
};

export interface TaskGroup {
  id: string;
  name: string;
  icon: string;
  tasks: readonly Challenge[];
}

/** All challenges that are always open. A new one is one more entry. */
export const TASKS: readonly TaskGroup[] = [
  { id: 'land', name: 'Landing', icon: 'to', tasks: [SPOT, SIDE, SHORT, LOW] },
  { id: 'glide', name: 'Without engine', icon: 'glide', tasks: [GLIDE, COASTGLIDE] },
  { id: 'more', name: 'Courses', icon: 'star', tasks: [COURSE, SHORE, BESIDES, FUEL, FOG, STORM] },
];
export const CHALLENGES: readonly Challenge[] = TASKS.flatMap((g) => g.tasks);
