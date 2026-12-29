import { describe, expect, it } from 'vitest';
import {
  flightFile,
  type FlightSetup,
  readFlight,
  readFlightFile,
  type SharedFlight,
  writeFlight,
} from '../../src/app/flight-link.ts';
import { readPlan, startOf, STRIPS } from '../../src/app/flight-plan.ts';
import { hourOf, NOW, timeOf } from '../../src/data/hours.ts';
import { Ghost, type GhostPoint } from '../../src/game/ghost.ts';
import { onStrip } from '../../src/game/runways.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { geoDeg } from '../../src/sim/math/geo.ts';
import { readChoice } from '../../src/world/own-weather.ts';

const setup = (change: Partial<FlightSetup> = {}): FlightSetup => ({
  plan: readPlan({ from: 'KSQL', runway: '30', to: 'KHAF' }),
  ...{ hour: 27.4, weather: readChoice({ id: 'broken' }), help: { ...HELP.real } },
  ...{ cold: true, paint: 'pacific', ...change },
});
const open = async (text: string) => (await readFlight(text)) as SharedFlight;
const way: GhostPoint[] = Array.from({ length: 400 }, (_, k) => ({
  ...{ t: k / 4, at: geoDeg(37.5 + k * 1e-4, -122.2, 300 + Math.sin(k / 30) * 40) },
  ...{ heading: 0, pitch: 0, bank: 0, flaps: 0 },
}));

describe('a flight in a link', () => {
  it('comes out as it went in', async () => {
    const own = readChoice({ id: 'rain' }).own;
    for (const s of [
      setup(),
      setup({ hour: NOW, weather: readChoice({ source: 'live' }) }),
      setup({ weather: { ...readChoice({ source: 'own', own }) }, cold: false }),
      setup({ help: { ...HELP.assisted, rudder: false, guard: 'off' } }),
      setup({ plan: readPlan({ from: 'KHAF', runway: '30', final: 2600 }), hour: 4590.25 }),
    ]) {
      const { setup: back, ghost, damaged } = await open(`#${await writeFlight(s)}`);
      expect(back.plan).toEqual(s.plan);
      expect(back.help).toEqual(s.help);
      expect([back.hour, back.cold, back.weather.source]).toEqual([
        s.hour,
        s.cold,
        s.weather.source,
      ]);
      if (s.weather.source === 'own') expect(back.weather.own).toEqual(s.weather.own);
      else if (s.weather.source === 'preset') expect(back.weather.id).toBe(s.weather.id);
      expect([ghost, damaged]).toEqual([null, false]);
    }
  });

  it('carries a ghost and its points', async () => {
    const g = Ghost.of(way)!;
    const text = await writeFlight(setup(), g, 84);
    expect(text).toMatch(/^[\w=&.%-]+$/);
    const f = await open(text);
    expect(f.points).toBe(84);
    expect(f.ghost!.at(50)).toEqual(g.at(50));
    expect(await open(readFlightFile(flightFile(text))!)).toEqual(f);
  });

  it('survives what others write', async () => {
    expect(await readFlight('')).toBeNull();
    expect(await readFlight('top')).toBeNull();
    expect(await readFlight('v=2&from=KSQL')).toBe('newer');
    const odd = await open(
      'v=1&from=zzz&runway=99&final=-5&hour=x&sky=constructor&help=2222&paint=no&points=1000',
    );
    expect(odd.setup.plan).toEqual({ from: 'gate', runway: null, to: null, final: null });
    expect(odd.setup.hour).toBe(26.2);
    expect(odd.setup.weather.id).toBe('fair');
    expect(odd.setup.help).toEqual(HELP.assisted);
    expect(odd.points).toBeNull();
    const cut = (await writeFlight(setup(), Ghost.of(way))).slice(0, -40);
    expect(await open(cut)).toMatchObject({ ghost: null, damaged: true });
    for (const t of ['', '{}', '[1', '{"format":"other","flight":"v=1"}']) {
      expect(readFlightFile(t)).toBeNull();
    }
  });

  it('does not unpack a bomb', async () => {
    const zip = new Blob([new Uint8Array(20_000_000)])
      .stream()
      .pipeThrough(new CompressionStream('deflate-raw'));
    const small = Buffer.from(await new Response(zip).arrayBuffer()).toString('base64url');
    expect(await open(`v=1&from=gate&ghost=${small}`)).toMatchObject({ damaged: true });
  });
});

it('begins on the way down to a runway', () => {
  const strip = STRIPS.find((s) => s.airport === 'KSQL' && s.name === '30')!;
  const start = startOf(readPlan({ from: 'KSQL', runway: '30', final: 2600 }), { from: 0, kt: 0 });
  expect(onStrip(strip, start.at).past).toBeCloseTo(-2600, 0);
  expect(start.flying).not.toBeNull();
  // Without a runway there is nothing to come down to.
  expect(readPlan({ from: 'gate', final: 2600 }).final).toBeNull();
});

it('finds the hour of a time', () => {
  for (const h of [12.85, 26.2, 4590.25]) expect(hourOf(timeOf(h))).toBeCloseTo(h, 2);
});
