/*
 * The Cardinal in numbers that a pilot looks up. For simulation only, not for real flying. From the
 * pilot's operating handbook of 1977: at 2,500 lb, at sea level on a standard day, unless a line says
 * otherwise. Speeds are those on the dial, in knots.
 */

type Rows = readonly (readonly [what: string, value: string, note: string])[];

export const CARDINAL_SPEEDS: Rows = [
  ['Lift the nose wheel', '50 to 55', 'Takeoff, flaps up or 10°'],
  ['First climb', '65 to 75', 'Until all obstacles are behind'],
  ['Climb', '75 to 85', 'Good view, cool engine'],
  ['Approach', '60 to 70', 'With flaps; the green band on the scale'],
  ['Glide without engine', '75', 'Farthest for every foot of height'],
  ['Flaps to 10°', 'below 115', ''],
  ['Flaps beyond 10°', 'below 90', 'End of the white arc'],
  ['Stall, flaps up', '54', 'Beginning of the green arc'],
  ['Stall, flaps 30°', '45', 'Beginning of the white arc'],
  ['Only in smooth air', '138 to 167', 'Yellow arc'],
  ['Never faster than', '167', 'Red line'],
];

export const CARDINAL_FIGURES: Rows = [
  ['Engine', '180 hp', 'Lycoming O-360, four cylinders, propeller of constant speed'],
  ['Seats', '4', ''],
  [
    'Weight, empty and at most',
    '1,560 and 2,500 lb',
    'Here: two people, tanks three quarters full',
  ],
  ['Fuel', '49 gallons', 'Two tanks in the wings, half a gallon in each is out of reach'],
  ['Top speed', '139 knots', ''],
  ['Cruise', '130 knots', '75% power at 10,000 ft'],
  ['Climb', '840 ft/min', 'At 79 knots'],
  ['Ceiling', '14,600 ft', ''],
  ['Takeoff', '750 ft', '1,400 ft to pass over 50 ft'],
  ['Landing', '600 ft', '1,220 ft from 50 ft above'],
];
