import { DEG } from '../../sim/math/geo.ts';
import type { Corner, Wall } from '../../world/terminals.ts';

const EARTH = 6.371e6;

export type Color = readonly [number, number, number];
export type P3 = readonly [number, number, number];

/** Collects faces. Places are in the space of the airport: x, y and the height above the sea. */
export class Builder {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly color: number[] = [];
  readonly wall: number[] = [];
  readonly uv: number[] = [];
  readonly faces: number[] = [];
  private readonly sin: number;
  private readonly cos: number;

  constructor(headingDeg: number) {
    this.sin = Math.sin(headingDeg * DEG);
    this.cos = Math.cos(headingDeg * DEG);
  }

  private turned(x: number, y: number): [number, number] {
    return [x * this.sin - y * this.cos, -(x * this.cos + y * this.sin)];
  }

  corner(p: P3, n: P3, color: Color, kind: number, wall: readonly number[], uv: Corner): number {
    const [east, south] = this.turned(p[0], p[1]);
    // The earth bends away.
    this.position.push(east, p[2] - (p[0] * p[0] + p[1] * p[1]) / (2 * EARTH), south);
    const [ne, ns] = this.turned(n[0], n[1]);
    this.normal.push(ne, n[2], ns);
    this.color.push(...color, kind);
    this.wall.push(...wall);
    this.uv.push(uv[0], uv[1]);
    return this.position.length / 3 - 1;
  }

  /** Four corners; the values of the wall are told for each, or are the same. */
  quad(
    p: readonly P3[],
    n: P3,
    color: Color,
    kind: number,
    wall: readonly number[][],
    uv?: readonly Corner[],
  ): void {
    const plain: Corner[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const k = p.map((q, i) =>
      this.corner(q, n, color, kind, wall[i] ?? wall[0]!, (uv ?? plain)[i]!),
    );
    this.faces.push(k[0]!, k[1]!, k[2]!, k[0]!, k[2]!, k[3]!);
  }

  /** An upright box on a wall: middle at `s` along it and `off` in front of it. */
  box(
    w: Wall,
    s: number,
    off: number,
    wide: number,
    deep: number,
    z0: number,
    z1: number,
    floor: number,
    color: Color,
    kind = 0,
  ): void {
    const at = (u: number, v: number): Corner => [
      w.a[0] + w.along[0] * (s + u) + w.out[0] * (off + v),
      w.a[1] + w.along[1] * (s + u) + w.out[1] * (off + v),
    ];
    const [a, b, c, d] = [
      at(-wide / 2, deep / 2),
      at(wide / 2, deep / 2),
      at(wide / 2, -deep / 2),
      at(-wide / 2, -deep / 2),
    ];
    const back: Corner = [-w.out[0], -w.out[1]];
    const less: Corner = [-w.along[0], -w.along[1]];
    const side = (p: Corner, q: Corner, n: Corner, long: number) =>
      this.quad(
        [
          [...p, z0],
          [...q, z0],
          [...q, z1],
          [...p, z1],
        ],
        [...n, 0],
        color,
        kind,
        [
          [s, z0 - floor, 4, 0],
          [s + long, z0 - floor, 4, 0],
          [s + long, z1 - floor, 4, 0],
          [s, z1 - floor, 4, 0],
        ],
      );
    side(a, b, w.out, wide);
    side(b, c, w.along, deep);
    side(c, d, back, wide);
    side(d, a, less, deep);
    this.quad(
      [
        [...a, z1],
        [...b, z1],
        [...c, z1],
        [...d, z1],
      ],
      [0, 0, 1],
      color,
      kind,
      [[s, z1 - floor, 4, 0]],
    );
    this.quad(
      [
        [...a, z0],
        [...b, z0],
        [...c, z0],
        [...d, z0],
      ],
      [0, 0, -1],
      color,
      kind,
      [[s, z0 - floor, 4, 0]],
    );
  }
}
