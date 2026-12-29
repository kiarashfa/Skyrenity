import { expect, it } from 'vitest';
import { readFlight, writeFlight } from '../../src/app/flight-link.ts';
import { type FlightPlan, readPlan, type Via, wayBetween } from '../../src/app/flight-plan.ts';
import {
  bandsOf,
  bestPlace,
  crossed,
  goodHeight,
  inside,
  legsOf,
  ownPoint,
  PASSED,
  placesOn,
  profileOf,
  stopsOf,
  tooLow,
  totalsOf,
} from '../../src/app/route.ts';
import { AIRSPACE } from '../../src/data/map/airspace.ts';
import { REGION } from '../../src/data/map/index.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { readChoice } from '../../src/world/own-weather.ts';
import { blow, SKIES } from '../../src/world/weather.ts';

const via = (...ids: string[]): Via[] => ids.map((id) => PASSED.find((p) => p.id === id)!);
const plan = (from: string, to: string | null, ...ids: string[]): FlightPlan => ({
  ...{ from, runway: null, to, final: null },
  via: via(...ids),
});
const calm = { ...SKIES.fair, windE: 0, windS: 0, aloftE: 0, aloftS: 0, highE: 0, highS: 0 };
const flat = () => 0;

it('every place to fly over lies on the map and has a name of its own', () => {
  const deg = 180 / Math.PI;
  for (const p of PASSED) {
    expect(p.lon, p.name).toBeGreaterThan(REGION.west * deg);
    expect(p.lon, p.name).toBeLessThan(REGION.east * deg);
    const v = Math.asinh(Math.tan(p.lat / deg));
    expect(v > REGION.south && v < REGION.north, p.name).toBe(true);
    expect(p.id.length).toBeLessThanOrEqual(5);
  }
  expect(new Set(PASSED.map((p) => p.id)).size).toBe(PASSED.length);
});

it('the legs follow the plan, and the wind changes heading and time', () => {
  const stops = stopsOf(plan('KHAF', 'KDVO', 'GGATE'));
  expect(stops.map((s) => s.id)).toEqual(['KHAF', 'GGATE', 'KDVO']);
  const legs = legsOf(stops, calm, 3000);
  expect(legs).toHaveLength(2);
  expect(legs[0]!.nm).toBeCloseTo(wayBetween(stops[0]!, stops[1]!).nm, 6);
  expect(legs[0]!.heading).toBeCloseTo(legs[0]!.course, 6);
  expect(legs[0]!.minutes).toBeCloseTo((legs[0]!.nm / 120) * 60, 6);
  // Wind from the west: to the north the nose has to point to the left.
  const [aloftE, aloftS] = blow(270, 30);
  const west = { ...calm, aloftE, aloftS, highE: aloftE, highS: aloftS };
  const north = legsOf(stops, west, 3000)[0]!;
  const off = ((north.heading - north.course + 540) % 360) - 180;
  expect(off).toBeLessThan(-8);
  expect(off).toBeGreaterThan(-16);
  // With the wind behind it goes faster, against it slower, by as much as it blows.
  const [a, b] = [stopsOf(plan('KHAF', 'KLVK')), stopsOf(plan('KLVK', 'KHAF'))];
  const [east, back] = [legsOf(a, west, 3000)[0]!, legsOf(b, west, 3000)[0]!];
  expect(east.kt).toBeGreaterThan(143);
  expect(back.kt).toBeLessThan(97);
  const t = totalsOf(legs);
  expect(t.minutes).toBeGreaterThan(15);
  expect(t.gallons).toBeGreaterThan(3);
  expect(t.gallons).toBeLessThan(6);
});

it('the profile climbs, stays and sinks to the runway', () => {
  const p = profileOf(stopsOf(plan('KHAF', 'KLVK')), 4500, flat);
  const flown = p.slices.map((s) => s.flownFt);
  expect(flown[0]).toBeCloseTo(66, -2);
  expect(Math.max(...flown)).toBe(4500);
  expect(flown.at(-1)).toBeCloseTo(400, -2);
  expect(p.slices.at(-1)!.nm).toBeCloseTo(p.nm, 6);
  expect(p.marks.map((m) => m.name)).toEqual(['Half Moon Bay', 'Livermore']);
  expect(tooLow(p)).toBe(false);
  // Without an airport at its end the flight stays up.
  const over = profileOf(stopsOf(plan('KHAF', null, 'GGATE')), 2500, flat);
  expect(over.slices.at(-1)!.flownFt).toBe(2500);
  // From a start in the air it goes to its height from there.
  const air = profileOf(stopsOf(plan('bay', 'KHAF')), 1500, flat);
  expect(air.slices[0]!.flownFt).toBeGreaterThan(2500);
});

it('a hill in the way is noticed, and the good height clears it', () => {
  const stops = stopsOf(plan('KHAF', 'KLVK'));
  const middle = (stops[0]!.lon + stops[1]!.lon) / 2;
  const hill = (_: number, lon: number) => (Math.abs(lon - middle) < 0.05 ? 900 : 0);
  expect(tooLow(profileOf(stops, 2500, hill))).toBe(true);
  const good = goodHeight(stops, hill);
  expect(good).toBeGreaterThan(900 / 0.3048 + 1000);
  expect(tooLow(profileOf(stops, good, hill))).toBe(false);
  // Eastbound: odd thousands and five hundred, once it is high over the ground.
  expect(good % 2000).toBe(1500);
  expect(goodHeight(stopsOf(plan('KLVK', 'KHAF')), hill) % 2000).toBe(500);
});

it('knows the airspace of a place and of a flight', () => {
  const at = (lat: number, lon: number) =>
    AIRSPACE.filter((a) => inside(a.ring, lat, lon)).map((a) => `${a.kind} ${a.lowFt}`);
  expect(at(37.6188, -122.375)).toContain('B 0');
  expect(at(37.7213, -122.2208)).toContain('C 0');
  expect(at(37.5136, -122.5011)).not.toContain('B 0');
  const stops = stopsOf(plan('KHAF', 'KDVO', 'GGATE'));
  const names = (ft: number) =>
    crossed(bandsOf(profileOf(stops, ft, flat), AIRSPACE)).map((x) => `${x.name} ${x.kind}`);
  expect(names(5500)).toContain('San Francisco B');
  const low = stopsOf(plan('KHAF', 'KDVO', 'DEVIL', 'BONIT'));
  expect(crossed(bandsOf(profileOf(low, 1000, flat), AIRSPACE)).map((x) => x.kind)).not.toContain(
    'B',
  );
});

it('a new point goes where the way grows the least', () => {
  const stops = stopsOf(plan('KHAF', 'KLVK', 'GGATE', 'DIABL'));
  expect(bestPlace(stops, true, via('BONIT')[0]!)).toBe(0);
  expect(bestPlace(stops, true, via('ANGEL')[0]!)).toBe(1);
  expect(bestPlace(stopsOf(plan('KHAF', null)), false, via('GGATE')[0]!)).toBe(0);
  expect(bestPlace(stopsOf(plan('KHAF', null, 'GGATE')), false, via('REYES')[0]!)).toBe(1);
  const first = ownPoint(37.7, -122.5, []);
  expect(ownPoint(37.8, -122.5, [first]).name).toBe('Point 2');
});

it('goes into the GPS as places', () => {
  const places = placesOn(plan('KHAF', 'KDVO', 'GGATE', 'KSQL'));
  expect(places.map((p) => [p.id, p.kind])).toEqual([
    ['GGATE', 'point'],
    ['KSQL', 'airport'],
    ['KDVO', 'airport'],
  ]);
});

it('survives a link and the store, and drops what makes no sense', async () => {
  const p = readPlan({ ...plan('KHAF', 'KHAF', 'GGATE', 'DEVIL'), cruiseFt: 2500 });
  // A round trip needs a place on the way.
  expect(p.to).toBe('KHAF');
  expect(readPlan(plan('KHAF', 'KHAF')).to).toBeNull();
  const setup = {
    ...{ plan: p, hour: 19, cold: false, paint: 'x', help: HELP.real },
    weather: readChoice(null),
  };
  const back = await readFlight(await writeFlight(setup));
  expect(back !== null && back !== 'newer' && back.setup.plan).toEqual(p);
  const bad = [{ id: 'X' }, null, { id: 'A', name: 'Far', lat: 10, lon: 10 }];
  expect(readPlan({ ...p, via: bad, cruiseFt: 90_000 })).toEqual({
    ...{ from: 'KHAF', runway: null, to: null, final: null },
  });
});
