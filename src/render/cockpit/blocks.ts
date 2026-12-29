import * as THREE from 'three';

/** A part of a shape that is drawn or left out as a whole. */
interface Block {
  start: number;
  count: number;
  box: THREE.Box3;
}

/** Edge of a block, m, and how far moving parts may leave the place where they were stored. */
const EDGE = 0.3;
const MARGIN = 0.12;

/**
 * Sorts the triangles of a shape into blocks, those near the eye first. Then hidden places are shaded
 * once only, and blocks outside of the picture can be skipped.
 */
export class Blocks {
  readonly list: Block[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly corner = new THREE.Vector3();

  constructor(
    private readonly shape: THREE.BufferGeometry,
    eye: THREE.Vector3,
    /** Whether a point belongs to a part that moves. */
    moves: (point: number) => boolean = () => false,
  ) {
    const place = shape.getAttribute('position');
    const index = shape.getIndex()!;
    const old = index.array;
    const cells = new Map<string, { triangles: number[]; box: THREE.Box3 }>();
    const corner = new THREE.Vector3();
    for (let t = 0; t < old.length; t += 3) {
      const box = new THREE.Box3();
      for (let k = 0; k < 3; k++) box.expandByPoint(corner.fromBufferAttribute(place, old[t + k]!));
      const moving = moves(old[t]!);
      if (moving) box.expandByScalar(MARGIN);
      const middle = box.getCenter(corner).toArray();
      const key = [...middle.map((v) => Math.floor(v / EDGE)), moving].join();
      let cell = cells.get(key);
      if (!cell) cells.set(key, (cell = { triangles: [], box: new THREE.Box3() }));
      cell.triangles.push(t);
      cell.box.union(box);
    }
    const near = [...cells.values()].toSorted(
      (a, b) => a.box.distanceToPoint(eye) - b.box.distanceToPoint(eye),
    );
    const sorted = old.slice();
    let at = 0;
    for (const { triangles, box } of near) {
      const start = at;
      for (const t of triangles) {
        for (let k = 0; k < 3; k++) sorted[at++] = old[t + k]!;
      }
      this.list.push({ start, count: at - start, box });
    }
    index.array.set(sorted);
    index.needsUpdate = true;
  }

  /** Leaves out what lies outside of the picture. `toPicture` turns places of the shape into it. */
  choose(toPicture: THREE.Matrix4): void {
    this.frustum.setFromProjectionMatrix(toPicture);
    const { groups } = this.shape;
    groups.length = 0;
    // The near and the far side do not matter, and the near one depends on how depth is stored.
    const sides = this.frustum.planes.slice(0, 4);
    const out = ({ min, max }: THREE.Box3) =>
      sides.some((p) => {
        // The corner that lies furthest on the inner side of this plane.
        const { x, y, z } = p.normal;
        this.corner.set(x > 0 ? max.x : min.x, y > 0 ? max.y : min.y, z > 0 ? max.z : min.z);
        return p.distanceToPoint(this.corner) < 0;
      });
    for (const { start, count, box } of this.list) {
      if (out(box)) continue;
      const last = groups.at(-1);
      if (last && last.start + last.count === start) last.count += count;
      else groups.push({ start, count, materialIndex: 0 });
    }
  }
}
