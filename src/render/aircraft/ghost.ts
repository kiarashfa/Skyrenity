import * as THREE from 'three';
import { pick, type Shared } from '../shared.ts';
import { type Exterior, placeParts, restingPose } from './exterior.ts';
import { PARTS } from './shaders.ts';

const VERTEX = /* glsl */ `
in vec4 aInfo;
uniform mat4 uPart[${PARTS}];
out vec3 vWay;
out vec3 vNormal;
void main() {
  ivec4 info = ivec4(aInfo + 0.5);
  if ((info.w & 7) == 3) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  mat4 part = uPart[info.x];
  vec4 w = modelMatrix * (part * vec4(position, 1.0));
  vWay = w.xyz;
  vNormal = mat3(modelMatrix) * (mat3(part) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/**
 * Mint, because no sky, sea or town has that color. The exposure is taken out: it looks the same by
 * day and night.
 */
const FRAGMENT = /* glsl */ `
in vec3 vWay;
in vec3 vNormal;
uniform float uExposure;
uniform float uShow;
out vec4 color;
void main() {
  vec3 n = normalize(vNormal);
  float edge = 1.0 - abs(dot(n, normalize(vWay)));
  float a = uShow * mix(0.66, 0.9, edge * edge);
  // Lit a little from above, so that its shape and its bank can be seen.
  vec3 c = mix(vec3(0.0, 0.16, 0.15), vec3(0.10, 0.85, 0.62), 0.5 + 0.5 * n.y) / uExposure;
  color = vec4(c * a, a);
}`;

/** Somebody else's run: the shape of the own aircraft, made of light. It throws no shadow. */
export class GhostCraft {
  readonly group = new THREE.Group();
  /** First only how far away it is, so that nothing inside shines through. */
  readonly depth: THREE.Mesh;
  readonly light: THREE.Mesh;
  private readonly pose = restingPose();
  private readonly parts = Array.from({ length: PARTS }, () => new THREE.Matrix4());
  private readonly seen = { value: 0 };
  private flaps = NaN;

  constructor(
    shared: Shared,
    private readonly own: Exterior,
  ) {
    const material = (more: THREE.ShaderMaterialParameters) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: { ...pick(shared, 'uExposure'), uPart: { value: this.parts }, uShow: this.seen },
        ...more,
      });
    this.depth = new THREE.Mesh(own.shape, material({ colorWrite: false }));
    this.light = new THREE.Mesh(
      own.shape,
      material({
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    const inner = new THREE.Group();
    inner.position.copy(own.center).negate();
    inner.add(this.depth, this.light);
    this.group.add(inner);
    for (const m of [this.depth, this.light]) m.frustumCulled = false;
    this.group.visible = false;
  }

  show(share: number, flaps: number): void {
    this.group.visible = share > 0.01;
    this.seen.value = share;
    if (!this.group.visible || Math.abs(flaps - this.flaps) < 0.002) return;
    this.flaps = this.pose.flaps = flaps;
    placeParts(this.own.model, this.pose, this.parts);
    // Its propeller turns too fast to be seen.
    this.parts[this.own.model.parts.indexOf('blades')]!.makeScale(0, 0, 0);
  }

  dispose(): void {
    for (const m of [this.depth, this.light]) (m.material as THREE.Material).dispose();
  }
}
