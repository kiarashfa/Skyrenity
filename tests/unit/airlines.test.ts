import { describe, expect, it } from 'vitest';
import { AIRLINES } from '../../src/data/airlines.ts';
import { HULL_LONG, type LiveryShape } from '../../src/render/aircraft/livery.ts';
import { pictureLevels } from '../../src/world/bc1.ts';
import {
  type AirfieldHeader,
  type AirlinerSkin,
  fillPlaces,
  type ParkedKind,
} from '../../src/world/airfields.ts';

/** Types that scripts/pipeline/airliners.py builds. */
const TYPES = {
  jet: ['b738', 'a320', 'a321', 'e175', 'crj9'],
  heavy: ['b763', 'b789', 'b77w', 'a359', 'b748', 'md11'],
};
const skin: AirlinerSkin = {
  nose: 18,
  rows: [[12, -11]],
  pitch: 0.53,
  doors: [14],
  exits: [],
  freight: null,
  eyes: [0.35, 0.63, 1.75, 0],
};
const kinds: ParkedKind[] = Object.entries(TYPES).flatMap(([where, names]) =>
  names.map((name) => ({
    ...{ name, class: where, often: 1, length: 40, wheel: 12.8, skin },
    ...{ body: [3, 2] as [number, number], from: 0, triangles: 1 },
    fin: [-15, -10, 4, 9] as [number, number, number, number],
  })),
);

describe('airlines', () => {
  it('are complete and there are about thirty', () => {
    expect(AIRLINES.length).toBeGreaterThanOrEqual(30);
    // The shader adds 100 to the number of an airline that carries freight.
    expect(AIRLINES.length).toBeLessThan(100);
    expect(new Set(AIRLINES.map((a) => a.id)).size).toBe(AIRLINES.length);
    const known = new Set(Object.values(TYPES).flat());
    for (const a of AIRLINES) {
      expect(a.name && a.callsign).toBeTruthy();
      expect(Object.keys(a.fleet).length).toBeGreaterThan(0);
      for (const type of Object.keys(a.fleet)) expect(known, `${a.id} ${type}`).toContain(type);
      expect(a.at['other'], a.id).toBeDefined();
    }
  });

  it('have liveries that can be drawn', () => {
    for (const { id, livery: l } of AIRLINES) {
      const inks = [l.base, l.engines, l.tips, ...[...l.hull, ...l.fin].map((s) => s.ink)];
      for (const ink of inks) expect(ink, id).toMatch(/^#[0-9a-f]{3}([0-9a-f]{3})?$/);
      for (const s of [...l.hull, ...l.fin]) {
        if ('path' in s) expect(s.path, id).toMatch(/^M[-\d. MLCAZ]+$/);
      }
      // Titles begin behind the front door and end before the tail.
      const titles = l.hull.filter((s): s is LiveryShape & { text: unknown } => 'text' in s);
      expect(titles.length, id).toBeGreaterThan(0);
      for (const s of titles) {
        expect(s.at![0], id).toBeGreaterThan(3.2);
        expect(s.at![0], id).toBeLessThan(HULL_LONG / 2);
      }
    }
  });
});

describe('airliners on their places', () => {
  const header = (places: number[][]) => ({ aircraft: places }) as unknown as AirfieldHeader;
  const [JET, HEAVY] = [3, 4];
  const many = (place: number) =>
    header(Array.from({ length: 2000 }, (_, k) => [place, 0, 0, 0, 0, (k * 7919) & 0xffff]));

  it('belong to airlines that fly there with such a type', () => {
    for (const place of [JET, HEAVY]) {
      const all = fillPlaces(many(place), kinds, AIRLINES, 'KSFO');
      expect(all.length).toBe(2000);
      for (const a of all) {
        const airline = AIRLINES[a.carrier!]!;
        const kind = kinds[a.kind]!;
        expect(kind.class).toBe(place === JET ? 'jet' : 'heavy');
        expect(airline.fleet[kind.name]).toBeGreaterThan(0);
        expect(airline.at['KSFO']).toBeGreaterThan(0);
      }
    }
  });

  it('come as often as the airline is there', () => {
    const count = (ident: string, id: string) =>
      fillPlaces(many(JET), kinds, AIRLINES, ident).filter((a) => AIRLINES[a.carrier!]!.id === id)
        .length / 2000;
    expect(count('KOAK', 'swa')).toBeGreaterThan(0.6);
    expect(count('KSFO', 'swa')).toBeLessThan(0.15);
    expect(count('KSFO', 'ual')).toBeGreaterThan(0.25);
  });

  it('stay the same from one flight to the next', () => {
    const one = fillPlaces(many(JET), kinds, AIRLINES, 'KSJC');
    expect(fillPlaces(many(JET), kinds, AIRLINES, 'KSJC')).toEqual(one);
  });

  it('need no airline', () => {
    const [one] = fillPlaces(header([[JET, 0, 0, 0, 0, 9]]), kinds);
    expect(kinds[one!.kind]!.class).toBe('jet');
    expect(one!.carrier).toBeUndefined();
  });
});

describe('pictures that are not square', () => {
  it('are packed level by level', () => {
    const [w, h] = [32, 16];
    const px = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let k = 0; k < px.length; k += 4) px[k + 1] = px[k + 2] = 0;
    const levels = pictureLevels(px, w, true, 2, h);
    expect(levels.map((l) => l.length)).toEqual([256, 64]);
    // One color: both ends of each block are full red.
    expect([...new Uint16Array(levels[1]!.buffer).slice(0, 4)]).toEqual([0xf800, 0xf800, 0, 0]);
    expect(pictureLevels(px, w, false, 9, h).map((l) => l.length)).toEqual([2048, 512, 128]);
  });
});
