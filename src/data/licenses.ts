import type { Book, License, Skill, Touch } from '../game/career.ts';
import type { Flight } from '../game/logbook.ts';
import { HELP, type HelpLevel, LEVELS } from '../sim/flight/help.ts';
import { CHALLENGES } from './challenges.ts';
import { SCHOOL } from './lessons.ts';
import { REGION } from './map/index.ts';

const NM = 1852;
/** Skies in which one does not fly for the view. */
const ROUGH = new Set(['overcast', 'rain', 'fog', 'snow', 'showers', 'storm']);
/** Shares of an approach below 500 ft that count as steady. */
const STEADY = 0.8;

const block = (...ids: string[]) =>
  SCHOOL.filter((b) => ids.includes(b.id)).flatMap((b) => b.lessons.map((l) => l.id));

/** With this level of help or less. */
const with_ = (least: HelpLevel) => (t: { level: HelpLevel }) =>
  LEVELS.indexOf(t.level) >= LEVELS.indexOf(least);

const place = (ident: string | null) => REGION.airports.find((a) => a.ident === ident);
/** Way between two airports, nautical miles; 0 when one is unknown. */
export function between(from: string | null, to: string | null): number {
  const [a, b] = [place(from), place(to)];
  if (!a || !b) return 0;
  const rad = Math.PI / 180;
  const north = (b.lat - a.lat) * rad;
  const east = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return (Math.hypot(north, east) * 6_371_000) / NM;
}
/** Way from the airport of the start, when it began on the ground and nobody went back in time. */
const tripTo = (f: Flight, airport: string | null): number =>
  f.air || f.rewinds || f.lesson || f.challenge ? 0 : between(f.from, airport);

const lessons = (name: string, ids: readonly string[]): Skill => ({
  ...{ name, need: ids.length, unit: 'lessons' },
  reached: (b) => ids.filter((id) => b.lessons.has(id)).length,
  go: { lesson: ids[0]! },
});
const landings = (name: string, need: number, fits: (t: Touch) => boolean): Skill => ({
  ...{ name, need, go: 'map' },
  reached: (b) => b.touches.filter(fits).length,
});
const airports = (name: string, need: number, fits: (t: Touch) => boolean): Skill => ({
  ...{ name, need, go: 'map' },
  reached: (b) => new Set(b.touches.filter(fits).map((t) => t.landing.airport)).size,
});
const trip = (name: string, need: number, least: HelpLevel): Skill => ({
  ...{ name, need, unit: 'nautical miles', go: 'map' },
  reached: (b) => {
    const far = b.touches.filter(with_(least)).map((t) => tripTo(t.flight, t.landing.airport));
    return Math.floor(Math.max(0, ...far));
  },
});
/** Medals of at least silver in these challenges. */
const medals = (name: string, ids: readonly string[], least: HelpLevel): Skill => ({
  ...{ name, need: ids.length, go: { challenge: ids[0]! } },
  reached: (b: Book) =>
    ids.filter((id) => {
      const silver = CHALLENGES.find((c) => c.id === id)!.medals[1]!;
      return b.flights.some(({ challenge: c }) => {
        if (c?.id !== id || c.points === null || c.points < silver) return false;
        return c.level in HELP && with_(least)({ level: c.level as HelpLevel });
      });
    }).length,
});

const flown = with_('assisted');
const alone = with_('real');

/** All of them are open to everybody at any time: a license says what somebody can, and locks nothing. */
export const LICENSES: readonly License[] = [
  {
    id: 'student',
    name: 'Student pilot',
    text: 'You can take off, fly where you want and come down in one piece.',
    skills: [
      lessons('First steps in the school', block('first')),
      lessons('Takeoff, pattern and landing in the school', ['takeoff', 'pattern', 'landing']),
      landings('Landings on a runway', 3, () => true),
      landings('Landing with 60 points', 1, (t) => t.points >= 60),
    ],
  },
  {
    id: 'private',
    name: 'Private pilot',
    text: 'You can take friends along: in wind, over a distance, and when something fails. From here on the co-pilot is on Assisted or Real.',
    skills: [
      lessons('Airfield and Safety in the school', block('field', 'safety')),
      landings('Landings with 75 points', 5, (t) => flown(t) && t.points >= 75),
      landings(
        'Landing with 8 knots of wind from the side and 65 points',
        1,
        (t) => flown(t) && Math.abs(t.landing.crosswindKt) >= 8 && t.points >= 65,
      ),
      airports('Airports with a landing', 4, flown),
      trip('Longest trip to another airport, in one go', 25, 'assisted'),
    ],
  },
  {
    id: 'instrument',
    name: 'Instrument pilot',
    text: 'You find the runway when nobody can see it. The co-pilot is on Assisted or Real.',
    skills: [
      lessons('Radio navigation, cloud and landing by instruments in the school', [
        'vor',
        ...block('cloud'),
      ]),
      landings(
        'Steady approaches from 5 miles or more',
        3,
        ({ level, landing: l, flight: f }) =>
          flown({ level }) &&
          (f.final ?? 0) > 4.9 * NM &&
          Math.min(l.steady.speed, l.steady.path, l.steady.setup) >= STEADY,
      ),
      landings(
        'Landings under a gray sky or in rain with 70 points',
        3,
        (t) => flown(t) && ROUGH.has(t.flight.sky) && t.points >= 70,
      ),
      medals('Silver in "Under a low ceiling"', ['low'], 'assisted'),
    ],
  },
  {
    id: 'commercial',
    name: 'Commercial pilot',
    text: 'You fly so well that others pay for it. All of it with the co-pilot on Real.',
    skills: [
      lessons('The whole Flight School', [
        ...new Set(SCHOOL.flatMap((b) => b.lessons.map((l) => l.id))),
      ]),
      landings('Landings with 85 points', 10, (t) => alone(t) && t.points >= 85),
      airports('Airports with a landing', 8, alone),
      trip('Longest trip to another airport, in one go', 40, 'real'),
      medals(
        'Silver on the spot, on the short field and without engine',
        ['spot', 'short', 'glide'],
        'real',
      ),
    ],
  },
  {
    id: 'night',
    name: 'Night rating',
    text: 'You land when only the lamps show where the ground is. The co-pilot is on Assisted or Real.',
    rating: true,
    skills: [
      lessons('Night flying in the school', ['night']),
      landings(
        'Landings at night with 70 points',
        3,
        (t) => flown(t) && !!t.landing.night && t.points >= 70,
      ),
      airports('Airports with a landing at night', 2, (t) => flown(t) && !!t.landing.night),
    ],
  },
];
