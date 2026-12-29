import { expect, it } from 'vitest';
import { Lean } from '../../src/camera/lean.ts';
import list from '../../src/data/stations/bay.json';
import { AIRSPACE } from '../../src/data/map/airspace.ts';
import { SIGHTS } from '../../src/data/map/sights.ts';
import { Tablet } from '../../src/app/tablet.ts';
import { project, rowBox, TABLET } from '../../src/render/cockpit/tablet-screen.ts';
import { DEG, geoDeg } from '../../src/sim/math/geo.ts';
import { Avionics } from '../../src/sim/nav/avionics.ts';

const [W, H] = [TABLET.width, TABLET.height];

function made() {
  const avionics = new Avionics();
  const at = geoDeg(37.6, -122.52, 900);
  const velocity = { x: 0, y: 0, z: -55 };
  const land = { ft: 0 };
  const tablet = new Tablet(
    avionics,
    {
      ...{ at: () => at, velocity: () => velocity, heading: () => 0, north: () => 0 },
      ground: () => land.ft * 0.3048,
      wind: () => ({ from: 300, kt: 12 }),
    },
    SIGHTS,
    AIRSPACE,
  );
  avionics.use(list);
  tablet.use(list);
  avionics.gps.step(at, velocity);
  const key = (id: string) => {
    const k = tablet.view().keys.find((x) => x.id === id)!;
    tablet.touch((k.x + k.w / 2) / W, (k.y + k.h / 2) / H);
  };
  const place = (lat: number, lon: number) => {
    const [x, y] = project(tablet.map).at(lat, lon);
    tablet.touch(x / W, y / H);
  };
  return { avionics, tablet, key, place, land, velocity };
}

it('a point on the map and back is the same place, however it is turned and pushed', () => {
  const here = geoDeg(37.6, -122.5, 0);
  const p = project({ here, up: 0.7, range: 8, pushed: { x: 900, y: -1500 } });
  const [x, y] = p.at(37.68, -122.41);
  const { lat, lon } = p.under(x, y);
  expect(lat / DEG).toBeCloseTo(37.68, 6);
  expect(lon / DEG).toBeCloseTo(-122.41, 6);
});

it('a touched airport tells about its runways and becomes the next place', () => {
  const { avionics, tablet, key, place } = made();
  place(37.6188, -122.3754);
  const card = tablet.view().card!;
  expect(card.name).toBe('San Francisco KSFO');
  // Those into the wind come first.
  expect(card.lines[0]![0]).toMatch(/^28/);
  expect(card.lines[0]![1]).toContain('head');
  key('direct');
  expect(avionics.gps.plan.map((p) => p.id)).toEqual(['KSFO']);
  expect(avionics.source).toBe('gps');
  expect(tablet.view().card).toBeNull();
  expect(tablet.view().title).toBe('San Francisco');
});

it('sights go to the end of the route, and the list takes them out again', () => {
  const { avionics, tablet, key, place } = made();
  place(37.5747, -122.5199);
  key('add');
  place(37.5283, -122.3612);
  key('add');
  expect(avionics.gps.plan.map((p) => p.id)).toEqual(['DEVIL', 'CRYST']);
  key('route');
  const { rows } = tablet.view().list!;
  expect(rows.map((r) => r.name)).toEqual(["Devil's Slide", 'Crystal Springs']);
  expect(rows[1]!.side).toMatch(/^in \d+ min$/);
  const b = rowBox(1);
  tablet.touch((b.x + 40) / W, (b.y + 20) / H);
  expect(avionics.gps.index).toBe(1);
  key('drop 0');
  expect(avionics.gps.plan.map((p) => p.id)).toEqual(['CRYST']);
  key('clear');
  expect(avionics.gps.plan).toEqual([]);
  expect(avionics.source).toBe('nav');
});

it('the ground ahead follows the way that is flown', () => {
  const { avionics, tablet, land, velocity } = made();
  land.ft = 700;
  const free = tablet.view().ahead!;
  expect(free.slices.at(-1)!.nm).toBe(10);
  expect(free.slices.every((s) => Math.abs(s.groundFt - 700) < 1)).toBe(true);
  expect(free.altitudeFt).toBeCloseTo(2953, 0);
  expect(free.marks).toEqual([]);
  // Straight north from here lies the air of San Francisco.
  expect(free.bands.some((b) => b.kind === 'B')).toBe(true);
  avionics.gps.direct({ id: 'A', name: 'A', at: [37.65, -122.52, 0], kind: 'point' });
  avionics.gps.add({ id: 'B', name: 'B', at: [37.65, -122.6, 0], kind: 'point' });
  const { marks } = tablet.view().ahead!;
  expect(marks.map((m) => m.id)).toEqual(['A', 'B']);
  expect(marks[0]!.nm).toBeCloseTo(3, 1);
  velocity.z = -2;
  expect(tablet.view().ahead).toBeNull();
});

it('zooms, pushes the map away and comes back', () => {
  const { tablet, key } = made();
  tablet.step(1);
  expect(tablet.range).toBe(15);
  for (let k = 0; k < 9; k++) tablet.step(1);
  expect(tablet.range).toBe(30);
  tablet.push(0.2, 0);
  expect(tablet.map.pushed.x).toBeGreaterThan(1000);
  key('here');
  expect(tablet.map.pushed).toEqual({ x: 0, y: 0 });
  key('north');
  expect(tablet.map.up).toBe(0);
});

it('the head comes to a part that is turned toward the pilot from its front', () => {
  const lean = new Lean();
  lean.toward('tablet', { x: 1, y: 0.6, z: 0.2 }, 0.07, 1, 0, 0.2, -0.3);
  for (let k = 0; k < 40; k++) lean.step(0.05);
  const { seat, look } = lean.apply({ x: 0, y: 0, z: 0 }, { x: 0, y: 0 });
  expect(seat.y).toBeLessThan(0.6);
  expect(seat.x).toBeLessThan(1);
  expect(seat.z).toBeLessThan(0.2);
  expect(look.x).toBeCloseTo(-0.3, 6);
  // From there straight ahead lies its middle.
  expect(Math.atan2(0.6 - seat.y, 1 - seat.x)).toBeCloseTo(0.3, 6);
});
