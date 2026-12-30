/** What each key, button and stick does, in words. */
type Rows = readonly (readonly [key: string, does: string])[];

export const KEYS: Rows = [
  ['Up, Down', 'Nose down, nose up'],
  ['Left, Right', 'Bank and turn'],
  ['W, S', 'More power, less power'],
  ['A, D', 'Rudder, steering on the ground'],
  ['F, V', 'Flaps down, flaps up'],
  ['Space', 'Brakes'],
  ['C, drag', 'Change the view, look around'],
  ['+, -', 'Closer, wider'],
  ['Tab', 'More readings; with Shift fewer'],
  ['Z, Y', 'Small map, levers'],
  ['Esc, P', 'Pause'],
  ['R', 'Start again'],
  ['Backspace', 'Go back ten seconds'],
  ['J', 'Change weather and picture'],
  ['[, ]', 'Move the sun back, forward'],
  ['L', 'Relaxed, Assisted or Real'],
  ['H', 'Landing light'],
  ['B', 'See the air, the lift on the wing, neither'],
  ['9', 'Tablet with map and route'],
  ['U', 'Natural or cinematic look'],
  ['O', 'Sound on, off'],
  ['Y', 'Hold to talk on the radio, if switched on in the settings'],
  ['Enter', 'Radio: what you can say now, then a number; Enter again to type'],
  ['M, K', 'Mark a moment, save the flight'],
  ['I', 'Measurements'],
];
export const KEYS_REAL: Rows = [
  ['T, G', 'Trim nose up, nose down'],
  ['Q, E', 'Propeller slower, faster'],
  ['X', 'Cowl flaps open, closed'],
];
export const KEYS_COCKPIT: Rows = [
  ['Point, click', 'Shows a control, moves it'],
  ['Wheel, pull', 'Turns knobs, pulls levers'],
  ['Click a dial', 'Looks at it closely, and back'],
  ['1', 'Show all controls'],
  ['2', 'Checklist'],
  ['3', 'Start the engine by itself'],
  ['4', 'Hide the yokes'],
  ['5', 'Autopilot: hold heading and height'],
  ['6', 'Stations nearby, for NAV 1'],
  ['7, 9', 'GPS or tablet up close, and back'],
  ['8', 'Failures: break and repair things'],
];
export const MOUSE: Rows = [
  ['Wheel', 'More power, less power'],
  ['Right button', 'Look around'],
  ['N', 'Mouse on, mouse off'],
];
export const MOUSE_AIM: Rows = [['Move', 'Point where you want to fly']];
export const MOUSE_YOKE: Rows = [
  ['Move', 'Moves the yoke, back is nose up'],
  ['Click', 'Yoke to the middle'],
];
export const PAD: Rows = [
  ['Left stick', 'Nose and bank'],
  ['Right stick', 'Look around'],
  ['Triggers', 'Right for more power, left for less'],
  ['Shoulders', 'Rudder, steering on the ground'],
  ['Pad up, down', 'Trim the nose'],
  ['Pad left, right', 'Flaps up, flaps down'],
  ['Bottom button', 'Brakes'],
  ['Top, left button', 'Change the view, open the radio'],
  ['Press left stick', 'Hand for the controls in the cockpit'],
];
