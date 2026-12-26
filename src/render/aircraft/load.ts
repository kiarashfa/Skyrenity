import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface Hinge {
  at: THREE.Vector3;
  axis: THREE.Vector3;
}

/** The shape of an aircraft from outside: x right, y up, z back, from the datum of its handbook. */
export interface ExteriorModel {
  skin: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  /** Shading of folds and joints, one channel for each group of parts. */
  shade: THREE.Texture;
  /** Names of the moving parts in the order the shape numbers them. */
  parts: string[];
  hinges: Record<string, Hinge>;
}

interface Extras {
  parts: string[];
  hinges: Record<string, { at: [number, number, number]; axis: [number, number, number] }>;
}

export async function loadExterior(address: string): Promise<ExteriorModel> {
  const [file, shade] = await Promise.all([
    new GLTFLoader().loadAsync(`${address}exterior.glb`),
    new THREE.TextureLoader().loadAsync(`${address}shade.webp`),
  ]);
  shade.flipY = false;
  shade.anisotropy = 4;
  const shape = (name: string): THREE.BufferGeometry => {
    const mesh = file.scene.getObjectByName(name) as THREE.Mesh | undefined;
    if (!mesh) throw new Error(`The aircraft model has no ${name}.`);
    const g = mesh.geometry;
    for (const [from, to] of [
      ['_tint', 'aTint'],
      ['_info', 'aInfo'],
    ] as const) {
      g.setAttribute(to, g.getAttribute(from));
      g.deleteAttribute(from);
    }
    return g;
  };
  const extras = (file.parser.json as { extras: Extras }).extras;
  return {
    skin: shape('skin'),
    glass: shape('glass'),
    shade,
    parts: extras.parts,
    hinges: Object.fromEntries(
      Object.entries(extras.hinges).map(([name, h]) => [
        name,
        { at: new THREE.Vector3(...h.at), axis: new THREE.Vector3(...h.axis) },
      ]),
    ),
  };
}
