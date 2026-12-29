import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { around, rims, toRim } from '../../src/render/cockpit/frames.ts';

describe('frames of the windows', () => {
  // One pane ahead of the pilots, made of two triangles, and the glass of an instrument.
  const shape = new THREE.BufferGeometry();
  const corners = [
    [-0.5, 0.1, 1.65],
    [0.5, 0.1, 1.65],
    [0.5, 0.5, 1.65],
    [-0.5, 0.5, 1.65],
  ];
  const gauge = [
    [0, 0, 1.9],
    [0.03, 0, 1.9],
    [0, 0.03, 1.9],
  ];
  shape.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([...corners, ...gauge].flat()), 3),
  );
  const kind = [0, 0, 0, 0, 1, 1, 1].flatMap((k) => [0, k, 0, 0]);
  shape.setAttribute('aInfo', new THREE.BufferAttribute(new Uint8Array(kind), 4));
  shape.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6]);

  it('are the outer edges only', () => {
    expect(rims(shape)).toHaveLength(4);
  });

  it('are near at the rim and far in the middle', () => {
    const edges = rims(shape);
    expect(toRim(edges, ...around(0.5, 0.3, 1.65))).toBeLessThan(0.01);
    expect(toRim(edges, ...around(0, 0.3, 1.65))).toBeGreaterThan(0.15);
    expect(toRim(edges, ...around(0, 0.3, 1.65))).toBeLessThan(0.25);
  });
});
