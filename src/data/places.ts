/** The start places as the pages show them; `app/starts.ts` holds how the aircraft begins there. */
export const PLACES = [
  {
    id: 'runway',
    name: 'San Francisco, runway 28R',
    text: 'A long runway by the Bay, ready to take off',
    airport: 'KSFO',
    facts: ['Runway 28R', '11,870 by 200 ft', 'Takeoff to the west'],
  },
  {
    id: 'sanCarlos',
    name: 'San Carlos, runway 30',
    text: 'A small field on the Bay, 2,621 feet long',
    airport: 'KSQL',
    facts: ['Runway 30', '2,621 by 75 ft', 'Takeoff to the northwest, along the Bay'],
  },
  {
    id: 'halfMoonBay',
    name: 'Half Moon Bay, runway 30',
    text: 'A quiet, wide runway by the ocean',
    airport: 'KHAF',
    facts: ['Runway 30', '5,000 by 150 ft', 'Takeoff to the northwest, along the coast'],
  },
  {
    id: 'bay',
    name: 'Over the Bay',
    text: 'At 3,000 ft, with the city ahead',
    airport: null,
    facts: ['In the air at 3,000 ft', 'Heading northwest', 'The city lies ahead'],
  },
  {
    id: 'gate',
    name: 'Golden Gate',
    text: 'Low over the ocean, toward the strait',
    airport: null,
    facts: ['In the air at 1,700 ft', 'Heading northeast', 'The bridge lies ahead'],
  },
  {
    id: 'final',
    name: 'Approach to San Francisco',
    text: 'Lined up with runway 28R, flaps 15',
    airport: 'KSFO',
    facts: ['Runway 28R ahead', '11,870 by 200 ft', 'Flaps 15, coming down'],
  },
  {
    id: 'coast',
    name: 'Approach to Half Moon Bay',
    text: 'Lined up with runway 30, flaps 15',
    airport: 'KHAF',
    facts: ['Runway 30 ahead', '5,000 by 150 ft', 'Flaps 15, coming down'],
  },
] as const;

export type PlaceId = (typeof PLACES)[number]['id'];

/** Short pieces of flying knowledge for the time while the world loads. */
export const KNOWLEDGE = [
  'Aircraft take off and land into the wind. The wing then flies at a lower speed over the ground, and the runway seems longer.',
  'A runway carries its compass heading without the last digit: runway 28 points to about 280 degrees. At the other end it is runway 10.',
  'Power makes you climb. Pulling up without it only trades speed for height, and only for a short while.',
  'A wing stalls because it meets the air at too steep an angle. That can happen at any speed. The cure is always the same: nose down first.',
  'In a level turn with 60 degrees of bank you weigh twice as much, and the wing stalls at a speed 41 percent higher.',
  'Four lights beside the runway show the way down. Two white and two red: just right. All red: too low.',
  'On the ground a light aircraft is steered with the feet. The yoke does nothing until air flows over the wings.',
  'Trim takes the force out of the yoke. Set the speed you want first, then trim until the aircraft holds it by itself.',
  'Flaps let the wing fly slower and add drag. The approach gets steeper without getting faster.',
  'The propeller lever works like a gear: high revolutions for takeoff, fewer for a quiet cruise.',
  'In summer hot air rises inland and draws cool ocean air through the Golden Gate. The fog comes along with it.',
  'The towers of the Golden Gate Bridge stand 746 feet above the water. Know the height of what is ahead of you.',
  'Under a growing cloud the air rises, between the clouds it sinks. Glider pilots cross whole countries that way.',
  'In a wind from the side the nose points a little into it, and the aircraft still flies straight along the runway line.',
  'A windsock stands straight out at 15 knots. If it hangs, there is hardly any wind.',
  'Behind a hill the wind tumbles. On the side it blows against, the air rises and carries you up.',
  'Look outside most of the time. The horizon tells you more about your aircraft than any dial.',
] as const;
