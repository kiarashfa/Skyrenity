import * as THREE from 'three';

/** Which choice is on the aircraft, for each group: `{ com: 'whips' }`. */
export type Fittings = Record<string, string>;

/** Parts of the outside that can be chosen. The model holds all of them; the others are not drawn. */
export class FittingPicker {
  private readonly all: Uint32Array;

  /**
   * `names` are `group.choice` in the order the shape counts them, from 1, above the lowest three bits
   * of the last number of a point. `inside` is how many corners are drawn from the seat.
   */
  constructor(
    private readonly shape: THREE.BufferGeometry,
    private readonly names: readonly string[],
    private readonly inside: number,
  ) {
    this.all = Uint32Array.from(shape.getIndex()?.array ?? []);
  }

  /** Puts the chosen parts on. Gives how many corners are drawn from the seat now. */
  choose(chosen: Fittings): number {
    const { all, shape, names, inside } = this;
    const info = shape.getAttribute('aInfo');
    if (!names.length || !info) return Math.min(inside, all.length);
    const away = names.map((name) => {
      const [group, choice] = name.split('.');
      return chosen[group!] !== undefined && chosen[group!] !== choice;
    });
    const kept = new Uint32Array(all.length);
    let n = 0;
    let seen = 0;
    for (let k = 0; k < all.length; k += 3) {
      if (k === inside) seen = n;
      const fit = Math.round(info.getW(all[k]!)) >> 3;
      if (fit && away[fit - 1]) continue;
      kept[n++] = all[k]!;
      kept[n++] = all[k + 1]!;
      kept[n++] = all[k + 2]!;
    }
    shape.setIndex(new THREE.BufferAttribute(kept.slice(0, n), 1));
    return inside >= all.length ? n : seen;
  }
}
