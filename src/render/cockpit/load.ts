import type { Files } from '../../platform/data.ts';
import type * as THREE from 'three';
import { type Hinge, readHinges, type StoredHinges } from '../aircraft/load.ts';
import { loadModel, loadPicture } from '../model-file.ts';
import type { Cells, PrintSheet } from './dials.ts';
import type { Radios } from './radios.ts';

/** The cabin as the pilot sees it, in the axes of the aircraft's shape. */
export interface CockpitModel {
  cabin: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  /** Baked light: straight from both sets of directions, then bounced. */
  light: [THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture];
  parts: string[];
  pivots: Record<string, Hinge>;
  prints: PrintSheet;
}

interface Extras {
  parts: string[];
  pivots: StoredHinges;
  sheet: [number, number];
  cells: Cells;
  labels: Record<string, string>;
  radios: Radios;
}

export async function loadCockpit(files: Files): Promise<CockpitModel> {
  const picture = (name: string) => loadPicture(files(`${name}.webp`));
  const [{ shape, extras }, ...light] = await Promise.all([
    loadModel<Extras>(files('cockpit.glb')),
    picture('light-a-direct'),
    picture('light-b-direct'),
    picture('light-a-indirect'),
    picture('light-b-indirect'),
  ]);
  return {
    cabin: shape('cabin'),
    glass: shape('glass'),
    light,
    parts: extras.parts,
    pivots: readHinges(extras.pivots),
    prints: {
      size: extras.sheet,
      cells: extras.cells,
      labels: extras.labels,
      radios: extras.radios,
    },
  };
}
