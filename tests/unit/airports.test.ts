import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { LiveWorld } from '../../src/app/live-world.ts';
import { FlightModel } from '../../src/sim/flight/model.ts';
import { Pilot, run, STEP } from './flight/pilot.ts';
import { AIRCRAFT, LOAD } from '../../src/app/starts.ts';
import { DEG, geoDeg, LocalFrame } from '../../src/sim/math/geo.ts';
import { AirportStore } from '../../src/world/airport-store.ts';
import {
  Airport,
  type AirportHeader,
  readAirport,
  unpackAirport,
} from '../../src/world/airports.ts';
import { GroundHeights } from '../../src/world/tiles.ts';
import { SKIES } from '../../src/world/weather.ts';

/** A day without wind, as the standard has it. */
const SKY = {
  weather: {
    ...SKIES.clear,
    ...{ windE: 0, windS: 0, aloftE: 0, aloftS: 0, highE: 0, highS: 0, gust: 0 },
    ...{ thermals: 0, warmK: 0, pressureHpa: 1013.25 },
  },
  overhead: () => null,
  sunHeight: 0,
};

/** A field with one runway of 600 x 20 m along its axis and a square apron beside it. */
const header: AirportHeader = {
  ident: 'TEST',
  name: 'Test field',
  lat: 37.5,
  lon: -122.4,
  headingDeg: 40,
  low: [-400, -200],
  cell: 4,
  size: [200, 100],
  lineWidth: 0.15,
  marks: { cell: 1, before: 2, margin: 2, size: [40, 24] },
  tone: { cell: 16, size: [50, 25] },
  runways: [{ ends: [], start: [-300, 0], way: [1, 0], length: 600, width: 20, band: [0, 24] }],
};
/** Distance to the edge of the apron, 40 m square around (0, 100). */
const apron = (x: number, y: number) => 20 - Math.max(Math.abs(x), Math.abs(y - 100));

function file(): ArrayBuffer {
  const [w, h] = header.size;
  const area = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const d = apron(-400 + (i + 0.5) * 4, -200 + (j + 0.5) * 4);
      area[4 * (j * w + i)] = Math.max(1, Math.min(255, Math.round((d / 32) * 127 + 128)));
      area[4 * (j * w + i) + 1] = (i * 7 + j) & 255;
    }
  }
  const marks = Uint8Array.from({ length: 40 * 24 * 2 }, (_, k) => (k * 13) & 255);
  const tone = Uint8Array.from({ length: 50 * 25 * 4 }, (_, k) => (k * 29) & 255);
  // Packed as the pipeline does it: each kind of byte on its own, as differences along the rows.
  const planes: number[] = [];
  for (const [data, wide, parts] of [
    [area, w, 4],
    [marks, 40, 2],
    [tone, 50, 4],
  ] as const) {
    for (let p = 0; p < parts; p++) {
      for (let k = p; k < data.length; k += parts) {
        const first = ((k - p) / parts) % wide === 0;
        planes.push((data[k]! - (first ? 0 : data[k - parts]!) + 256) & 255);
      }
    }
  }
  const text = new TextEncoder().encode(JSON.stringify(header));
  const packed = deflateRawSync(Uint8Array.from(planes));
  const out = new Uint8Array(8 + text.length + packed.length);
  out.set(new TextEncoder().encode('SKA1'));
  new DataView(out.buffer).setUint32(4, text.length, true);
  out.set(text, 8);
  out.set(packed, 8 + text.length);
  return out.buffer;
}

describe('airports', () => {
  it('come out of their files as they went in', async () => {
    const a = await readAirport(file());
    expect(a.header).toEqual(header);
    expect(a.area.length).toBe(200 * 100 * 4);
    expect(a.area[4 * 777 + 1]).toBe(((777 % 200) * 7 + 3) & 255);
    expect([...a.marks.slice(100, 104)]).toEqual([20, 33, 46, 59]);
    expect(a.tone[4999]).toBe((4999 * 29) & 255);
    await expect(readAirport(new ArrayBuffer(40))).rejects.toThrow();
  });

  it('know where they are', async () => {
    const a = await readAirport(file());
    for (const [x, y] of [
      [0, 0],
      [350, -120],
      [-2000, 1500],
    ] as const) {
      const back = a.locate(a.place(x, y));
      expect(back.x).toBeCloseTo(x, 2);
      expect(back.y).toBeCloseTo(y, 2);
    }
    // Along the axis one flies 40 degrees east of north; y points to the left of that.
    const f = new LocalFrame(geoDeg(37.5, -122.4));
    const ahead = f.toLocal(a.place(1000, 0));
    expect(Math.atan2(ahead.x, -ahead.z) / DEG).toBeCloseTo(40, 2);
    expect(f.toLocal(a.place(0, 1000)).x).toBeLessThan(0);
  });

  it('tell pavement from grass', async () => {
    const a = await readAirport(file());
    const at = (x: number, y: number) => a.pavement(a.place(x, y));
    expect(at(0, 0)).toBeCloseTo(10, 2);
    expect(at(-295, 8)).toBeCloseTo(2, 2);
    expect(at(0, 100)).toBeCloseTo(18, 0);
    expect(at(17, 100)).toBeCloseTo(3, 0);
    expect(at(0, 50)!).toBeLessThan(-25);
    expect(at(-310, 0)!).toBeLessThan(0);
    expect(at(5000, 0)).toBeNull();
    const world = new LiveWorld(new GroundHeights(), [a], SKY);
    expect(world.surface(a.place(100, 3))).toBe('asphalt');
    expect(world.surface(a.place(100, 40))).toBe('grass');
    expect(world.surface(geoDeg(38, -121))).toBe('grass');
  });

  it('let a rolling aircraft slow down sooner on grass', async () => {
    const a: Airport = await readAirport(file());
    const roll = (y: number) => {
      const world = new LiveWorld(new GroundHeights(), [a], SKY);
      const model = new FlightModel(AIRCRAFT, world, LOAD);
      const pilot = new Pilot(model);
      pilot.controls.ignition = false;
      const from = a.place(-250, y);
      model.place({ ...from, height: 1.2 }, { heading: 40 * DEG, pitch: 0, bank: 0 }, 12);
      run({ model, pilot }, 60, null, () => model.velocity.x ** 2 + model.velocity.z ** 2 > 0.05);
      expect(model.struck).toBeNull();
      return a.locate(model.position).x + 250;
    };
    const [paved, grass] = [roll(0), roll(-60)];
    expect(paved).toBeLessThan(300);
    expect(grass).toBeGreaterThan(30);
    expect(paved / grass).toBeGreaterThan(1.4);
    expect(STEP).toBeLessThan(0.01);
  });
});

describe('airports around the aircraft', () => {
  const entries = [
    { ident: 'NEAR', name: 'Near', lat: 37.5, lon: -122.4, file: 'near', bytes: 1 },
    { ident: 'FAR', name: 'Far', lat: 38.2, lon: -122.3, file: 'far', bytes: 1 },
  ];
  const make = (broken = false) => {
    const asked: string[] = [];
    const store = new AirportStore('pack/', entries, async (url) => {
      asked.push(url);
      if (broken) throw new Error('offline');
      const e = entries.find((v) => url.endsWith(v.file))!;
      const parts = await unpackAirport(file());
      return { ...parts, header: { ...parts.header, ident: e.ident, lat: e.lat, lon: e.lon } };
    });
    return { store, asked, idents: () => store.near.map((a) => a.header.ident) };
  };

  it('come and go with the flight, in one and the same list', async () => {
    const { store, asked, idents } = make();
    const list = store.near;
    await store.around(geoDeg(37.52, -122.41));
    await store.around(geoDeg(37.53, -122.41));
    expect(idents()).toEqual(['NEAR']);
    expect(asked).toEqual(['pack/near']);
    // A little farther out it is kept, so that circling at the limit does not load it again and again.
    await store.around(geoDeg(37.64, -122.4));
    expect(idents()).toEqual(['NEAR']);
    await store.around(geoDeg(38.2, -122.31));
    expect(idents()).toEqual(['FAR']);
    expect(store.near).toBe(list);
  });

  it('do not ask again at once after a failed download', async () => {
    const { store, asked, idents } = make(true);
    await store.around(geoDeg(37.5, -122.4));
    await store.around(geoDeg(37.5, -122.4));
    expect(idents()).toEqual([]);
    expect(asked).toHaveLength(1);
  });
});
