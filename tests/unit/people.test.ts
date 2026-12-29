import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CREW, HEADS, OUTFITS, personOf } from '../../src/data/aircraft/crew.ts';
import { readSwitches } from '../../src/platform/switches.ts';

/** Files that wait until they are let go. */
const gates: Record<string, () => void> = {};
vi.mock('../../src/render/model-file.ts', () => ({
  loadModel: (name: string) =>
    new Promise((done) => {
      gates[name] = () => {
        const shape = new THREE.BufferGeometry();
        shape.setIndex(Array.from({ length: 30 }, (_, k) => k));
        const tone = name.includes('w-') ? [0.2, 0.2, 0.1] : [0.6, 0.3, 0.2];
        done({ shape: () => shape, extras: { tone, always: 12, pivot: [0, 0.2, 2.7] } });
      };
    }),
  loadPicture: () => Promise.resolve(new THREE.Texture()),
}));
const { People } = await import('../../src/render/aircraft/people.ts');

const files = (name: string) => name;
const settle = () => new Promise((r) => setTimeout(r, 5));
const arrive = async (...names: string[]) => {
  for (const n of names) gates[`people/${n}.glb`]!();
  await settle();
};

describe('people on board', () => {
  it('every head finds clothes, and nobody gets what does not fit the neck', () => {
    for (const h of HEADS) {
      for (const o of OUTFITS) {
        const who = personOf({ head: h.id, outfit: o.id }, CREW[0]);
        expect(who.head).toBe(h.id);
        expect(who.outfit[0]).toBe(h.id[0]);
        if (o.id[0] === h.id[0]) expect(who.outfit).toBe(o.id);
      }
    }
  });

  it('those who come by themselves are real choices, and nonsense changes nothing', () => {
    for (const usual of CREW) {
      expect(personOf({}, usual)).toEqual(usual);
      expect(personOf({ head: 'x9', outfit: 'tent' }, usual)).toEqual(usual);
    }
  });

  it('can be given in the address, left seat first', () => {
    const { crew } = readSwitches('?crew=m4/m-vest/glasses,w3');
    expect(personOf(crew[0]!, CREW[0])).toEqual({ head: 'm4', outfit: 'm-vest', glasses: true });
    expect(personOf(crew[1]!, CREW[1])).toMatchObject({ head: 'w3', glasses: false });
    expect(readSwitches('').crew).toEqual([]);
  });

  it('sit with the pose of their seat, and take their glasses off', async () => {
    const people = new People({});
    void people.seat(0, { head: 'w1', outfit: 'w-suit', glasses: true }, files);
    void people.seat(1, { head: 'm1', outfit: 'm-vest', glasses: false }, files);
    await arrive('w1', 'w-suit', 'm1', 'm-vest');
    const ranges = people.group.children.map((seat) =>
      (seat.children as THREE.Mesh[]).map((m) => [
        m.geometry.drawRange.start,
        m.geometry.drawRange.count,
      ]),
    );
    expect(ranges).toEqual([
      [
        [0, 12],
        [0, 30],
      ],
      [
        [12, 18],
        [0, 12],
      ],
    ]);
    const [left, right] = people.group.children.map((s) => s.children[1]!.position.x);
    expect(left).toBeLessThan(0);
    expect(right).toBeGreaterThan(0);
  });

  it('hands take the color of the face', async () => {
    const people = new People({});
    void people.seat(0, { head: 'w2', outfit: 'w-shirt', glasses: false }, files);
    await arrive('w2', 'w-shirt');
    const body = people.group.children[0]!.children[0] as THREE.Mesh;
    const { x, y, z } = (body.material as THREE.ShaderMaterial).uniforms['uSkin']!
      .value as THREE.Vector4;
    expect([x, y, z].map((v) => +v.toFixed(3))).toEqual([3, 1.5, 2]);
  });

  it('whoever is asked for last gets the seat, whatever arrives first', async () => {
    const people = new People({});
    void people.seat(0, { head: 'w3', outfit: 'w-pilot', glasses: true }, files);
    void people.seat(0, { head: 'm3', outfit: 'm-pilot', glasses: true }, files);
    await arrive('m3', 'm-pilot');
    const seated = people.group.children[0];
    await arrive('w3', 'w-pilot');
    expect(people.group.children).toEqual([seated]);
  });

  it('are not drawn from the seat', () => {
    const people = new People({});
    people.update([0, 0], 0, true);
    expect(people.group.visible).toBe(false);
    people.update([0, 0], 0, false);
    expect(people.group.visible).toBe(true);
  });
});
