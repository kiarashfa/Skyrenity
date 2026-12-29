import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARDINAL_TRIM, CARDINAL_WEAR } from '../../src/data/aircraft/cessna-177b-trim.ts';
import { Blocks } from '../../src/render/cockpit/blocks.ts';
import { panelLight } from '../../src/render/cockpit/panel-light.ts';
import { TrimUniforms } from '../../src/render/cockpit/trim.ts';

describe('cabin trims', () => {
  it('have names of their own and full colors', () => {
    expect(new Set(CARDINAL_TRIM.map((t) => t.id)).size).toBe(CARDINAL_TRIM.length);
    for (const t of CARDINAL_TRIM) {
      for (const c of Object.values(t.colors)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(CARDINAL_WEAR).toBeGreaterThanOrEqual(0);
    expect(CARDINAL_WEAR).toBeLessThanOrEqual(1);
  });

  it('go to the shader as linear light, and wear stays within its range', () => {
    const u = new TrimUniforms();
    const trim = { ...CARDINAL_TRIM[0]! };
    u.set({ ...trim, colors: { ...trim.colors, seat: '#ffffff', insert: '#808080' } }, 7);
    expect(u.uTrim.value[0]!.r).toBeCloseTo(1, 6);
    expect(u.uTrim.value[1]!.r).toBeCloseTo(0.216, 2);
    expect(u.uUse.value.y).toBe(1);
  });
});

describe('lamps of the panel', () => {
  const places = {
    gauges: { one: [-0.3, 0.1, 0.0335] as [number, number, number] },
    boxes: { radio: [0.05, 0.1, 0.16, 0.06] as [number, number, number, number] },
  };

  it('the flood is strongest under the shield', () => {
    const [top] = panelLight(places, -0.24, 0.19);
    const [low] = panelLight(places, -0.24, -0.2);
    expect(top).toBeGreaterThan(2 * low);
    expect(low).toBeGreaterThan(0.1);
  });

  it('a post lights the face below it and not what lies above', () => {
    expect(panelLight(places, -0.3, 0.115)[1]).toBeGreaterThan(0.5);
    expect(panelLight(places, -0.3, 0.16)[1]).toBeLessThan(0.1);
  });

  it('the inner lamps stay inside their box', () => {
    expect(panelLight(places, 0.05, 0.1)[2]).toBe(1);
    expect(panelLight(places, 0.05, 0.14)[2]).toBe(0);
  });
});

describe('blocks of the cabin', () => {
  // Small triangles ahead of the eye and behind it, stored the wrong way round.
  const shape = new THREE.BufferGeometry();
  const middles = [3, 2.9, -1, -1.1, -5].map((z) => [0, 0, z] as const);
  shape.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array(
        middles.flatMap(([x, y, z]) => [x - 0.01, y, z, x + 0.01, y, z, x, y + 0.01, z]),
      ),
      3,
    ),
  );
  shape.setIndex(middles.flatMap((_, k) => [3 * k, 3 * k + 1, 3 * k + 2]));
  const blocks = new Blocks(shape, new THREE.Vector3());

  it('keep every triangle and begin with the near ones', () => {
    const order = Array.from(shape.getIndex()!.array);
    expect(order.toSorted((a, b) => a - b)).toEqual(order.map((_, k) => k));
    expect(order[0]).toBeGreaterThanOrEqual(6);
    expect(blocks.list.reduce((n, b) => n + b.count, 0)).toBe(order.length);
  });

  it('are left out when the camera looks away', () => {
    const camera = new THREE.PerspectiveCamera(60, 1.6, 0.03, 20);
    camera.updateMatrixWorld();
    blocks.choose(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse));
    const drawn = shape.groups.reduce((n, g) => n + g.count, 0);
    // Three of five lie ahead.
    expect(drawn).toBe(9);
  });
});
