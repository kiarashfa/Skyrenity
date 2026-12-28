import * as THREE from 'three';

/**
 * What is closer to the eye than haze and clouds: falling rain and the drops on the windows. They get a
 * picture of their own, which is laid over everything else at the end.
 */
export class Front {
  readonly scene = new THREE.Scene();
  /** The depth of the finished world, to hide drops that fall behind something. */
  readonly depth = { value: null as THREE.Texture | null };
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly before = new THREE.Color();

  constructor() {
    this.scene.matrixWorldAutoUpdate = false;
  }

  /** Draws the layer in the size of the world, and gives it, or null when nothing is in it. */
  draw(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    world: THREE.WebGLRenderTarget,
  ): THREE.Texture | null {
    if (!this.scene.children.some((c) => c.visible)) return null;
    if (this.target?.width !== world.width || this.target.height !== world.height) {
      this.target?.dispose();
      this.target = new THREE.WebGLRenderTarget(world.width, world.height, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
      });
    }
    this.depth.value = world.depthTexture;
    renderer.setRenderTarget(this.target);
    renderer.getClearColor(this.before);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.setClearColor(this.before, alpha);
    renderer.render(this.scene, camera);
    return this.target.texture;
  }

  dispose(): void {
    this.target?.dispose();
  }
}
