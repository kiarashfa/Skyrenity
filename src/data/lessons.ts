import type { Lesson, Step } from '../game/lesson.ts';
import type { FaultId } from '../game/fault.ts';
import type { Rule } from '../game/rules.ts';
import { type Help, HELP } from '../sim/flight/help.ts';

const { relaxed, assisted } = HELP;
/** The levers of the engine belong to the pilot. */
const LEVERS: Help = { ...assisted, engine: false };
/** Nobody keeps the wing from stalling, but the nose does not go far up or down. */
const FREE: Help = { ...assisted, guard: 'off', limits: true };

/** Hours that the sun dial knows as well. */
const [MORNING, NOON, EVENING, NIGHT] = [14, 19.7, 26.2, 29.25];

const more = (measure: string, value: number, holdSeconds?: number): Rule => ({
  ...{ measure, is: '>', value },
  ...(holdSeconds && { holdSeconds }),
});
const less = (measure: string, value: number, holdSeconds?: number): Rule => ({
  ...{ measure, is: '<', value },
  ...(holdSeconds && { holdSeconds }),
});
const within = (measure: string, a: number, b: number, holdSeconds?: number): Rule => ({
  ...{ measure, is: 'between', value: [a, b] },
  ...(holdSeconds && { holdSeconds }),
});
const all = (...rules: Rule[]): Rule => ({ all: rules });
const any = (...rules: Rule[]): Rule => ({ any: rules });
const each = (...rules: Rule[]): Rule => ({ each: rules });

const TOO_SLOW = {
  urgent: true,
  when: less('speedKt', 62),
  say: 'Too slow. Nose down with a tap on [Up], more power with [W].',
};
const LEFT_OF = {
  when: all(less('sideFt', -90), more('aglFt', 25)),
  say: 'You are left of the runway. Press [Right] for a moment.',
};
const RIGHT_OF = {
  when: all(more('sideFt', 90), more('aglFt', 25)),
  say: 'You are right of the runway. Press [Left] for a moment.',
};
const HIGH = { when: more('pathFt', 130), say: 'Too high. Less power with [S].' };
const LOW = {
  when: all(less('pathFt', -90), more('aglFt', 40)),
  say: 'Too low. More power with [W].',
};
const FAST = { when: more('speedKt', 84), say: 'Too fast. Less power with [S].' };
/** Beside the middle and not on the way back to it. The runway is 75 ft wide on each side. */
const DRIFT_LEFT = {
  when: all(less('sideFt', -32), more('aglFt', 15), less('trackOff', 0.8)),
  say: 'You drift to the left. Press [Right], until the nose points a little right of the runway.',
};
const DRIFT_RIGHT = {
  when: all(more('sideFt', 32), more('aglFt', 15), more('trackOff', -0.8)),
  say: 'You drift to the right. Press [Left], until the nose points a little left of the runway.',
};
/** What can go wrong on the way down to a runway. */
const PATH = [TOO_SLOW, DRIFT_LEFT, DRIFT_RIGHT, LEFT_OF, RIGHT_OF, LOW, HIGH, FAST];
/** On the way down with nothing to do. */
const ON_PATH = all(
  within('sideFt', -45, 45),
  within('pathFt', -45, 60),
  within('speedKt', 65, 78),
  more('aglFt', 80),
);

/** What the nose alone can spoil, then what the power adds, then all the rest. */
const NOSE: FaultId[] = ['balloon', 'never', 'high', 'late', 'letGo', 'little', 'flat'];
const POWER: FaultId[] = ['beside', 'slow', ...NOSE, 'cut', 'fast', 'over', 'power', 'float'];
const ROLL: FaultId[] = [...POWER, 'left', 'right', 'bounce'];

const RISES = {
  when: all(more('climbFpm', 60), more('aglFt', 4)),
  say: 'Too much. Let go, and let it sink.',
};
const DROPS = {
  urgent: true,
  when: all(less('climbFpm', -330), less('aglFt', 9), more('aglFt', 1.5)),
  say: 'Nose up now: [Down].',
};
const STEEP = { when: more('pitchDeg', 9), say: 'That is enough. Hold the nose there.' };
/** The last meters, and the look at how it was. */
const touchdown = (
  say: string,
  back: number,
  faults: readonly FaultId[],
  praise: string,
): Step => ({
  ...{ say, praise, judge: { faults, back } },
  read: ['aglFt', 'climbFpm'],
  wrong: [DROPS, RISES, STEEP],
  again: [
    { when: more('pastFt', 3800), say: 'Too far down the runway. Let it sink sooner.', back },
  ],
});

/** The last part of every landing. `back` steps lead to the beginning of the approach. */
const landing = (back: number, change: Partial<Step> = {}): Step[] => [
  {
    say: 'Close to the ground now. At about 15 ft hold [S] until the power is gone.',
    show: ['power'],
    read: ['aglFt', 'power'],
    until: all(less('power', 6), less('aglFt', 40)),
    quick: true,
    wrong: [
      {
        when: all(less('power', 6), more('aglFt', 45)),
        say: 'That was early. A little [W] again.',
      },
      LEFT_OF,
      RIGHT_OF,
    ],
    again: [{ when: more('pastFt', 3500), say: 'Too far down the runway. Once more.', back }],
  },
  {
    say: 'Tap [Down] a few times, until the nose is just above the horizon. Then wait for the wheels.',
    read: ['aglFt', 'speedKt'],
    until: more('down', 0),
    wrong: [DROPS, RISES],
  },
  {
    say: 'Down. Hold [Space] to brake, and steer with [A] and [D].',
    read: ['groundKt'],
    until: all(less('groundKt', 6), more('landed', 0), more('onRunway', 0)),
    again: [
      {
        when: all(more('landed', 0), less('onRunway', 1)),
        say: 'That was beside the runway. It happens to everybody. Once more.',
        back: back + 2,
      },
    ],
    ...change,
  },
];

export interface Block {
  id: string;
  name: string;
  icon: string;
  lessons: readonly Lesson[];
}

const FIRST: Lesson[] = [
  {
    id: 'look',
    name: 'Look around',
    ...{ minutes: 4, from: 'bay', hour: MORNING, sky: 'clear', help: relaxed },
    text: 'Turn your head, sit in the cockpit, and find the city from the air.',
    goals: ['Look to both sides', 'See the cockpit and a dial up close', 'Find two landmarks'],
    begin: { at: { lat: 37.7, lon: -122.345, heightFt: 3000 }, course: 330, kt: 90 },
    steps: [
      {
        say: 'Welcome. You are 3,000 feet over San Francisco Bay, and the co-pilot flies for you. Words like these tell you what to do. The flight waits while you read them.',
        talk: true,
      },
      {
        say: 'Hold the left mouse button and move the mouse: you look around the aircraft. Look at it from both sides.',
        until: each(more('lookDeg', 45), less('lookDeg', -45)),
        tip: 'Move far enough that you see the aircraft from the side, first from the left, then from the right.',
      },
      {
        say: 'Press [C] to sit down in the cockpit.',
        until: more('inside', 0),
      },
      {
        say: 'Click a dial to see it up close, and click again to sit back.',
        view: 'inside',
        until: { inOrder: [more('leaning', 0), less('leaning', 1)] },
        tip: 'The large round dials straight ahead are the ones you need most: speed, horizon and height above, compass below.',
      },
      {
        say: 'Speed on the left, height on the right: outside you find both as large numbers. [C] brings you back out.',
        until: less('inside', 1),
      },
      {
        say: 'Now find the Golden Gate Bridge. It is red, and it lies ahead, at the way out to the ocean. Turn the view until it stands in the middle.',
        target: { lat: 37.8199, lon: -122.4783, heightFt: 500, name: 'Golden Gate Bridge' },
        until: more('seen', 0, 1),
        tip: 'A sign shows where it is and how far. Zoom in with [+].',
      },
      {
        say: 'And the airport of San Francisco: long runways at the edge of the water. It lies behind you.',
        target: { lat: 37.6185, lon: -122.3755, heightFt: 20, name: 'San Francisco Airport' },
        until: more('seen', 0, 1),
        tip: 'Look back over the tail, down to the water.',
      },
    ],
  },
  {
    id: 'climb',
    name: 'Climb and descend',
    ...{ minutes: 6, from: 'bay', hour: MORNING, sky: 'clear', help: relaxed },
    text: 'The nose sets the speed, the power sets the height. Hold both.',
    goals: [
      'Climb to 2,000 ft at about 80 knots',
      'Hold 2,000 ft for half a minute, within 100 ft',
      'Descend to 1,500 ft and level off',
    ],
    begin: { at: { lat: 37.62, lon: -122.27, heightFt: 1000 }, course: 335, kt: 92 },
    steps: [
      {
        say: 'You fly level at 1,000 feet. Two things make an aircraft climb: the nose goes up, and the engine gives more. You will use both.',
        talk: true,
      },
      {
        say: 'Hold [W] until the power stands at 100%.',
        show: ['power'],
        read: ['power'],
        until: more('power', 96),
        tip: '[W] pushes the lever forward, [S] pulls it back. It stays where you leave it.',
      },
      {
        say: 'Hold [Down] for a moment, until the nose is a little above the horizon, then let go.',
        read: ['climbFpm'],
        until: more('climbFpm', 350, 2),
        wrong: [
          {
            when: less('climbFpm', -200),
            say: '[Down] pulls and raises the nose. [Up] pushes it down.',
          },
        ],
        tip: 'Down pulls the yoke toward you, like in the real aircraft, and the nose rises.',
      },
      {
        say: 'Climb to 2,000 feet at about 80 knots. If the speed falls, lower the nose a little; if it grows, raise it.',
        read: ['speedKt', 'heightFt'],
        until: more('heightFt', 1940),
        wrong: [
          { when: less('speedKt', 68), say: 'Too slow. Lower the nose: a tap on [Up].' },
          { when: more('speedKt', 96), say: 'Fast enough. Raise the nose: a tap on [Down].' },
        ],
        tip: 'Short taps are enough. Wait two seconds after each one: the speed answers slowly.',
      },
      {
        say: 'Level off: lower the nose until the height stands still, then take the power back to about 60%.',
        show: ['power'],
        read: ['climbFpm', 'power', 'heightFt'],
        until: all(within('climbFpm', -250, 250, 3), within('power', 40, 75)),
        wrong: [
          { when: more('heightFt', 2250), say: 'Still climbing. Lower the nose with [Up].' },
          { when: less('heightFt', 1750), say: 'You are sinking. Raise the nose with [Down].' },
        ],
      },
      {
        say: 'Now stay within 100 feet of 2,000 for half a minute. Small taps, then look what they do.',
        read: ['heightFt', 'climbFpm'],
        until: within('heightFt', 1900, 2100, 30),
        wrong: [
          { when: more('heightFt', 2100), say: 'Too high. A tap on [Up].' },
          { when: less('heightFt', 1900), say: 'Too low. A tap on [Down].' },
        ],
      },
      {
        say: 'Down again: take the power back to about 30% and lower the nose a little, so that the speed stays near 90 knots.',
        show: ['power'],
        read: ['speedKt', 'heightFt'],
        until: less('heightFt', 1570),
        wrong: [
          { when: more('speedKt', 120), say: 'Too steep. Raise the nose with [Down].' },
          { when: less('speedKt', 65), say: 'Too slow. Lower the nose with [Up].' },
        ],
      },
      {
        say: 'At 1,500 feet raise the nose again and give 60% of power. Hold the height for ten seconds.',
        show: ['power'],
        read: ['heightFt', 'power'],
        until: all(within('heightFt', 1380, 1620, 10), more('power', 45)),
        wrong: [{ when: less('heightFt', 1380), say: 'Too low. [Down] and [W].' }],
      },
    ],
  },
  {
    id: 'turns',
    name: 'Turns',
    ...{ minutes: 6, from: 'gate', hour: NOON, sky: 'clear', help: relaxed },
    text: 'Lean the wings, hold them, and come out where you want to go.',
    goals: [
      'A full circle to the left',
      'Roll out on a heading',
      'Half a circle to the right, within 200 ft',
    ],
    begin: { at: { lat: 37.77, lon: -122.57, heightFt: 2000 }, course: 40, kt: 95 },
    steps: [
      {
        say: 'An aircraft turns by leaning. The wing then pulls it to the side, and so there is a little less to hold it up: the nose wants to sink.',
        talk: true,
      },
      {
        say: 'Hold [Left]. The wings lean to 30 degrees, and stay there as long as you hold the key.',
        read: ['bankDeg'],
        until: less('bankDeg', -20, 2),
        wrong: [{ when: more('bankDeg', 10), say: 'The other way: [Left].' }],
      },
      {
        say: 'Go on, once around. If the height falls, tap [Down].',
        read: ['turnDeg+', 'heightFt'],
        until: less('turnDeg+', -330),
        wrong: [
          { when: less('heightFt', 1750), say: 'You are sinking. Tap [Down] while you turn.' },
          { when: more('heightFt', 2300), say: 'You are climbing. Tap [Up].' },
        ],
        tip: 'Look at the coast going by. A whole circle takes about a minute.',
      },
      {
        say: 'Let go. The co-pilot brings the wings level. Now fly heading 90: straight east.',
        heading: 90,
        read: ['headingDeg'],
        until: all(within('offDeg', -8, 8, 4), within('bankDeg', -6, 6)),
        tip: 'The compass above shows where the nose points. Turn with short taps, and let go a little before 90.',
      },
      {
        say: 'And now half a circle to the right, to heading 270. Stay close to your height.',
        heading: 270,
        read: ['headingDeg', 'heightFt+'],
        until: all(
          more('turnDeg+', 120),
          within('offDeg', -10, 10, 3),
          within('heightFt+', -200, 200),
        ),
        wrong: [
          { when: less('heightFt+', -150), say: 'You are sinking. Tap [Down].' },
          { when: more('heightFt+', 150), say: 'You are climbing. Tap [Up].' },
          { when: less('turnDeg+', -30), say: 'To the right this time: [Right].' },
        ],
      },
    ],
  },
  {
    id: 'power',
    name: 'Speed and power',
    ...{ minutes: 6, from: 'gate', hour: NOON, sky: 'high', help: relaxed },
    text: 'One lever, two effects: what more power does at the same height.',
    goals: ['Fly 75 knots without losing height', 'Then 110 knots at the same height'],
    begin: { at: { lat: 37.77, lon: -122.57, heightFt: 2000 }, course: 40, kt: 95 },
    steps: [
      {
        say: 'At the same height an aircraft can be slow with its nose high, or fast with its nose low. The power decides which.',
        talk: true,
      },
      {
        say: 'First slow: take the power back to about 35%.',
        show: ['power'],
        read: ['power'],
        until: less('power', 42),
      },
      {
        say: 'The speed falls now. Raise the nose little by little, so that the height stays the same, until you fly 75 knots.',
        show: ['power'],
        read: ['speedKt', 'heightFt'],
        until: all(within('speedKt', 68, 82, 4), within('heightFt', 1800, 2200)),
        wrong: [
          { when: less('heightFt', 1800), say: 'You lose height. Raise the nose with [Down].' },
          { when: more('heightFt', 2200), say: 'Too high. Lower the nose with [Up].' },
          { when: less('speedKt', 64), say: 'Slow enough. A little [W].' },
        ],
      },
      {
        say: 'Hold that for fifteen seconds: 75 knots, 2,000 feet. The nose is high, and you need some power again.',
        show: ['power'],
        read: ['speedKt', 'heightFt', 'power'],
        until: all(within('speedKt', 66, 84, 15), within('heightFt', 1780, 2220, 15)),
        wrong: [
          { when: less('speedKt', 66), say: 'Too slow. More power with [W].' },
          { when: more('speedKt', 84), say: 'Too fast. Less power with [S].' },
          { when: less('heightFt', 1800), say: 'Too low. Raise the nose, and more power.' },
        ],
      },
      {
        say: 'Now fast: full power with [W]. The nose wants to rise. Keep it down with [Up], so that the speed grows and not the height.',
        show: ['power'],
        read: ['speedKt', 'heightFt'],
        until: all(more('speedKt', 108, 3), within('heightFt', 1750, 2250)),
        wrong: [
          { when: more('heightFt', 2200), say: 'You are climbing. Lower the nose with [Up].' },
          { when: less('heightFt', 1800), say: 'You are sinking. Raise the nose with [Down].' },
        ],
        tip: 'More power alone makes the aircraft climb. Only with the nose lower does it get fast.',
      },
    ],
  },
];

const ENGINE: Lesson[] = [
  {
    id: 'prop',
    name: 'The propeller lever',
    ...{ minutes: 7, from: 'bay', hour: MORNING, sky: 'clear', help: LEVERS, view: 'inside' },
    text: 'Pressure, turns, and what the engine likes.',
    goals: [
      'Set climb power and cruise power',
      'Change both in the right order',
      'Close the cowl flaps',
    ],
    begin: { at: { lat: 37.62, lon: -122.27, heightFt: 3000 }, course: 335, kt: 105 },
    steps: [
      {
        say: 'This engine has two levers. The throttle sets the pressure of the air it breathes, in inches. The blue lever sets how fast the propeller turns. Until now the co-pilot has worked the second one.',
        talk: true,
        point: 'propeller',
      },
      {
        say: 'Climb power: the propeller lever all the way forward with [E], and full throttle with [W].',
        point: 'propeller',
        read: ['rpm', 'intake'],
        until: all(more('rpm', 2600), more('intake', 24.5, 2)),
        tip: 'The propeller answers slowly. Its dial is the one marked RPM.',
      },
      {
        say: 'A climb is hot work. Open the cowl flaps with [X], so that more air reaches the engine.',
        point: 'cowlLever',
        until: more('cowl', 0.9),
        tip: 'If they were open already, [X] has just closed them. Press it once more.',
      },
      {
        say: 'Now cruise. First the throttle: back to 23 inches with [S].',
        point: 'throttle',
        read: ['intake', 'rpm'],
        until: within('intake', 21.8, 24, 2),
        wrong: [{ when: less('intake', 21), say: 'A little too far. [W] brings it back.' }],
      },
      {
        say: 'Then the propeller: slower with [Q], to 2,300 turns.',
        point: 'propeller',
        read: ['rpm', 'intake'],
        until: within('rpm', 2230, 2370, 2),
        wrong: [{ when: less('rpm', 2200), say: 'A little too slow. [E] brings it back.' }],
      },
      {
        say: 'Listen: quieter, and it burns less. In cruise the cowl flaps are closed: [X].',
        point: 'cowlLever',
        until: less('cowl', 0.1),
      },
      {
        say: 'Pull the throttle back to 18 inches and watch the turns: they stay. The propeller changes the angle of its blades to hold them.',
        point: 'throttle',
        read: ['intake', 'rpm'],
        until: all(less('intake', 18.8, 2), within('rpm', 2150, 2450)),
      },
      {
        say: 'For more power the order is the other way round: first the propeller forward with [E], then the throttle. High pressure with few turns strains the engine.',
        point: 'propeller',
        read: ['rpm', 'intake'],
        until: { inOrder: [more('rpm', 2550), more('intake', 24)] },
        wrong: [
          {
            when: all(more('intake', 24), less('rpm', 2400)),
            say: 'First the propeller: throttle back with [S], then [E].',
          },
        ],
      },
    ],
  },
];

const FIELD: Lesson[] = [
  {
    id: 'taxi',
    name: 'Taxi',
    ...{ minutes: 5, from: 'KSQL', runway: 'KSQL 30', hour: MORNING, sky: 'clear', help: assisted },
    text: 'Steer with your feet, slowly, along the yellow line.',
    goals: ['Follow the taxiway to the runway', 'Never faster than 20 knots', 'Line up and stop'],
    begin: { at: { lat: 37.51393, lon: -122.25124, heightFt: 5 }, course: 138, kt: 0 },
    steps: [
      {
        say: 'On the ground the pedals steer the nose wheel: [A] to the left, [D] to the right. A brisk walk is fast enough, up to 15 knots.',
        talk: true,
      },
      {
        say: 'Give a little power with [W], about 25%, until you roll.',
        show: ['power'],
        read: ['groundKt', 'power'],
        until: more('groundKt', 5),
        wrong: [{ when: more('power', 55), say: 'That is a lot. Back to 25% with [S].' }],
      },
      {
        say: 'Follow the yellow line through the rings.',
        show: ['power'],
        read: ['groundKt'],
        gates: [
          { lat: 37.512781, lon: -122.249941, heightFt: 11, course: 138, radius: 9 },
          { lat: 37.51155, lon: -122.24855, heightFt: 11, course: 138, radius: 9 },
          { lat: 37.51035, lon: -122.24721, heightFt: 11, course: 138, radius: 9 },
          { lat: 37.50993, lon: -122.24675, heightFt: 11, course: 138, radius: 9 },
        ],
        wrong: [
          { when: more('groundKt', 18), say: 'Too fast. [S], and tap [Space] to brake.' },
          { when: less('groundKt', 1, 5), say: 'A little more power with [W].' },
        ],
        again: [
          { when: more('groundKt', 32), say: 'Much too fast for a taxiway. Once more, slowly.' },
        ],
      },
      {
        say: 'The runway begins just ahead. Before a runway one always stops and looks. Power back with [S], and hold [Space].',
        read: ['groundKt'],
        until: less('groundKt', 0.6, 2),
        again: [
          {
            when: within('sideFt', -45, 45),
            say: 'You are on the runway already. Once more, and stop before it.',
          },
        ],
      },
      {
        say: 'Nobody is coming. Roll on, turn right onto the runway, and stop on its middle line, with the nose along it.',
        read: ['groundKt', 'courseOff'],
        target: { past: 25, side: 0, aboveFt: 10, name: 'Runway 30' },
        until: all(
          within('sideFt', -14, 14),
          within('courseOff', -12, 12),
          less('groundKt', 0.6, 2),
        ),
        tip: 'Turn a little earlier than you think, with [D] and short bursts of power.',
        again: [{ when: more('pastFt', 900), say: 'That was far down the runway. Once more.' }],
      },
    ],
  },
  {
    id: 'takeoff',
    name: 'Takeoff',
    ...{ minutes: 4, from: 'KSQL', runway: 'KSQL 30', hour: MORNING, sky: 'clear', help: assisted },
    text: 'Full power, straight ahead, and let it fly.',
    goals: [
      'Stay within 25 ft of the middle line',
      'Lift off near 60 knots',
      'Climb to 1,000 ft at 75 knots',
    ],
    begin: 'runway',
    steps: [
      {
        say: 'Runway 30 of San Carlos: 2,600 feet long, more than enough. You need about a third of it.',
        talk: true,
      },
      {
        say: 'Hold [W] until the power stands at 100%. The aircraft begins to roll.',
        show: ['power'],
        read: ['power'],
        until: more('power', 96),
        wrong: [{ when: more('brake', 0.3), say: 'Let go of [Space]: the brakes hold you.' }],
      },
      {
        say: 'Keep it on the middle line with [A] and [D], and wait for 55 knots.',
        read: ['speedKt', 'sideFt'],
        until: more('speedKt', 54),
        wrong: [
          { when: less('sideFt', -14), say: 'Left of the line. A tap on [D].' },
          { when: more('sideFt', 14), say: 'Right of the line. A tap on [A].' },
        ],
        again: [
          {
            when: any(less('sideFt', -34), more('sideFt', 34)),
            say: 'Off the runway. Once more.',
            back: 1,
          },
        ],
      },
      {
        say: 'Now hold [Down] gently, until the nose is a little above the horizon, then let go. It lifts off when it is ready.',
        read: ['speedKt', 'aglFt'],
        until: more('aglFt', 35),
        wrong: [{ when: more('pitchDeg', 14), say: 'Not so steep. Let go of [Down].' }],
        again: [
          {
            when: all(more('down', 0), any(less('sideFt', -42), more('sideFt', 42))),
            say: 'Off the runway. Once more, and stay on the middle line.',
            back: 2,
          },
          {
            when: all(more('pastFt', 2450), more('down', 0)),
            say: 'The runway is at its end. Once more, and raise the nose at 55 knots.',
            back: 2,
          },
        ],
      },
      {
        say: 'You are flying. Climb at about 75 knots to 1,000 feet, straight ahead.',
        read: ['speedKt', 'heightFt'],
        until: more('heightFt', 980),
        wrong: [
          { when: less('speedKt', 65), say: 'Too slow. Lower the nose with [Up].' },
          { when: more('speedKt', 95), say: 'Raise the nose with [Down]: height comes first.' },
        ],
      },
      {
        say: 'That was your first takeoff. Lower the nose to the horizon and take the power back to 60%.',
        show: ['power'],
        read: ['power', 'climbFpm'],
        until: all(less('power', 75), within('climbFpm', -300, 300, 2)),
      },
    ],
  },
  {
    id: 'touch',
    name: 'Touchdown',
    ...{ minutes: 5, from: 'KHAF', runway: 'KHAF 30', hour: MORNING, sky: 'clear', help: relaxed },
    text: 'The last twenty seconds of a landing, four times. Each time one more job is yours.',
    goals: [
      'Raise the nose at the right moment',
      'Take the power away yourself',
      'Come from the side, land and stop',
    ],
    begin: { final: 420 },
    steps: [
      {
        say: 'You learn the end of a landing first, because it is short and you can do it often. This time you have only the nose. The co-pilot takes the power away.',
        talk: true,
      },
      {
        say: 'Do nothing yet. Look at the far end of the runway.',
        ...{ coPilot: 'power', read: ['aglFt'], until: less('aglFt', 18), quick: true },
        wrong: [
          {
            when: all(more('pitchDeg+', 2.5), more('aglFt', 30)),
            say: 'Not yet. Let go, and wait for 15 ft.',
          },
        ],
      },
      {
        ...touchdown(
          'Now tap [Down], until the nose is just above the horizon. Leave it there and wait.',
          1,
          NOSE,
          'That was the right moment. Remember how it looked.',
        ),
        coPilot: 'power',
      },
      {
        say: 'Once more, and now the power is yours as well. At 15 ft hold [S] until it is gone, then the nose as before.',
        ...{ talk: true, place: { final: 420 } },
      },
      {
        say: 'Hands off until 15 ft.',
        ...{ show: ['power'], read: ['aglFt', 'power'], until: less('aglFt', 18), quick: true },
        wrong: [
          {
            when: all(less('power', 8), more('aglFt', 40)),
            say: 'That was early. A little [W] again.',
          },
          {
            when: all(more('pitchDeg+', 2.5), more('aglFt', 30)),
            say: 'Not yet. Let go, and wait for 15 ft.',
          },
        ],
      },
      {
        ...touchdown(
          'Hold [S] until the power is gone, and tap [Down] until the nose is just above the horizon.',
          1,
          POWER,
          'Power and nose, both on time.',
        ),
        ...{ show: ['power'], read: ['aglFt', 'power'] },
      },
      {
        say: 'The third time you go on until you stand. Once the wheels are down, let the nose come down by itself, brake with [Space], and steer with short taps on [A] and [D].',
        ...{ talk: true, place: { final: 420 } },
      },
      {
        say: 'Hands off until 15 ft.',
        ...{ show: ['power'], read: ['aglFt', 'power'], until: less('aglFt', 18), quick: true },
      },
      touchdown(
        'Power away with [S], nose up with [Down], and wait for the wheels.',
        1,
        POWER,
        'Down. Now brake, and stay in the middle.',
      ),
      {
        say: 'Hold [Space], and steer with [A] and [D].',
        read: ['groundKt', 'sideFt'],
        until: all(less('groundKt', 6), within('sideFt', -60, 60)),
        again: [
          {
            when: any(more('sideFt', 75), less('sideFt', -75)),
            say: 'It ran off the runway. Steer with short taps, and only when it leaves the middle.',
            back: 2,
          },
        ],
      },
      {
        say: 'The last one begins farther out and to the left of the runway. First bring it over the middle, then land as before.',
        ...{ talk: true, place: { final: 2700, side: -75 } },
      },
      {
        say: 'Press [Right] for half a second, let go, and wait. The runway comes closer by itself.',
        read: ['sideFt', 'courseOff'],
        until: all(within('sideFt', -70, 70), within('trackOff', -3.5, 3.5, 0.6)),
        wrong: [
          TOO_SLOW,
          {
            when: more('courseOff', 17),
            say: 'That is too much. Press [Left] for a moment, and wait.',
          },
          {
            when: less('courseOff', -17),
            say: 'That is too much. Press [Right] for a moment, and wait.',
          },
          {
            when: all(more('trackOff', 3.5), more('sideFt', -90)),
            say: 'The middle is close. Press [Left], until the nose points along the runway.',
          },
          {
            when: all(more('sideFt', 70), more('trackOff', -2)),
            say: 'Now you are on the other side. Press [Left] for a moment, and wait.',
          },
        ],
        right: {
          when: all(less('sideFt', -70), within('courseOff', 4, 16)),
          say: 'That is the right angle. Hands off, and wait.',
        },
        tip: 'Aim for the near end of the runway. When you see it straight from behind, you are over the middle.',
        again: [
          {
            when: less('aglFt', 70),
            say: 'You are close, and still beside the runway. Once more: press once, then wait and look.',
          },
        ],
      },
      {
        say: 'That is the middle. Stay there, about 70 knots, down to 15 ft.',
        ...{
          read: ['sideFt', 'speedKt', 'aglFt'],
          until: less('aglFt', 18),
          quick: true,
          wrong: PATH,
          right: { when: ON_PATH },
        },
      },
      {
        ...touchdown(
          'Power away with [S], nose up with [Down], and wait for the wheels.',
          2,
          ROLL,
          'That was a whole landing, and it was yours.',
        ),
      },
      {
        say: 'Brake with [Space] until you stand.',
        read: ['groundKt', 'sideFt'],
        until: less('groundKt', 6),
      },
    ],
  },
  {
    id: 'pattern',
    name: 'The traffic pattern',
    ...{ minutes: 9, from: 'KHAF', runway: 'KHAF 30', hour: MORNING, sky: 'clear', help: relaxed },
    text: 'Five legs around the runway, at 1,000 feet over the ocean.',
    goals: ['Fly all five legs through the rings', 'Come back to the runway and land'],
    begin: 'runway',
    steps: [
      {
        say: 'Every airport has the same way around it, so that all pilots know where the others are. Here it leads to the left, out over the ocean. Rings show it.',
        talk: true,
      },
      {
        say: 'Take off: full power, raise the nose at 55 knots, and climb straight ahead at 75. This is the upwind leg.',
        show: ['power'],
        read: ['speedKt', 'heightFt'],
        gates: [{ past: 3300, side: 0, aboveFt: 550, course: 0, radius: 130 }],
        wrong: [
          {
            when: all(less('speedKt', 64), more('aglFt', 30)),
            say: 'Too slow. Lower the nose with [Up].',
          },
        ],
      },
      {
        say: 'Turn left, and go on climbing: the crosswind leg.',
        read: ['speedKt', 'heightFt'],
        gates: [{ past: 4100, side: -1250, aboveFt: 850, course: -90, radius: 150 }],
        wrong: [TOO_SLOW],
      },
      {
        say: 'Left again. Level off at 1,000 feet with 50 to 60% of power. The downwind leg runs along the runway, the other way.',
        show: ['power'],
        read: ['heightFt', 'speedKt'],
        gates: [
          { past: 2600, side: -2200, aboveFt: 1000, course: 180, radius: 150 },
          { past: 300, side: -2200, aboveFt: 1000, course: 180, radius: 130 },
        ],
        wrong: [
          TOO_SLOW,
          { when: more('heightFt', 1250), say: 'Too high. Lower the nose, less power.' },
          {
            when: all(less('heightFt', 820), more('speedKt', 90)),
            say: 'Too low. Raise the nose.',
          },
        ],
      },
      {
        say: 'The runway is beside you. Power back to about 35%, flaps down one step with [F], and let it sink slowly.',
        show: ['power', 'flaps'],
        read: ['power', 'flapsDeg'],
        until: all(less('power', 45), more('flapsDeg', 5)),
      },
      {
        say: 'Look back at the runway. When it lies behind your shoulder, turn left: the base leg.',
        read: ['speedKt', 'heightFt'],
        gates: [{ past: -2100, side: -1100, aboveFt: 620, course: 90, radius: 160 }],
        wrong: [TOO_SLOW, FAST],
      },
      {
        say: 'And left once more, onto the final leg. The runway comes into the middle of the picture.',
        read: ['speedKt', 'pathFt'],
        gates: [{ past: -1100, side: 0, aboveFt: 245, course: 0, radius: 120 }],
        wrong: [TOO_SLOW, FAST],
      },
      {
        say: 'The rest is a landing. Stay on the line, about 70 knots.',
        read: ['speedKt', 'sideFt', 'aglFt'],
        until: less('aglFt', 60),
        quick: true,
        wrong: PATH,
      },
      ...landing(1),
    ],
  },
  {
    id: 'landing',
    name: 'First landing',
    ...{ minutes: 5, from: 'KHAF', runway: 'KHAF 30', hour: EVENING, sky: 'clear', help: relaxed },
    text: 'A long, quiet runway by the ocean. The co-pilot stays with you.',
    goals: ['Touch down on the runway', 'Softer than 400 ft a minute'],
    begin: { final: 3400 },
    steps: [
      {
        say: 'The runway lies straight ahead, two miles away. Flaps and power are set, and the aircraft comes down on the right path by itself. You have little to do, and that is the secret.',
        talk: true,
      },
      {
        say: 'Hands off, and look. Only if the runway wanders to one side, press [Left] or [Right] for a moment.',
        read: ['speedKt', 'aglFt'],
        until: less('aglFt', 260),
        wrong: PATH,
        tip: 'Good. Keep the near end of the runway at the same place in the picture.',
      },
      {
        say: 'Keep about 70 knots: a little [W] if the speed falls, a little [S] if it grows.',
        read: ['speedKt', 'aglFt'],
        until: less('aglFt', 60),
        quick: true,
        ...{ wrong: PATH, right: { when: ON_PATH } },
      },
      {
        say: 'Close to the ground now. At about 15 ft hold [S] until the power is gone.',
        ...{ show: ['power'], read: ['aglFt', 'power'], until: less('aglFt', 18), quick: true },
        wrong: [
          {
            when: all(less('power', 6), more('aglFt', 45)),
            say: 'That was early. A little [W] again.',
          },
          LEFT_OF,
          RIGHT_OF,
        ],
      },
      touchdown(
        'Hold [S] until the power is gone, and tap [Down] until the nose is just above the horizon. Then wait.',
        3,
        POWER,
        'Down, and softly. Now brake with [Space].',
      ),
      {
        say: 'Hold [Space] to brake, and steer with [A] and [D].',
        read: ['groundKt'],
        until: all(less('groundKt', 6), more('landed', 0), more('onRunway', 0)),
        again: [
          {
            when: all(more('landed', 0), less('onRunway', 1)),
            say: 'It ran off the runway. It happens to everybody. Once more.',
            back: 4,
          },
        ],
      },
    ],
  },
  {
    id: 'around',
    name: 'Go-around',
    ...{ minutes: 4, from: 'KHAF', runway: 'KHAF 30', hour: MORNING, sky: 'fair', help: assisted },
    text: 'The best answer to an approach that does not feel right.',
    goals: ['Full power before 50 ft', 'Climb away, flaps up in steps'],
    begin: { final: 2600 },
    steps: [
      {
        say: 'Good pilots break off a landing often, and early. You do not need a reason that anybody else understands. This time you will not land.',
        talk: true,
      },
      {
        say: 'Fly the approach as usual, about 70 knots.',
        read: ['speedKt', 'aglFt'],
        until: less('aglFt', 210),
        wrong: PATH,
      },
      {
        say: 'A deer is on the runway. Go around! Full power: hold [W].',
        show: ['power'],
        read: ['power', 'aglFt'],
        until: more('power', 95),
        again: [
          { when: less('aglFt', 30), say: 'Too late. The power comes first, at once.', back: 1 },
        ],
      },
      {
        say: 'Now raise the nose a little, and climb.',
        read: ['climbFpm', 'speedKt'],
        until: more('climbFpm', 250, 2),
        wrong: [TOO_SLOW],
        again: [{ when: more('down', 0), say: 'You have touched the ground. Once more.', back: 2 }],
      },
      {
        say: 'You climb. Now take the flaps in with [V], and keep more than 65 knots: without them the wing carries less.',
        show: ['flaps'],
        read: ['flapsDeg', 'speedKt'],
        until: all(less('flapsDeg', 1), more('speedKt', 65)),
        wrong: [TOO_SLOW],
      },
      {
        say: 'Climb on to 800 feet at 75 to 85 knots. From here you would fly the pattern and try again.',
        read: ['heightFt', 'speedKt'],
        until: more('heightFt', 800),
        wrong: [
          TOO_SLOW,
          { when: more('speedKt', 105), say: 'Raise the nose: height comes first.' },
        ],
      },
    ],
  },
];

const SAFETY: Lesson[] = [
  {
    id: 'slow',
    name: 'Slow flight',
    ...{ minutes: 7, from: 'coast', hour: NOON, sky: 'high', help: assisted },
    text: 'Close to the slowest speed, calm and level.',
    goals: ['Hold about 60 knots for 30 seconds, within 150 ft', 'A gentle turn at that speed'],
    begin: { at: { lat: 37.43, lon: -122.55, heightFt: 3000 }, course: 330, kt: 90 },
    steps: [
      {
        say: 'Every landing ends in slow flight, so it is good to know it. The controls feel soft, the nose stands high, and the aircraft needs more power, not less.',
        talk: true,
      },
      {
        say: 'Take the power back to about 30%, and hold the height by raising the nose, until the speed is below 80 knots.',
        show: ['power'],
        read: ['speedKt', 'heightFt'],
        until: less('speedKt', 80),
      },
      {
        say: 'Flaps all the way down: [F] twice. The wing now carries at a lower speed.',
        show: ['flaps'],
        read: ['flapsDeg', 'speedKt'],
        until: more('flapsDeg', 27),
        wrong: [{ when: less('speedKt', 54), say: 'More power with [W].' }],
      },
      {
        say: 'Now 60 knots at 3,000 feet. The nose sets the speed, the power sets the height. Hold it for half a minute.',
        show: ['power'],
        read: ['speedKt', 'heightFt', 'power'],
        until: all(within('speedKt', 53, 68, 30), within('heightFt', 2800, 3200, 30)),
        wrong: [
          { when: less('speedKt', 53), say: 'Too slow. Lower the nose a little, more power.' },
          { when: more('speedKt', 68), say: 'Too fast. Raise the nose a little.' },
          { when: less('heightFt', 2850), say: 'Sinking. More power with [W].' },
          { when: more('heightFt', 3150), say: 'Climbing. Less power with [S].' },
        ],
        tip: 'With the flaps down it takes 50 to 70% of the power to stay level.',
      },
      {
        say: 'A gentle turn to the left, 60 degrees. Lean only a little: at this speed a steep turn would stall the wing.',
        show: ['power'],
        read: ['turnDeg+', 'bankDeg', 'speedKt'],
        until: less('turnDeg+', -60),
        wrong: [
          { when: less('bankDeg', -24), say: 'Too steep for this speed. [Right] for a moment.' },
          { when: less('speedKt', 53), say: 'Too slow. More power with [W].' },
        ],
      },
      {
        say: 'And back to normal: full power, then the flaps up in steps with [V], until you fly more than 85 knots.',
        show: ['power', 'flaps'],
        read: ['speedKt', 'flapsDeg'],
        until: all(more('speedKt', 85), less('flapsDeg', 1)),
        wrong: [{ when: less('heightFt', 2600), say: 'You lose height. Raise the nose a little.' }],
      },
    ],
  },
  {
    id: 'stall',
    name: 'Stalls',
    ...{ minutes: 6, from: 'coast', hour: NOON, sky: 'high', help: FREE },
    text: 'Feel it come, let the nose go down, fly on.',
    goals: ['Recover twice', 'Lose less than 400 ft the second time'],
    begin: { at: { lat: 37.43, lon: -122.55, heightFt: 4000 }, course: 330, kt: 85 },
    steps: [
      {
        say: 'A wing stalls when it meets the air at too steep an angle, not when the engine stops. It shakes, the horn sounds, and the nose drops. The cure is always the same: nose down first, then power.',
        talk: true,
      },
      {
        say: 'Power all the way back: hold [S].',
        show: ['power'],
        read: ['power'],
        until: less('power', 4),
      },
      {
        say: 'Hold [Down], and keep holding while the speed falls. The horn comes first, then the nose drops.',
        read: ['speedKt'],
        until: more('stall', 0, 0.4),
        tip: 'Keep pulling, all the way.',
      },
      {
        say: 'Stalled! Let go, push the nose down with [Up], then full power with [W]. Fly away with more than 70 knots.',
        show: ['power'],
        read: ['speedKt', 'power', 'climbFpm'],
        until: all(more('speedKt', 70), more('power', 90), less('stall', 1, 1)),
        wrong: [
          {
            when: all(more('stall', 0), more('pitchDeg', 4)),
            say: 'The nose has to come down first: [Up].',
          },
          {
            when: all(more('speedKt', 100), less('climbFpm', -900)),
            say: 'Fast enough. Raise the nose gently.',
          },
        ],
      },
      {
        say: 'Good. Once more, now with less loss. Climb gently for a moment, and find 80 knots.',
        read: ['speedKt', 'climbFpm'],
        until: all(more('climbFpm', 100, 3), within('speedKt', 62, 108)),
        wrong: [
          { when: less('climbFpm', -400), say: 'Raise the nose gently with [Down].' },
          { when: more('speedKt', 105), say: 'Fast enough. Raise the nose, and climb.' },
        ],
      },
      {
        say: 'Power back, and hold [Down] until the wing stalls.',
        show: ['power'],
        read: ['speedKt', 'power'],
        until: all(more('stall', 0, 0.4), less('power', 25)),
        wrong: [
          { when: all(more('stall', 0), more('power', 25)), say: 'Power back first: hold [S].' },
        ],
      },
      {
        say: 'Nose down, full power, and as soon as it flies again, gently up. Climb again before 400 feet are lost.',
        show: ['power'],
        read: ['heightFt+', 'speedKt'],
        until: all(more('climbFpm', 50, 1), more('speedKt', 60), more('power', 85)),
        wrong: [
          {
            when: all(more('stall', 0), more('pitchDeg', 4)),
            say: 'The nose has to come down first: [Up].',
          },
        ],
        again: [
          {
            when: less('heightFt+', -400),
            say: 'More than 400 feet. Lower the nose only a little below the horizon, and give power at once.',
            back: 1,
          },
        ],
      },
    ],
  },
  {
    id: 'fail',
    name: 'Engine failure',
    ...{
      minutes: 6,
      from: 'KLVK',
      runway: 'KLVK 25R',
      hour: MORNING,
      sky: 'clear',
      help: assisted,
    },
    text: 'Best glide, a place to land, a plan.',
    goals: ['Glide at about 75 knots', 'Reach the runway without power'],
    begin: { at: { past: -4600, side: 0, aboveFt: 2050 }, course: 0, kt: 90 },
    steps: [
      {
        say: 'Livermore lies ahead. An aircraft without an engine is a glider: from here it still flies more than three miles. There is time to think.',
        talk: true,
      },
      {
        say: 'Fly on, straight toward the runway.',
        read: ['speedKt', 'heightFt'],
        until: more('speedKt', 40, 6),
      },
      {
        say: 'The engine has stopped. First of all the speed: raise or lower the nose until you glide at 75 knots.',
        fail: 'engine',
        read: ['speedKt'],
        until: within('speedKt', 68, 84, 6),
        wrong: [
          { when: less('speedKt', 66), say: 'Too slow. Nose down with [Up]: speed is life.' },
          {
            when: more('speedKt', 88),
            say: 'Too fast. Raise the nose a little: you waste height.',
          },
        ],
      },
      {
        say: 'Now the place: the runway. Watch its near end. If it moves up in the picture, you are too low; if it moves down, you will reach it.',
        read: ['speedKt', 'sideFt', 'aglFt'],
        until: less('aglFt', 950),
        wrong: [
          { when: less('speedKt', 66), say: 'Never stretch a glide. Nose down with [Up].' },
          {
            when: less('sideFt', -250),
            say: 'You are left of the runway. Press [Right] for a moment.',
          },
          {
            when: more('sideFt', 250),
            say: 'You are right of the runway. Press [Left] for a moment.',
          },
        ],
        again: [
          {
            when: more('pastFt', 1500),
            say: 'You are over the runway and still high. Once more, with flaps earlier.',
          },
        ],
      },
      {
        say: 'When you are sure to reach it, take one step of flaps with [F]. They make the way down steeper, and more would make it too steep.',
        show: ['flaps'],
        read: ['flapsDeg', 'speedKt', 'aglFt'],
        until: less('aglFt', 75),
        wrong: [
          { when: less('speedKt', 62), say: 'Too slow. Nose down with [Up].' },
          {
            when: all(less('sideFt', -90), more('aglFt', 25)),
            say: 'You are left of the runway. Press [Right] for a moment.',
          },
          {
            when: all(more('sideFt', 90), more('aglFt', 25)),
            say: 'You are right of the runway. Press [Left] for a moment.',
          },
        ],
      },
      {
        say: 'It comes down faster than with an engine, so begin earlier: raise the nose now with [Down], bit by bit, and let it settle.',
        read: ['aglFt', 'speedKt'],
        until: more('down', 0),
      },
      {
        say: 'Brake with [Space].',
        read: ['groundKt'],
        until: all(less('groundKt', 6), more('landed', 0), more('onField', 0)),
        again: [
          {
            when: all(less('groundKt', 6), any(less('landed', 1), less('onField', 1))),
            say: 'You are down in one piece, and that counts most. But the runway was in reach. Once more.',
            back: 4,
          },
        ],
      },
    ],
  },
  {
    id: 'cross',
    name: 'Crosswind',
    ...{ minutes: 6, from: 'KHAF', runway: 'KHAF 30', hour: NOON, help: assisted },
    sky: 'crosswind',
    own: {
      low: 0.3,
      baseFt: 5000,
      windFrom: 230,
      windKt: 13,
      gustKt: 2,
      aloftFrom: 230,
      aloftKt: 17,
      thermals: 0.2,
    },
    text: 'Crab in, straighten out, and land with 12 knots from the side.',
    goals: ['Stay on the line in the wind', 'Straighten the nose before the wheels touch'],
    begin: { final: 3400 },
    steps: [
      {
        say: 'The wind blows from the ocean, 12 knots from the left. To fly straight at the runway, the nose has to point a little into the wind. That is called a crab.',
        talk: true,
      },
      {
        say: 'Turn a little to the left, one short press after the other, until the runway stays where it is in the picture, even though the nose points beside it.',
        read: ['sideFt', 'speedKt'],
        until: all(less('aglFt', 330), within('sideFt', -110, 110)),
        wrong: PATH,
        again: [
          {
            when: all(less('aglFt', 200), any(less('sideFt', -110), more('sideFt', 110))),
            say: 'The wind has carried you away. Once more, with the nose further into it.',
          },
        ],
      },
      {
        say: 'Stay on the line, about 70 knots.',
        read: ['sideFt', 'speedKt', 'aglFt'],
        until: less('aglFt', 45),
        quick: true,
        wrong: PATH,
      },
      {
        say: 'Power away with [S]. Now push the right pedal, [D], until the nose points along the runway, and tap [Down] to let it settle.',
        read: ['courseOff', 'aglFt'],
        until: more('down', 0),
        wrong: [
          {
            when: all(less('courseOff', -9), less('aglFt', 15)),
            say: 'The nose still points left. Hold [D].',
          },
        ],
      },
      {
        say: 'Keep it straight with [A] and [D], and brake with [Space].',
        read: ['groundKt', 'sideFt'],
        until: all(less('groundKt', 6), more('landed', 0), more('onRunway', 0)),
        again: [
          {
            when: all(more('landed', 0), less('onRunway', 1)),
            say: 'That was beside the runway. Once more.',
            back: 3,
          },
          {
            when: all(more('landed', 0), any(more('crabDeg', 9), less('crabDeg', -9))),
            say: 'You touched down sideways. Straighten the nose with [D] just before the wheels touch.',
            back: 3,
          },
        ],
      },
    ],
  },
];

const WAY: Lesson[] = [
  {
    id: 'map',
    name: 'Map and landmarks',
    ...{ minutes: 9, from: 'gate', hour: MORNING, sky: 'clear', help: assisted },
    text: 'From San Pablo Bay to the ocean, only by looking out.',
    goals: ['Pass over four landmarks, one after the other'],
    begin: { at: { lat: 37.985, lon: -122.42, heightFt: 2500 }, course: 185, kt: 105 },
    steps: [
      {
        say: 'Before there was GPS, pilots compared the land with a map, and in good weather that is still the surest way. The small map shows you from above. Large things first: water, coasts, bridges.',
        show: ['map'],
        talk: true,
      },
      {
        say: 'Ahead a long bridge crosses the bay in two bends: the bridge from Richmond to San Rafael. Fly over it.',
        show: ['map'],
        target: { lat: 37.9345, lon: -122.434, heightFt: 200, name: 'Richmond Bridge', late: true },
        until: less('targetNm', 0.7),
        tip: 'A sign helps now. Turn until it stands in the middle.',
        tipAfter: 45,
      },
      {
        say: 'Now south, to the large green island in the middle of the bay: Angel Island.',
        show: ['map'],
        target: { lat: 37.861, lon: -122.431, heightFt: 790, name: 'Angel Island', late: true },
        until: less('targetNm', 0.7),
        tip: 'It lies straight south. The sign shows it now.',
        tipAfter: 60,
      },
      {
        say: 'From there to the southwest: the Golden Gate Bridge. Stay above 1,500 feet.',
        show: ['map'],
        target: {
          lat: 37.8199,
          lon: -122.4783,
          heightFt: 740,
          name: 'Golden Gate Bridge',
          late: true,
        },
        until: less('targetNm', 0.6),
        wrong: [{ when: less('heightFt', 1200), say: 'Too low here. Climb with [W] and [Down].' }],
        tip: 'Two red towers. The sign shows them now.',
        tipAfter: 50,
      },
      {
        say: 'And along the edge of the city to the ocean: where the long straight beach begins stands the Cliff House, below a green hill.',
        show: ['map'],
        target: { lat: 37.7785, lon: -122.514, heightFt: 200, name: 'Cliff House', late: true },
        until: less('targetNm', 0.7),
        tip: 'Follow the coast to the left after the bridge. The sign shows the place now.',
        tipAfter: 50,
      },
    ],
  },
  {
    id: 'vor',
    name: 'VOR',
    ...{ minutes: 9, from: 'KOAK', hour: NOON, sky: 'fair', help: assisted, view: 'inside' },
    text: 'Follow a radio beam to its station.',
    goals: [
      'Tune the station of Oakland',
      'Stay within two dots of the beam',
      'Fly over the station',
    ],
    begin: { at: { lat: 37.6, lon: -122.14, heightFt: 3000 }, course: 5, kt: 105 },
    steps: [
      {
        say: 'A VOR is a radio station that sends a different signal in every direction. The needle in your panel shows whether you are left or right of the beam you have chosen.',
        talk: true,
      },
      {
        say: 'Press [6] for the stations nearby, and click OAK Oakland. NAV 1 is then tuned to it, and the beam that leads there from here is set.',
        until: within('navMhz', 116.79, 116.81),
        tip: 'The list stands at the side. Oakland has 116.80.',
      },
      {
        say: 'Close the list with [6]. Now turn left until the nose points along the beam: the number is the difference that is left.',
        read: ['beamOff', 'needle'],
        until: within('beamOff', -12, 12, 4),
        tip: 'Turn with [Left]. The course indicator stands at the right of the round dials.',
      },
      {
        say: 'Keep the needle in the middle. When it moves to the left, the beam lies left: turn a little toward it, wait, and turn back.',
        read: ['needle', 'dmeNm', 'heightFt'],
        until: less('dmeNm', 2),
        wrong: [
          { when: less('needle', -0.4), say: 'The beam lies to the left. Turn a little left.' },
          { when: more('needle', 0.4), say: 'The beam lies to the right. Turn a little right.' },
          { when: less('heightFt', 2400), say: 'You are sinking. Raise the nose.' },
        ],
        again: [
          {
            when: any(less('needle', -1, 6), more('needle', 1, 6)),
            say: 'The beam is lost. Once more from the turn.',
            back: 1,
          },
        ],
        tip: 'Five degrees are enough. The same key [5] that holds heading and height may help: turn first, then press it.',
      },
      {
        say: 'Close to the station the needle becomes restless. Do not follow it: hold your heading, until the flag turns from TO to FROM.',
        read: ['dmeNm'],
        until: less('toFrom', 0),
      },
    ],
  },
  {
    id: 'night',
    name: 'Night flying',
    ...{ minutes: 6, from: 'KSFO', runway: 'KSFO 28R', hour: NIGHT, sky: 'clear', help: assisted },
    text: 'Lights instead of land.',
    goals: ['Follow the lights beside the runway', 'Land at night'],
    begin: { final: 6200 },
    steps: [
      {
        say: 'At night the land is gone, and only its lights are left. The water ahead of the runway is black, and that fools the eye: one feels higher than one is.',
        talk: true,
      },
      {
        say: 'So trust the four lamps at the left side of the runway. Two white and two red: the right path. More red: too low. More white: too high. Hold it for ten seconds.',
        read: ['pathFt', 'speedKt'],
        until: within('pathFt', -70, 70, 10),
        wrong: [
          TOO_SLOW,
          { when: less('pathFt', -90), say: 'Too low, more red than white. A little [W].' },
          { when: more('pathFt', 90), say: 'Too high, more white than red. A little [S].' },
          LEFT_OF,
          RIGHT_OF,
        ],
        tip: 'Look closer with [+].',
      },
      {
        say: 'Keep on down the path, about 70 knots. Your landing light comes on by itself; [H] switches it.',
        read: ['speedKt', 'pathFt', 'aglFt'],
        until: less('aglFt', 60),
        quick: true,
        wrong: PATH,
      },
      ...landing(1),
    ],
  },
];

const CLOUD: Lesson[] = [
  {
    id: 'cloud',
    name: 'Flying in cloud',
    ...{ minutes: 7, from: 'bay', hour: NOON, help: assisted, view: 'inside' },
    sky: 'overcast',
    own: { low: 1, baseFt: 3200, windKt: 6, gustKt: 1, aloftKt: 12, thermals: 0, celsius: 17 },
    text: 'Trust the instruments, not your ears.',
    goals: ['Climb into the cloud', 'Hold heading and height for a minute', 'Turn by instruments'],
    begin: { at: { lat: 37.6, lon: -122.26, heightFt: 2700 }, course: 335, kt: 95 },
    steps: [
      {
        say: 'In a cloud there is no horizon, and the sense of balance lies: you feel straight while you turn. The artificial horizon in the middle of the panel does not lie. Look at it, then at one other dial, then at it again.',
        talk: true,
      },
      {
        say: 'Full power, nose up, 80 knots: climb into the cloud, wings level.',
        show: ['power'],
        read: ['speedKt', 'heightFt', 'bankDeg'],
        until: all(more('cloud', 0, 5), more('heightFt', 4000)),
        wrong: [
          { when: less('speedKt', 66), say: 'Too slow. Lower the nose.' },
          {
            when: any(less('bankDeg', -20), more('bankDeg', 20)),
            say: 'You are turning. Wings level.',
          },
        ],
      },
      {
        say: 'Level off here: nose to the line of the artificial horizon, power back to 60%.',
        show: ['power'],
        read: ['climbFpm', 'bankDeg', 'power'],
        until: all(within('climbFpm', -250, 250, 4), less('power', 78)),
      },
      {
        say: 'Now hold it for a minute: the same height, the same heading.',
        read: ['heightFt+', 'turnDeg+', 'bankDeg'],
        until: all(within('heightFt+', -220, 220, 60), within('turnDeg+', -15, 15, 60)),
        wrong: [
          { when: more('turnDeg+', 10), say: 'You have drifted right. A little left.' },
          { when: less('turnDeg+', -10), say: 'You have drifted left. A little right.' },
          { when: less('heightFt+', -150), say: 'You are sinking. Nose up a little.' },
          { when: more('heightFt+', 150), say: 'You are climbing. Nose down a little.' },
        ],
        again: [
          {
            when: any(
              less('turnDeg+', -45),
              more('turnDeg+', 45),
              less('heightFt+', -600),
              more('heightFt+', 600),
            ),
            say: 'That has slipped away, and you hardly felt it. That is what clouds do. Once more.',
          },
        ],
      },
      {
        say: 'A turn to the right, 90 degrees, with 15 degrees of bank, still at the same height.',
        read: ['turnDeg+', 'bankDeg', 'heightFt+'],
        until: all(
          more('turnDeg+', 82),
          within('bankDeg', -8, 8, 2),
          within('heightFt+', -350, 350),
        ),
        wrong: [
          { when: more('bankDeg', 28), say: 'Too steep. 15 degrees are enough.' },
          { when: less('heightFt+', -200), say: 'You are sinking. Nose up a little.' },
          { when: more('turnDeg+', 100), say: 'Far enough. Wings level.' },
        ],
      },
      {
        say: 'And down again, out of the cloud: power back to 30%, about 90 knots, wings level.',
        show: ['power'],
        read: ['speedKt', 'climbFpm', 'bankDeg'],
        until: less('cloud', 1, 3),
        wrong: [{ when: more('speedKt', 125), say: 'Too fast. Raise the nose gently.' }],
      },
    ],
  },
  {
    id: 'ils',
    name: 'ILS approach',
    ...{
      minutes: 8,
      from: 'KSFO',
      runway: 'KSFO 28R',
      hour: MORNING,
      help: assisted,
      view: 'inside',
    },
    sky: 'overcast',
    own: {
      low: 1,
      baseFt: 1000,
      seeMi: 5,
      windFrom: 290,
      windKt: 7,
      gustKt: 1,
      aloftFrom: 290,
      aloftKt: 12,
      thermals: 0,
      celsius: 13,
    },
    text: 'Two needles lead you out of the clouds to the runway.',
    goals: ['Both needles within three dots down to 400 ft', 'Land out of a low ceiling'],
    begin: { at: { past: -13500, side: 0, aboveFt: 1900 }, course: 0, kt: 85 },
    steps: [
      {
        say: 'You are in cloud, seven miles before San Francisco. Two radio beams lead down to runway 28R, and one instrument shows both: the upright needle left and right, the level one up and down. Fly toward the needles.',
        talk: true,
        point: 'courseKnob1',
      },
      {
        say: 'First the upright needle: keep it in the middle with very small turns. Stay at this height, and slow down to 80 knots.',
        read: ['needle', 'speedKt', 'heightFt'],
        until: all(within('needle', -0.35, 0.35, 8), within('speedKt', 70, 95)),
        wrong: [
          { when: less('needle', -0.35), say: 'The beam lies to the left. A little left.' },
          { when: more('needle', 0.35), say: 'The beam lies to the right. A little right.' },
          { when: more('speedKt', 98), say: 'Too fast. Less power.' },
        ],
      },
      {
        say: 'The level needle comes down from above. When it reaches the middle: flaps one step with [F], power back to about 35%, and go down with it.',
        show: ['power', 'flaps'],
        read: ['glide', 'needle', 'climbFpm'],
        until: all(within('glide', -0.4, 0.4, 5), less('climbFpm', -200)),
        again: [
          {
            when: less('glide', -1.05, 4),
            say: 'The beam is far below you. Once more, and go down earlier.',
          },
        ],
      },
      {
        say: 'Now both together. Power for the level needle, small turns for the upright one, 70 to 80 knots.',
        show: ['power'],
        read: ['needle', 'glide', 'speedKt', 'aglFt'],
        until: less('aglFt', 420),
        wrong: [
          TOO_SLOW,
          { when: less('needle', -0.45), say: 'A little left.' },
          { when: more('needle', 0.45), say: 'A little right.' },
          { when: less('glide', -0.45), say: 'The path lies below you. Less power.' },
          { when: more('glide', 0.45), say: 'The path lies above you. More power.' },
          { when: more('speedKt', 95), say: 'Too fast. Less power, nose up a little.' },
        ],
        again: [
          {
            when: any(less('needle', -1.05, 3), more('needle', 1.05, 3), more('glide', 1.05, 3)),
            say: 'A needle has left its scale. A real pilot goes around here. Once more.',
            back: 1,
          },
        ],
      },
      {
        say: 'There is the runway. Now look out, not at the needles, and land as usual.',
        read: ['speedKt', 'aglFt'],
        until: less('aglFt', 60),
        quick: true,
        wrong: PATH,
      },
      ...landing(2),
    ],
  },
];

const EXACT: Lesson[] = [
  {
    id: 'short',
    name: 'Short field landing',
    ...{ minutes: 5, from: 'KSQL', runway: 'KSQL 30', hour: EVENING, sky: 'clear', help: assisted },
    text: 'Every foot counts on 2,600 feet.',
    goals: ['Come in at 65 knots with full flaps', 'Stop within 1,500 ft'],
    begin: { final: 3000 },
    steps: [
      {
        say: 'Speed is distance: ten knots too much on the approach take hundreds of feet of runway. So you come in slower, with all the flaps, and brake at once.',
        talk: true,
      },
      {
        say: 'Flaps all the way down with [F].',
        show: ['flaps'],
        read: ['flapsDeg', 'speedKt'],
        until: more('flapsDeg', 27),
        wrong: [TOO_SLOW],
      },
      {
        say: 'Slow down to 65 knots, and hold the path: it takes more power than before, because the flaps brake.',
        show: ['power'],
        read: ['speedKt', 'pathFt', 'aglFt'],
        until: less('aglFt', 60),
        quick: true,
        wrong: [
          { when: less('speedKt', 57), say: 'Too slow. Nose down, more power.' },
          {
            when: more('speedKt', 74),
            say: 'Too fast for a short runway. Raise the nose a little.',
          },
          LEFT_OF,
          RIGHT_OF,
          LOW,
          HIGH,
        ],
      },
      {
        say: 'Over the first stripes take the power away with [S], raise the nose with short taps on [Down], and let it touch.',
        read: ['aglFt', 'pastFt'],
        until: more('down', 0),
        again: [
          { when: more('pastFt', 1200), say: 'You float too far. Once more, slower.', back: 2 },
        ],
      },
      {
        say: 'Brake hard: hold [Space] until you stand.',
        read: ['pastFt', 'groundKt'],
        until: all(
          less('groundKt', 2),
          more('landed', 0),
          more('onRunway', 0),
          less('pastFt', 1500),
        ),
        again: [
          {
            when: all(more('landed', 0), less('onRunway', 1)),
            say: 'That was not on the runway. Once more.',
            back: 3,
          },
          {
            when: all(more('down', 0), more('pastFt', 1500)),
            say: 'Past 1,500 feet. Touch down earlier and slower, and brake at once.',
            back: 3,
          },
        ],
      },
    ],
  },
];

/** The flight school of the Cardinal, in the order in which one learns best. Nothing is locked. */
export const SCHOOL: readonly Block[] = [
  { id: 'first', name: 'First steps', icon: 'start', lessons: FIRST },
  { id: 'engine', name: 'Engine', icon: 'engine', lessons: ENGINE },
  { id: 'field', name: 'Airfield', icon: 'field', lessons: FIELD },
  { id: 'safety', name: 'Safety', icon: 'safety', lessons: SAFETY },
  { id: 'way', name: 'Finding the way', icon: 'way', lessons: WAY },
  { id: 'cloud', name: 'Instruments', icon: 'cloud', lessons: CLOUD },
  { id: 'exact', name: 'Precision', icon: 'aim', lessons: EXACT },
];
export const LESSONS: readonly Lesson[] = SCHOOL.flatMap((b) => b.lessons);
