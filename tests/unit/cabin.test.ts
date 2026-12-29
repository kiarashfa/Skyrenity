import { describe, expect, it } from 'vitest';
import { CARDINAL_TRIM, CARDINAL_WEAR } from '../../src/data/aircraft/cessna-177b-trim.ts';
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
