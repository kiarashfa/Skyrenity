import type { Files } from '../../platform/data.ts';
import * as THREE from 'three';
import { loadModel, loadPicture } from '../model-file.ts';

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
  /** What can be chosen, as `group.choice`, and how many corners are drawn from the seat. Older files have neither. */
  fittings: string[];
  inside: number;
}

type Triple = [number, number, number];
export type StoredHinges = Record<string, { at: Triple; axis: Triple }>;

export const readHinges = (stored: StoredHinges): Record<string, Hinge> =>
  Object.fromEntries(
    Object.entries(stored).map(([name, h]) => [
      name,
      { at: new THREE.Vector3(...h.at), axis: new THREE.Vector3(...h.axis) },
    ]),
  );

export async function loadExterior(files: Files): Promise<ExteriorModel> {
  const [{ shape, extras }, shade] = await Promise.all([
    loadModel<{ parts: string[]; hinges: StoredHinges; fittings?: string[]; inside?: number }>(
      files('exterior.glb'),
    ),
    loadPicture(files('shade.webp')),
  ]);
  return {
    skin: shape('skin'),
    glass: shape('glass'),
    shade,
    parts: extras.parts,
    hinges: readHinges(extras.hinges),
    fittings: extras.fittings ?? [],
    inside: extras.inside ?? Infinity,
  };
}
