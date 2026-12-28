import * as THREE from 'three';

/** Pixels along each of the two halves of the picture. */
const PIXELS = 2048;
/** Smallest edge length of the fine map, m; the wide one is so many times as large, up to a limit. */
const FINE = 420;
const WIDER = 5.5;
const WIDEST = 6500;
/** Room for what stands before the ground, on the way to the sun and behind it, m. */
const DEEP = 3000;
/** The maps are made anew when the sun has moved this far, rad. */
const MOVED = 0.005;

/** Empty fragment shader: only the depth counts. */
export const CAST_FRAGMENT = 'void main() {}';

/** Material for things that throw a shadow. Meshes carry it as `userData.cast`. */
export function castMaterial(
  vertexShader: string,
  uniforms: Record<string, THREE.IUniform>,
  fragmentShader = CAST_FRAGMENT,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms,
    side: THREE.DoubleSide,
    colorWrite: false,
    defines: { CAST: 1 },
  });
}

/** Share of sunlight that buildings, trees and other things leave at a place, seen from the eye. */
export const GLSL_SCENE_SHADOW = /* glsl */ `
uniform highp sampler2DShadow uSceneMap;
/** From the eye into the fine and into the wide half of the map. */
uniform mat4 uSceneSun[2];
/** Size of a pixel of both, m; how dark the shadows are, 0 without a map. */
uniform vec3 uSceneTexel;
float sceneTaps(vec3 q, float half_) {
  const float P = ${(1 / PIXELS).toFixed(8)};
  float light = 0.0;
  light += texture(uSceneMap, vec3((q.x - 0.4 * P + half_) * 0.5, q.y - 1.1 * P, q.z));
  light += texture(uSceneMap, vec3((q.x + 1.1 * P + half_) * 0.5, q.y - 0.4 * P, q.z));
  light += texture(uSceneMap, vec3((q.x + 0.4 * P + half_) * 0.5, q.y + 1.1 * P, q.z));
  light += texture(uSceneMap, vec3((q.x - 1.1 * P + half_) * 0.5, q.y + 0.4 * P, q.z));
  return light * 0.25;
}
/** n is the surface there, or zero for things that throw no shadow themselves. */
float sceneShadow(vec3 p, vec3 n) {
  if (uSceneTexel.z <= 0.0) return 1.0;
  vec3 q = (uSceneSun[0] * vec4(p + n * uSceneTexel.x * 1.7, 1.0)).xyz;
  vec2 off = abs(q.xy - 0.5);
  if (max(off.x, off.y) < 0.492) return 1.0 - uSceneTexel.z * (1.0 - sceneTaps(q, 0.0));
  q = (uSceneSun[1] * vec4(p + n * uSceneTexel.y * 1.7, 1.0)).xyz;
  off = abs(q.xy - 0.5);
  float rim = max(off.x, off.y);
  if (rim > 0.492) return 1.0;
  float light = mix(sceneTaps(q, 1.0), 1.0, smoothstep(0.42, 0.49, rim));
  return 1.0 - uSceneTexel.z * (1.0 - light);
}
`;

/** Below this height of the sun, as a sine, shadows are too long for the maps. */
const LOWEST = 0.028;

interface Half {
  size: number;
  /** Middle of the map in the local frame. */
  middle: THREE.Vector3;
  /** From the local frame into the map. */
  matrix: THREE.Matrix4;
  made: boolean;
  age: number;
  version: number;
}

/**
 * Shadows of everything that stands on the ground. The sun's view of it is drawn into two maps around the
 * camera, a fine one and a wide one, and kept until the camera or the sun has moved on.
 */
export class SceneShadow {
  readonly uniforms;
  /** True while the maps are drawn: then no depth range may be set and no time is taken. */
  drawing = false;
  /** Counts up whenever something new stands somewhere. */
  version = 0;
  readonly target: THREE.WebGLRenderTarget;
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2 * DEEP);
  private readonly halves: Half[];
  private readonly sun = new THREE.Vector3();
  private readonly toMap: THREE.Matrix4;

  constructor(reversed: boolean) {
    const depth = new THREE.DepthTexture(2 * PIXELS, PIXELS, THREE.UnsignedIntType);
    depth.compareFunction = reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    this.target = new THREE.WebGLRenderTarget(2 * PIXELS, PIXELS, {
      depthTexture: depth,
      format: THREE.RedFormat,
    });
    this.target.scissorTest = true;
    const [scale, shift] = reversed ? [1, 0] : [0.5, 0.5];
    this.toMap = new THREE.Matrix4();
    this.toMap.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, scale, shift, 0, 0, 0, 1);
    this.halves = [0, 1].map(() => ({
      size: 0,
      middle: new THREE.Vector3(),
      matrix: new THREE.Matrix4(),
      made: false,
      age: 0,
      version: -1,
    }));
    this.uniforms = {
      uSceneMap: { value: depth },
      uSceneSun: { value: [new THREE.Matrix4(), new THREE.Matrix4()] },
      uSceneTexel: { value: new THREE.Vector3() },
    };
  }

  /** Makes the picture on the graphics chip, so that shaders find one before the first shadow. */
  prepare(renderer: THREE.WebGLRenderer): void {
    renderer.initRenderTarget(this.target);
  }

  /** Forgets both maps, because the local frame has moved. */
  cut(): void {
    for (const h of this.halves) h.made = false;
  }

  /**
   * Draws at most one of the maps, or none. `eye` is the camera in the local frame, `over` its height
   * above the ground, `look` the way it looks. `prepareTrees` gets the middle and reach of the map.
   */
  update(
    renderer: THREE.WebGLRenderer,
    sun: THREE.Vector3,
    eye: THREE.Vector3,
    over: number,
    look: THREE.Vector3,
    groups: THREE.Object3D[],
    prepareTrees: (middle: THREE.Vector3, reach: number) => void,
  ): void {
    const texel = this.uniforms.uSceneTexel.value;
    if (sun.y < LOWEST) {
      texel.z = 0;
      return;
    }
    if (this.sun.angleTo(sun) > MOVED) {
      this.sun.copy(sun);
      for (const h of this.halves) h.version = -1;
    }
    const flat = Math.hypot(look.x, look.z) || 1;
    let drawn = false;
    this.halves.forEach((h, k) => {
      h.age++;
      const least = Math.min(WIDEST, Math.max(FINE, over * 1.4) * (k ? WIDER : 1));
      // Sizes move in steps, or a climb would draw them all the time.
      if (least > h.size || least < h.size * 0.55) {
        h.size = least * 1.2;
        h.version = -1;
      }
      const ahead = h.size * 0.3;
      const middle = new THREE.Vector3(
        eye.x + (look.x / flat) * ahead,
        eye.y - over,
        eye.z + (look.z / flat) * ahead,
      );
      const away = Math.hypot(middle.x - h.middle.x, middle.z - h.middle.z);
      const news = h.version !== this.version && (h.version < 0 || h.age > 24);
      if (!h.made || (!drawn && (away > h.size * 0.12 || news))) {
        drawn = true;
        h.middle.copy(middle);
        prepareTrees(middle, h.size * 0.75);
        this.draw(renderer, h, k, eye, groups);
      }
      const back = new THREE.Matrix4().makeTranslation(eye.x, eye.y, eye.z);
      this.uniforms.uSceneSun.value[k]!.multiplyMatrices(h.matrix, back);
      if (k) texel.y = h.size / PIXELS;
      else texel.x = h.size / PIXELS;
    });
    // They come and go within some minutes, or the whole land would change in one picture.
    texel.z = THREE.MathUtils.smoothstep(sun.y, LOWEST, LOWEST + 0.024);
  }

  private draw(
    renderer: THREE.WebGLRenderer,
    h: Half,
    k: number,
    eye: THREE.Vector3,
    groups: THREE.Object3D[],
  ): void {
    const c = this.camera;
    const r = h.size / 2;
    Object.assign(c, { left: -r, right: r, top: r, bottom: -r });
    c.updateProjectionMatrix();
    c.up.set(0, 0, -1);
    c.position.set(0, 0, 0);
    c.lookAt(-this.sun.x, -this.sun.y, -this.sun.z);
    // Whole pixels only, so that edges stay where they are when the map moves on.
    const step = h.size / PIXELS;
    const turned = h.middle.clone().applyQuaternion(c.quaternion.clone().invert());
    turned.x = Math.round(turned.x / step) * step;
    turned.y = Math.round(turned.y / step) * step;
    const middle = turned.applyQuaternion(c.quaternion);
    const absolute = middle.clone().addScaledVector(this.sun, DEEP);
    // Things stand where the eye sees them.
    c.position.copy(absolute).sub(eye);
    c.updateMatrixWorld();
    this.target.viewport.set(k * PIXELS, 0, PIXELS, PIXELS);
    this.target.scissor.set(k * PIXELS, 0, PIXELS, PIXELS);
    renderer.setRenderTarget(this.target);
    renderer.clear(true, true, false);
    this.drawing = true;
    const before: [THREE.Mesh, THREE.Material | THREE.Material[], boolean][] = [];
    for (const g of groups) {
      g.traverseVisible((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh && !(o as THREE.Points).isPoints) return;
        before.push([m, m.material, m.visible]);
      });
    }
    for (const [m] of before) {
      const cast = m.userData['cast'] as THREE.Material | undefined;
      // Small things would be lost between the pixels of the wide map.
      if (cast && !(k && m.userData['small'])) m.material = cast;
      else m.visible = false;
    }
    for (const g of groups) renderer.render(g as THREE.Scene, c);
    for (const [m, material, visible] of before) {
      m.material = material;
      m.visible = visible;
    }
    this.drawing = false;
    const back = new THREE.Matrix4().makeTranslation(-eye.x, -eye.y, -eye.z);
    h.matrix
      .copy(this.toMap)
      .multiply(c.projectionMatrix)
      .multiply(c.matrixWorldInverse)
      .multiply(back);
    h.made = true;
    h.age = 0;
    h.version = this.version;
  }

  dispose(): void {
    this.target.depthTexture?.dispose();
    this.target.dispose();
  }
}
