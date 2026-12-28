import * as THREE from 'three';
import { getData } from '../platform/data.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** Loads a model file and gives its shapes by name, with our own point data under plain names. */
export async function loadModel<Extras>(
  address: string,
): Promise<{ shape: (name: string) => THREE.BufferGeometry; extras: Extras }> {
  const data = await (await getData(address)).arrayBuffer();
  const file = await new GLTFLoader().parseAsync(data, '');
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
  return { shape, extras: (file.parser.json as { extras: Extras }).extras };
}

export async function loadPicture(address: string, anisotropy = 4): Promise<THREE.Texture> {
  const file = URL.createObjectURL(await (await getData(address)).blob());
  const t = await new THREE.TextureLoader()
    .loadAsync(file)
    .finally(() => URL.revokeObjectURL(file));
  t.flipY = false;
  t.anisotropy = anisotropy;
  return t;
}
