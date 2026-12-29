import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARDINAL_FITTINGS, chosenFittings } from '../../src/data/aircraft/cessna-177b-fittings.ts';
import { CARDINAL_TRIM } from '../../src/data/aircraft/cessna-177b-trim.ts';
import { Exterior } from '../../src/render/aircraft/exterior.ts';
import { FittingPicker } from '../../src/render/aircraft/fittings.ts';
import { createShared } from '../../src/render/shared.ts';
import { readSwitches } from '../../src/platform/switches.ts';

/** One triangle for each number: its fitting sits above the lowest three bits. */
function shape(fits: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = fits.length * 3;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const info = fits.flatMap((f) => [0, 0, 0].flatMap(() => [0, 0, 0, 4 + 8 * f]));
  g.setAttribute('aInfo', new THREE.BufferAttribute(Uint8Array.from(info), 4));
  g.setIndex(Array.from({ length: n }, (_, k) => k));
  return g;
}
const NAMES = ['com.whips', 'com.bent', 'gps.dome'];
const drawn = (g: THREE.BufferGeometry) =>
  Array.from(g.getIndex()!.array).flatMap((v, k) => (k % 3 ? [] : [v / 3]));

describe('parts on the outside', () => {
  it('only the chosen ones are drawn, and a choice can be taken back', () => {
    const g = shape([0, 1, 2, 3, 0]);
    const picker = new FittingPicker(g, NAMES, Infinity);
    picker.choose({ com: 'whips', gps: 'dome' });
    expect(drawn(g)).toEqual([0, 1, 3, 4]);
    picker.choose({ com: 'bent', gps: 'none' });
    expect(drawn(g)).toEqual([0, 2, 4]);
    picker.choose({ com: 'whips', gps: 'dome' });
    expect(drawn(g)).toEqual([0, 1, 3, 4]);
  });

  it('what is drawn from the seat stays the first part of the list', () => {
    const g = shape([0, 1, 2, 0, 3]);
    // The last two triangles belong to the cabin.
    const picker = new FittingPicker(g, NAMES, 9);
    expect(picker.choose({ com: 'whips', gps: 'dome' })).toBe(6);
    expect(picker.choose({ com: 'none', gps: 'none' })).toBe(3);
  });

  it('a model without choices is drawn whole', () => {
    const g = shape([0, 0]);
    expect(new FittingPicker(g, [], Infinity).choose({ com: 'bent' })).toBe(6);
    expect(drawn(g)).toEqual([0, 1]);
  });

  it('come as the first choice, and nonsense in the address changes nothing', () => {
    const plain = chosenFittings();
    for (const g of CARDINAL_FITTINGS) expect(plain[g.id]).toBe(g.choices[0]!.id);
    const { fit } = readSwitches('?fit=com:bent,wheels:none,nav:kite,other');
    expect(chosenFittings(fit)).toEqual({ ...plain, com: 'bent', wheels: 'none' });
  });
});

describe('the cabin seen from outside', () => {
  it('has the colors of the trim that is chosen for the inside, for every trim', () => {
    const at = new THREE.Vector3();
    const hinge = { at, axis: new THREE.Vector3(1, 0, 0) };
    const parts = [
      ...['airframe', 'flapLeft', 'flapRight', 'aileronLeft', 'aileronRight', 'tailplane', 'tab'],
      ...['rudder', 'spinner', 'blades', 'noseStrut', 'noseWheel', 'gearLeft', 'wheelLeft'],
      ...['gearRight', 'wheelRight'],
    ];
    const craft = new Exterior(
      createShared(),
      {
        skin: new THREE.BufferGeometry(),
        glass: new THREE.BufferGeometry(),
        shade: new THREE.Texture(),
        parts,
        hinges: Object.fromEntries(parts.map((p) => [p, hinge])),
        fittings: [],
        inside: Infinity,
      },
      { side: [], wing: [], tail: [] },
      at,
      true,
    );
    const { uTrim } = (craft.skin.material as THREE.ShaderMaterial).uniforms;
    for (const trim of CARDINAL_TRIM) {
      craft.retrim(trim);
      const [seat, insert] = uTrim!.value as THREE.Color[];
      expect(`#${seat!.getHexString()}`).toBe(trim.colors.seat);
      expect(`#${insert!.getHexString()}`).toBe(trim.colors.insert);
    }
  });
});
