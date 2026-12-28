import * as THREE from 'three';

/** Models of one kind of traffic in one file, see scripts/pipeline/bake.py. */
export interface Shapes<Kind> {
  index: { corners: number; kinds: (Kind & ShapePart)[] };
  mesh: ArrayBuffer;
}

export interface ShapePart {
  name: string;
  /** First triangle, and how many. */
  from: number;
  triangles: number;
}

export async function loadShapes<Kind>(folder: string, file: string): Promise<Shapes<Kind>> {
  const [index, mesh] = await Promise.all(
    ['index.json', file].map(async (name) => {
      const reply = await fetch(folder + name);
      if (!reply.ok) throw new Error(`The models in ${file} could not be loaded.`);
      return reply;
    }),
  );
  return {
    index: (await index!.json()) as Shapes<Kind>['index'],
    mesh: await mesh!.arrayBuffer(),
  };
}

/** Gives each kind a geometry of its own; all of them share the same corners on the graphics chip. */
export class ShapeStore<Kind> {
  readonly kinds: Map<string, Kind & ShapePart>;
  private readonly corners: Record<string, THREE.BufferAttribute>;
  private readonly faces: THREE.BufferAttribute;

  constructor({ index, mesh }: Shapes<Kind>) {
    const n = index.corners;
    this.kinds = new Map(index.kinds.map((k) => [k.name, k]));
    this.corners = {
      position: new THREE.BufferAttribute(new Float32Array(mesh, 0, 3 * n), 3),
      aColor: new THREE.BufferAttribute(new Uint8Array(mesh, 12 * n, 4 * n), 4),
      aShape: new THREE.BufferAttribute(new Int8Array(mesh, 16 * n, 4 * n), 4),
    };
    this.faces = new THREE.BufferAttribute(new Uint32Array(mesh, 20 * n), 1);
  }

  geometry(name: string): THREE.InstancedBufferGeometry {
    const kind = this.kinds.get(name)!;
    const g = new THREE.InstancedBufferGeometry();
    for (const [n, a] of Object.entries(this.corners)) g.setAttribute(n, a);
    g.setIndex(this.faces);
    g.setDrawRange(3 * kind.from, 3 * kind.triangles);
    g.instanceCount = 0;
    return g;
  }
}
