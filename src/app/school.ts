import { type Lesson, type Places, placesOf } from '../game/lesson.ts';
import { fromStrip, type Strip } from '../game/runways.ts';
import { DEG } from '../sim/math/geo.ts';
import { readChoice, toOwn, type WeatherChoice } from '../world/own-weather.ts';
import { KNOT, SKIES, type SkyKind } from '../world/weather.ts';
import type { FlightSetup } from './flight-link.ts';
import { approachTo, type FlightPlan, readPlan, startOf, STRIPS } from './flight-plan.ts';
import type { Start } from './start-places.ts';

/** A lesson, ready to begin. */
export interface Ready {
  lesson: Lesson;
  places: Places;
  strip: Strip | null;
  start: Start;
}

export const stripOf = (l: Lesson): Strip | null =>
  STRIPS.find((s) => `${s.airport} ${s.name}` === l.runway) ?? null;

export function planOf(l: Lesson): FlightPlan {
  const final = typeof l.begin === 'object' && 'final' in l.begin ? l.begin.final : null;
  return readPlan({ from: l.from, runway: l.runway?.split(' ')[1], final });
}

export function weatherOf(l: Lesson): WeatherChoice {
  const id = (l.sky in SKIES ? l.sky : 'fair') as SkyKind;
  if (!l.own) return readChoice({ id });
  return readChoice({ source: 'own', id, own: { ...toOwn(SKIES[id]), ...l.own } });
}

/** Everything a flight of this lesson begins with, as the map shows it. */
export const setupOf = (l: Lesson, paint: string): FlightSetup => ({
  ...{ plan: planOf(l), hour: l.hour, weather: weatherOf(l), help: { ...l.help } },
  ...{ cold: false, paint },
});

export function prepare(lesson: Lesson): Ready {
  const strip = stripOf(lesson);
  const places = placesOf(
    lesson,
    (p) => {
      if (!strip) throw new Error(`${lesson.id} has no runway`);
      return fromStrip(strip, p);
    },
    strip?.course ?? 0,
  );
  const { begin } = lesson;
  if (begin !== 'runway' && 'final' in begin) {
    return { lesson, places, strip, start: approachTo(strip!, begin.final, begin.side) };
  }
  if (begin === 'runway') {
    return { lesson, places, strip, start: startOf(planOf(lesson), { from: 0, kt: 0 }) };
  }
  const { at, course, kt, flaps = 0 } = begin;
  const seen = 'past' in at;
  const place = seen
    ? fromStrip(strip!, { past: at.past, side: at.side, above: at.aboveFt * 0.3048 })
    : { lat: at.lat * DEG, lon: at.lon * DEG, height: at.heightFt * 0.3048 };
  const heading = course * DEG + (seen ? strip!.course : 0);
  const flying = kt ? { calibrated: kt * KNOT, climb: 0, flaps } : null;
  return { lesson, places, strip, start: { at: place, heading, flying } };
}
