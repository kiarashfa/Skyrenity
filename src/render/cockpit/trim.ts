import * as THREE from 'three';

/** What the cabin is covered with. Colors as in paint schemes: usual screen values. */
export interface CabinTrim {
  id: string;
  name: string;
  colors: {
    seat: string;
    /** The sewn middle of the seats, and the thread beside it. */
    insert: string;
    thread: string;
    belt: string;
    /** The band along the doors. */
    band: string;
    /** Molded walls and ceiling, and the covering below the windows. */
    wall: string;
    lining: string;
    carpet: string;
  };
  /** The middle of the seats is woven cloth instead of vinyl. */
  woven: boolean;
}

/** Order of the colors in the shader. */
const ORDER = ['seat', 'insert', 'thread', 'belt', 'band', 'wall', 'lining', 'carpet'] as const;

/** Values of the shader for a trim and for how much the cabin has been used, 0 to 1. */
export class TrimUniforms {
  readonly uTrim = { value: ORDER.map(() => new THREE.Color()) };
  /** Share of woven cloth in the seats, and wear. */
  readonly uUse = { value: new THREE.Vector2() };

  set(trim: CabinTrim, wear: number): void {
    // Color turns the usual screen values into linear light.
    ORDER.forEach((name, k) => this.uTrim.value[k]!.set(trim.colors[name]));
    this.uUse.value.set(trim.woven ? 1 : 0, Math.max(0, Math.min(1, wear)));
  }
}

export const GLSL_TRIM = /* glsl */ `
uniform vec3 uTrim[${ORDER.length}];
uniform vec2 uUse;
${ORDER.map((name, k) => `const int T_${name.toUpperCase()} = ${k};`).join('\n')}
`;
