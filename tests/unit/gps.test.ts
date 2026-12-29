import { describe, expect, it } from 'vitest';
import list from '../../src/data/stations/bay.json';
import { GpsUnit } from '../../src/app/gps-unit.ts';
import { AIRCRAFT, FUEL, LOAD } from '../../src/app/starts.ts';
import { CARDINAL_SYSTEMS } from '../../src/data/aircraft/cessna-177b-systems.ts';
import { lineBox, SCREEN } from '../../src/render/cockpit/gps-screen.ts';
import { flatWorld } from '../../src/sim/flight/air.ts';
import { Assist, noWishes } from '../../src/sim/flight/assist.ts';
import { HELP } from '../../src/sim/flight/help.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { DEG, type Geo, geoDeg, LocalFrame } from '../../src/sim/math/geo.ts';
import { Avionics } from '../../src/sim/nav/avionics.ts';
import { Gps, placesOf, turnLead } from '../../src/sim/nav/gps.ts';
import { geoOf, NM } from '../../src/sim/nav/waves.ts';
import { Systems } from '../../src/sim/systems/systems.ts';

const places = placesOf(list);
const find = (id: string) => places.find((p) => p.id === id)!;
/** Beside a place: nautical miles east and north. */
const by = (p: { at: readonly number[] }, east: number, north: number): Geo =>
  new LocalFrame({ ...geoOf(p.at), height: 0 }).toGeo({ x: east * NM, y: 900, z: -north * NM });
const still = { x: 0, y: 0, z: 0 };

describe('satellite navigation', () => {
  it('measures distance, direction and time to a place', () => {
    const gps = new Gps();
    const to = find('KSQL');
    gps.step(by(to, 0, 10), { x: 0, y: 0, z: 50 });
    gps.direct(to);
    expect(gps.leg!.nm).toBeCloseTo(10, 2);
    expect(Math.abs(gps.leg!.bearing) / DEG).toBeCloseTo(180, 1);
    expect(gps.leg!.seconds).toBeCloseTo((10 * NM) / 50, 0);
    expect(gps.leg!.cross).toBeCloseTo(0, 3);
    // Going south, east is to the left.
    gps.step(by(to, 0.5, 6), { x: 0, y: 0, z: 50 });
    expect(gps.leg!.cross).toBeCloseTo(-0.5, 2);
    gps.step(by(to, 0, -1), { x: 0, y: 0, z: 50 });
    expect(gps.leg!.passed).toBe(true);
    expect(gps.leg!.seconds).toBeNull();
  });

  it('begins a turn as early as a turn of three degrees a second needs, but not too early', () => {
    const speed = 119 * 0.514444;
    expect(turnLead(speed, 92 * DEG) / NM).toBeCloseTo(0.65, 1);
    expect(turnLead(speed, -46 * DEG) / NM).toBeCloseTo(0.27, 1);
    expect(turnLead(speed, 171 * DEG) / speed).toBeCloseTo(60, 6);
  });

  it('keeps its plan in order when places come and go', () => {
    const gps = new Gps();
    gps.step(by(find('KSFO'), 5, 5), still);
    for (const id of ['KSFO', 'KSQL', 'KPAO', 'KPAO']) gps.add(find(id));
    expect(gps.plan.map((p) => p.id)).toEqual(['KSFO', 'KSQL', 'KPAO']);
    gps.direct(find('KSQL'));
    expect([gps.index, gps.leg!.to.id]).toEqual([1, 'KSQL']);
    gps.remove(0);
    expect([gps.index, gps.leg!.to.id]).toEqual([0, 'KSQL']);
    gps.remove(0);
    expect(gps.leg!.to.id).toBe('KPAO');
    gps.direct(find('KHAF'));
    expect(gps.plan.map((p) => p.id)).toEqual(['KHAF']);
    gps.clear();
    expect(gps.leg).toBeNull();
  });

  it('leads the autopilot around the corners of a plan', () => {
    const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
    const [a, b, c] = ['KSFO', 'KSQL', 'KHWD'].map(find);
    const start = by(a!, -3, 4);
    const at = { lat: start.lat, lon: start.lon, height: 900 };
    model.place(at, { heading: 140 * DEG, pitch: 0, bank: 0 }, 55, 0, 2300);
    const assist = new Assist();
    assist.help = HELP.assisted;
    assist.reset(model);
    const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
    systems.reset(model);
    const avionics = new Avionics();
    avionics.use(list);
    const { gps, autopilot } = avionics;
    avionics.step(model, systems, 0);
    for (const p of [a!, b!, c!]) gps.add(p);
    avionics.source = 'gps';
    avionics.step(model, systems, 0);
    const wish = { ...noWishes(), throttle: 0.62 };
    const feet = () => model.position.height / 0.3048;
    const sensed = () => avionics.sensed(model, systems, feet());
    autopilot.engage(sensed());
    autopilot.press('altitude', sensed());
    autopilot.press('nav', sensed());
    let [worst, settled] = [0, 0];
    const seen: string[] = [];
    for (let t = 0; t < 900 && !gps.leg!.passed; t += 1 / 60) {
      for (let k = 0; k < 4; k++) {
        wish.servo = avionics.steer(model, systems, feet(), 1 / 240);
        assist.update(model, wish, 1 / 240);
        model.step(assist.controls, 1 / 240);
      }
      systems.step(model, 1 / 60);
      avionics.step(model, systems, 1 / 60);
      const { id } = gps.leg!.to;
      if (seen.at(-1) !== id) {
        seen.push(id);
        settled = t + 60;
      }
      if (t > settled) worst = Math.max(worst, Math.abs(gps.leg!.cross));
    }
    expect(seen).toEqual(['KSFO', 'KSQL', 'KHWD']);
    expect(gps.leg!.nm).toBeLessThan(0.2);
    expect(worst).toBeLessThan(0.15);
    expect(autopilot.on).toBe(true);
  });

  it('a unit in the panel goes dark without current', () => {
    const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
    model.place(geoDeg(37.6, -122.3, 900), { heading: 1, pitch: 0, bank: 0 }, 55, 0, 2300);
    const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
    systems.reset(model);
    const avionics = new Avionics();
    avionics.use(list);
    avionics.step(model, systems, 0);
    expect(avionics.gpsOn).toBe(true);
    systems.electrical.volts = 0;
    avionics.step(model, systems, 0.1);
    expect(avionics.gpsOn).toBe(false);
    avionics.gpsOwnBattery = true;
    avionics.step(model, systems, 0.1);
    expect(avionics.gpsOn).toBe(true);
  });
});

describe('the unit in the cockpit', () => {
  function unit(name: 'dash' | 'yoke' = 'dash') {
    const avionics = new Avionics();
    avionics.use(list);
    const gps = new GpsUnit(avionics, () => 13 * DEG, name);
    gps.use(list);
    avionics.gps.step(by(find('KSFO'), 0, 2), { x: 0, y: 0, z: 50 });
    const tap = (text: string) => {
      const key = gps.view().keys.find((k) => k.text === text)!;
      gps.touch((key.x + key.w / 2) / SCREEN.width, (key.y + key.h / 2) / SCREEN.height);
    };
    const line = (k: number) => {
      const b = lineBox(k);
      gps.touch((b.x + 60) / SCREEN.width, (b.y + b.h / 2) / SCREEN.height);
    };
    return { avionics, gps, tap, line };
  }

  it('flies to the nearest airport with two touches', () => {
    const { avionics, gps, tap, line } = unit();
    tap('Nearest');
    const { list: shown } = gps.view();
    expect(shown!.lines[0]!.id).toBe('KSFO');
    const far = shown!.lines.map((l) => parseFloat(l.far));
    expect(far).toEqual(far.toSorted((a, b) => a - b));
    line(0);
    expect(gps.page).toBe('map');
    expect(avionics.gps.leg!.to.id).toBe('KSFO');
    // South, as the compass counts it here.
    expect(Object.fromEntries(gps.view().fields)['COURSE']).toBe('167°');
  });

  it('builds a plan, leads the first indicator with it and gives it back', () => {
    const { avionics, gps, tap } = unit();
    tap('Direct to');
    const plus = gps.view().keys.filter((k) => k.text === '+ Plan');
    for (const k of plus.slice(0, 3)) {
      gps.touch((k.x + 5) / SCREEN.width, (k.y + 5) / SCREEN.height);
    }
    expect(avionics.gps.plan).toHaveLength(3);
    tap('Map');
    tap('Plan');
    expect(gps.view().list!.lines[0]!.lit).toBe(true);
    tap('Lead NAV 1');
    expect(avionics.source).toBe('gps');
    tap('×');
    expect(avionics.gps.plan).toHaveLength(2);
    tap('Clear');
    expect(avionics.gps.plan).toHaveLength(0);
    expect(avionics.source).toBe('nav');
  });

  it('pages through every place and stops at the end', () => {
    const { gps, tap } = unit();
    tap('Direct to');
    const seen = new Set<string>();
    for (let k = 0; k < 12; k++) {
      for (const l of gps.view().list!.lines) seen.add(l.id);
      tap('▼');
    }
    expect(seen.size).toBe(new Set(places.map((p) => p.id)).size);
    expect(gps.view().list!.lines.length).toBeGreaterThan(0);
  });

  it('the portable one has its keys beside the screen', () => {
    const { gps } = unit('yoke');
    expect(gps.view().keys).toEqual([]);
    gps.press('in');
    expect(gps.range).toBe(2);
    gps.press('near');
    expect(gps.page).toBe('near');
    gps.press('near');
    expect(gps.page).toBe('map');
  });
});
