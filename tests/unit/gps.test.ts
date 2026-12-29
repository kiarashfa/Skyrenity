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

  /** Flies straight along a plan and notes every alert. */
  function alongPlan(ids: string[], seconds: number) {
    const gps = new Gps();
    const [first, second] = ids.map(find);
    const start = by(first!, 0, 3);
    gps.step(start, { x: 0, y: 0, z: 55 });
    for (const id of ids) gps.add(find(id));
    const frame = new LocalFrame({ ...geoOf(first!.at), height: 0 });
    const seen: { t: number; seconds: number | null; turn: number; to?: string }[] = [];
    let [z, x] = [-3 * NM, 0];
    const goal = second && frame.toLocal({ ...geoOf(second.at), height: 0 });
    for (let t = 0; t < seconds; t += 0.1) {
      // A quick turn as soon as the leg changes.
      const turned = gps.index > 0 && goal;
      const long = turned ? Math.hypot(goal.x - x, goal.z - z) : 1;
      const v = turned
        ? { x: ((goal.x - x) / long) * 55, y: 0, z: ((goal.z - z) / long) * 55 }
        : { x: 0, y: 0, z: 55 };
      [x, z] = [x + v.x * 0.1, z + v.z * 0.1];
      gps.step(frame.toGeo({ x, y: 900, z }), v, true, 0.1);
      const { alert } = gps;
      if (alert) seen.push({ t, seconds: alert.seconds, turn: alert.turn, to: alert.to?.id });
    }
    return { gps, seen };
  }

  it('tells about a turn 20 seconds before it begins, and until it is flown', () => {
    const { gps, seen } = alongPlan(['KSFO', 'KHWD'], 110);
    const before = seen.filter((a) => a.seconds !== null);
    const during = seen.filter((a) => a.seconds === null);
    expect(before[0]!.seconds).toBeGreaterThan(19.5);
    expect(before.at(-1)!.seconds).toBeLessThan(0.3);
    expect(before.at(-1)!.t - before[0]!.t).toBeCloseTo(20, 0);
    expect(before[0]!.to).toBe('KHWD');
    // From south to east is to the left.
    expect(before.every((a) => a.turn < -30 * DEG)).toBe(true);
    expect(during[0]!.t).toBeGreaterThan(before.at(-1)!.t);
    expect(during.at(-1)!.t - during[0]!.t).toBeCloseTo(5, 0);
    expect(gps.index).toBe(1);
    expect(gps.alert).toBeNull();
  });

  it('tells about the end of the plan and is quiet behind it', () => {
    const { gps, seen } = alongPlan(['KSFO'], 130);
    expect(seen[0]!.seconds).toBeGreaterThan(19.5);
    expect(seen.at(-1)!.seconds).toBeLessThan(0.3);
    expect(seen[0]!.to).toBeUndefined();
    expect(gps.leg!.passed).toBe(true);
    expect(gps.alert).toBeNull();
  });

  it('does not tell about a turn while it stands or flies away', () => {
    const gps = new Gps();
    const to = find('KSFO');
    gps.step(by(to, 0, 0.3), still);
    gps.add(to);
    gps.step(by(to, 0, 0.3), still, true, 0.1);
    expect(gps.alert).toBeNull();
    gps.step(by(to, 0, 0.3), { x: 0, y: 0, z: -55 }, true, 0.1);
    expect(gps.alert).toBeNull();
  });

  it('looks for satellites after a night, and only shortly after a break', () => {
    const gps = new Gps();
    const at = by(find('KSFO'), 0, 5);
    const south = { x: 0, y: 0, z: 55 };
    const search = () => {
      let t = 0;
      while (!gps.found && t < 100) {
        gps.step(at, south, true, 0.1);
        t += 0.1;
      }
      return t;
    };
    expect(gps.found).toBe(true);
    gps.reset(true);
    gps.step(at, south, true, 0.1);
    expect([gps.found, gps.satellites, gps.speed]).toEqual([false, 0, 0]);
    // A plan can be made before the position is known: its first leg begins where that is found.
    gps.add(find('KSFO'));
    expect([gps.plan.length, gps.leg]).toEqual([1, null]);
    expect(search()).toBeCloseTo(18, 0);
    expect(gps.satellites).toBe(4);
    expect(gps.leg!.nm).toBeCloseTo(5, 1);
    expect(gps.leg!.cross).toBeCloseTo(0, 3);
    gps.step(at, south, false, 10);
    expect([gps.found, gps.leg]).toEqual([false, null]);
    expect(gps.plan).toHaveLength(1);
    expect(search()).toBeCloseTo(3.6, 0);
    expect(gps.leg).not.toBeNull();
    gps.step(at, south, false, 90);
    expect(search()).toBeCloseTo(18, 0);
  });

  it('keeps its position while the starter turns, and shows a flag while it has none', () => {
    const model = new FlightModel(AIRCRAFT, flatWorld(), LOAD);
    model.place(geoDeg(37.7, -122.3, 900), { heading: 1, pitch: 0, bank: 0 }, 55, 0, 2300);
    const systems = new Systems(CARDINAL_SYSTEMS, FUEL);
    systems.reset(model, true);
    const avionics = new Avionics();
    avionics.use(list);
    avionics.reset(true);
    avionics.source = 'gps';
    avionics.gps.add(find('KSFO'));
    systems.panel.battery = true;
    const run = (seconds: number) => {
      for (let t = 0; t < seconds; t += 1 / 60) {
        systems.step(model, 1 / 60);
        avionics.step(model, systems, 1 / 60);
      }
    };
    run(5);
    expect(avionics.gpsOn).toBe(true);
    expect(avionics.indicators[0].good).toBe(false);
    run(18);
    expect(avionics.indicators[0].good).toBe(true);
    systems.panel.starter = true;
    run(5);
    expect(systems.electrical.volts).toBeLessThan(12.5);
    expect(avionics.gps.found).toBe(true);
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

  it('shows the search in place of the map, and no distances until it is over', () => {
    const { avionics, gps, tap } = unit();
    avionics.gps.reset(true);
    expect(gps.view().search).toMatchObject({ count: 0, needed: 4 });
    tap('Nearest');
    expect(gps.view().list!.lines).toEqual([]);
    expect(gps.view().list!.empty).toContain('No position');
    tap('Map');
    tap('Direct to');
    expect(gps.view().list!.lines[0]).toMatchObject({ far: '--.- nm', way: '---' });
    avionics.gps.step(by(find('KSFO'), 0, 2), still, true, 19);
    expect(gps.view().search).toBeNull();
    expect(gps.view().list!.lines[0]!.far).toMatch(/^\d/);
  });

  it('says in words where the way goes on', () => {
    const { avionics, gps } = unit();
    const { gps: nav } = avionics;
    const south = { x: 0, y: 0, z: 55 };
    for (const id of ['KSFO', 'KHWD']) nav.add(find(id));
    nav.step(by(find('KSFO'), 0, 1), south, true, 0.1);
    expect(gps.view().alert!.text).toMatch(/^Turn left to 0\d\d° in \d+ s$/);
    nav.step(by(find('KSFO'), 0, 0.02), south, true, 0.1);
    expect(gps.view().alert).toMatchObject({ lit: true });
    expect(gps.view().alert!.text).toMatch(/^Turn left to 0\d\d°$/);
    nav.direct(find('KHWD'));
    expect(gps.view().alert).toBeNull();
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
