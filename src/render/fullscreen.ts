import * as THREE from 'three';
import { FULLSCREEN_VERTEX } from './glsl.ts';

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const geometry = new THREE.BufferGeometry();
geometry.setDrawRange(0, 3);

/** A shader that fills a target. */
export class Fullscreen {
  readonly material: THREE.ShaderMaterial;
  private readonly scene = new THREE.Scene();

  constructor(
    fragmentShader: string,
    readonly uniforms: Record<string, THREE.IUniform>,
    options: Partial<THREE.ShaderMaterialParameters> = {},
  ) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      ...options,
    });
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.scene.matrixWorldAutoUpdate = false;
  }

  draw(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, layer = 0): void {
    renderer.setRenderTarget(target, layer);
    renderer.render(this.scene, camera);
  }

  dispose(): void {
    this.material.dispose();
  }
}
