import type * as THREE from 'three';
import { type Hinge, readHinges, type StoredHinges } from '../aircraft/load.ts';
import { loadModel, loadPicture } from '../model-file.ts';
import type { Cells } from './dials.ts';

/** The cabin as the pilot sees it, in the axes of the aircraft's shape. */
export interface CockpitModel {
  cabin: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  /** Baked light: straight from both sets of directions, then bounced. */
  light: [THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture];
  /** Picture of the parts that are not built in detail. */
  panel: THREE.Texture;
  parts: string[];
  pivots: Record<string, Hinge>;
  cells: Cells;
}

export async function loadCockpit(address: string): Promise<CockpitModel> {
  const picture = (name: string) => loadPicture(`${address}${name}.webp`);
  const [{ shape, extras }, panel, ...light] = await Promise.all([
    loadModel<{ parts: string[]; pivots: StoredHinges; cells: Cells }>(`${address}cockpit.glb`),
    picture('panel'),
    picture('light-a-direct'),
    picture('light-b-direct'),
    picture('light-a-indirect'),
    picture('light-b-indirect'),
  ]);
  return {
    cabin: shape('cabin'),
    glass: shape('glass'),
    light,
    panel,
    parts: extras.parts,
    pivots: readHinges(extras.pivots),
    cells: extras.cells,
  };
}
