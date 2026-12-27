import * as THREE from 'three';

/** Depth of a small group of parts as the sun sees it, for the shadows they throw. */
export class SunShadow {
  /** Turns a place in the axes of the parts into the shadow picture, 0 to 1. */
  readonly matrix = { value: new THREE.Matrix4() };
  readonly depth: THREE.DepthTexture;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly camera: THREE.OrthographicCamera;

  constructor(
    size: number,
    /** Half the width of the square that fits around the parts, m. */
    readonly reach: number,
    private readonly middle: THREE.Vector3,
    private readonly reversed: boolean,
  ) {
    this.depth = new THREE.DepthTexture(size, size, THREE.FloatType);
    this.depth.compareFunction = reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
    this.depth.minFilter = this.depth.magFilter = THREE.LinearFilter;
    this.target = new THREE.WebGLRenderTarget(size, size, { depthTexture: this.depth });
    this.camera = new THREE.OrthographicCamera(-reach, reach, reach, -reach, 0.1, reach * 5);
  }

  /** Makes the picture on the graphics chip, so that shaders find one before the first shadow. */
  prepare(renderer: THREE.WebGLRenderer): void {
    renderer.initRenderTarget(this.target);
  }

  /** `sun` points to the sun in the axes of the parts. */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, sun: THREE.Vector3): void {
    const c = this.camera;
    c.position.copy(this.middle).addScaledVector(sun, this.reach * 2.6);
    c.up.set(0, Math.abs(sun.y) > 0.95 ? 0 : 1, Math.abs(sun.y) > 0.95 ? 1 : 0);
    c.lookAt(this.middle);
    c.updateMatrixWorld();
    renderer.setRenderTarget(this.target);
    renderer.clear(true, true, false);
    renderer.render(scene, c);
    const m = this.matrix.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    // The picture runs from 0 to 1. Reversed depth already does, the other kind does not.
    const [scale, shift] = this.reversed ? [1, 0] : [0.5, 0.5];
    m.premultiply(
      new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, scale, shift, 0, 0, 0, 1),
    );
  }

  dispose(): void {
    this.target.dispose();
    this.depth.dispose();
  }
}
