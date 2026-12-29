import { type Challenge, gatesOf, leaderPath, type TaskPlaces } from '../game/challenge.ts';
import { Ghost } from '../game/ghost.ts';
import { fromStrip, type Strip } from '../game/runways.ts';
import type { Help } from '../sim/flight/help.ts';
import { DEG } from '../sim/math/geo.ts';
import { fromOwn, readChoice, toOwn, type WeatherChoice } from '../world/own-weather.ts';
import { KNOT, SKIES, type SkyKind, type Weather } from '../world/weather.ts';
import type { FlightSetup } from './flight-link.ts';
import { approachTo, type FlightPlan, readPlan, startOf, STRIPS } from './flight-plan.ts';
import type { Start } from './start-places.ts';

/** A challenge, ready to begin. */
export interface ReadyTask {
  task: Challenge;
  places: TaskPlaces;
  strip: Strip | null;
  start: Start;
  /** The aircraft to fly beside. */
  leader: Ghost | null;
}

const FT = 0.3048;
const stripNamed = (name: string | undefined): Strip | null =>
  STRIPS.find((s) => `${s.airport} ${s.name}` === name) ?? null;

export const planOfTask = (c: Challenge): FlightPlan => {
  const final = typeof c.begin === 'object' && 'final' in c.begin ? c.begin.final : null;
  return readPlan({ from: c.from, runway: c.runway?.split(' ')[1], final });
};

const skyNamed = (sky: string, own?: Readonly<Record<string, number>>): WeatherChoice => {
  const id = (sky in SKIES ? sky : 'fair') as SkyKind;
  if (!own || !Object.keys(own).length) return readChoice({ id });
  return readChoice({ source: 'own', id, own: { ...toOwn(SKIES[id]), ...own } });
};
export const weatherOfTask = (c: Challenge): WeatherChoice => skyNamed(c.sky, c.own);
/** What the weather becomes on the way. */
export function turnedWeather(c: Challenge): Weather | null {
  if (!c.turns) return null;
  const choice = skyNamed(c.turns.sky, c.turns.own);
  return choice.source === 'own' ? fromOwn(choice.own) : SKIES[choice.id];
}

export const setupOfTask = (c: Challenge, help: Help, paint: string): FlightSetup => ({
  ...{ plan: planOfTask(c), hour: c.hour, weather: weatherOfTask(c), help: { ...help } },
  ...{ cold: false, paint },
});

export function prepareTask(task: Challenge): ReadyTask {
  const strip = stripNamed(task.to);
  const from = stripNamed(task.runway) ?? strip;
  const { sign, begin } = task;
  const places: TaskPlaces = {
    gates: gatesOf(task.gates ?? []),
    sign: sign
      ? {
          name: sign.name,
          at:
            'lat' in sign
              ? { lat: sign.lat * DEG, lon: sign.lon * DEG, height: sign.heightFt * FT }
              : fromStrip(strip!, { past: sign.past, side: sign.side, above: sign.aboveFt * FT }),
        }
      : null,
  };
  const leader = task.leader ? Ghost.of(leaderPath(task.leader)) : null;
  const ready = (start: Start): ReadyTask => ({ task, places, strip, start, leader });
  if (begin === 'runway') return ready(startOf(planOfTask(task), { from: 0, kt: 0 }));
  if ('final' in begin) return ready(approachTo(from!, begin.final, begin.side));
  const { at, course, kt, flaps = 0 } = begin;
  const seen = 'past' in at;
  return ready({
    at: seen
      ? fromStrip(from!, { past: at.past, side: at.side, above: at.aboveFt * FT })
      : { lat: at.lat * DEG, lon: at.lon * DEG, height: at.heightFt * FT },
    heading: course * DEG + (seen ? from!.course : 0),
    flying: { calibrated: kt * KNOT, climb: 0, flaps },
  });
}
