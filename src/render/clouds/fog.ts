import * as THREE from 'three';
import type { Land } from '../../world/land.ts';
import { fogReach } from '../../world/fog.ts';

/** The map of the reach of the fog, as every shader that knows the fog reads it. */
export class Fog {
  readonly uniforms = {
    uFogMap: { value: null as THREE.Texture | null },
    /** Height of the fog over the ocean, m; its share; highest place it reaches, m. */
    uFog: { value: new THREE.Vector3() },
  };

  constructor(land: Land | null) {
    const reach = land && fogReach(land);
    const { width, height, data } = reach ?? {
      width: 1,
      height: 1,
      data: new Float32Array([4000, 4000]),
    };
    const half = Uint16Array.from(data, (v) => THREE.DataUtils.toHalfFloat(v));
    const t = new THREE.DataTexture(half, width, height, THREE.RGFormat, THREE.HalfFloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.uniforms.uFogMap.value = t;
  }

  set(share: number, topM: number): void {
    this.uniforms.uFog.value.set(topM, share, topM + 70);
  }

  dispose(): void {
    this.uniforms.uFogMap.value?.dispose();
  }
}

/** Top and foot of the fog at a place on the region map; below its foot the air is clear. */
export const GLSL_FOG = /* glsl */ `
uniform sampler2D uFogMap;
uniform vec3 uFog;
/** Height of its top, height of its foot, and how much of it there is: 0 where hills hold it back. */
vec3 fogAt(vec2 map) {
  vec2 r = textureLod(uFogMap, map, 0.0).rg;
  // Outside of the map it goes on as at its edge.
  float there = smoothstep(0.0, 45.0, uFog.x - r.x) * uFog.y;
  float top = uFog.x - r.y;
  // Over the ocean it lies on the water; inland it lifts and becomes a low ceiling.
  float foot = min(85.0, max(0.0, r.y - 26.0) * 1.8);
  return vec3(top, min(foot, top - 45.0), there);
}
`;
