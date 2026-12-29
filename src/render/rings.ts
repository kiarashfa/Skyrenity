import * as THREE from 'three';
import type { Geo } from '../sim/math/geo.ts';
import { pick, type Shared } from './shared.ts';

/** A ring to fly through; `course` is the direction through it, rad. */
export interface Ring {
  at: Geo;
  course: number;
  radius: number;
}

/** No more are shown at once. */
const MOST = 5;

/** `position` lies on a circle of one meter, `normal` leads away from its middle line. */
const VERTEX = /* glsl */ `
uniform float uRadius;
out float vEdge;
void main() {
  vec4 middle = modelMatrix * vec4(position * uRadius, 1.0);
  // Far away it would be thinner than a pixel; close by it is as thick as an arm.
  float thick = max(0.012 * uRadius, 0.0022 * length(middle.xyz));
  vec3 n = mat3(modelMatrix) * normal;
  vEdge = abs(dot(n, normalize(middle.xyz)));
  gl_Position = projectionMatrix * viewMatrix * (middle + vec4(n * thick, 0.0));
}`;
/** Amber light, the same by day and by night: the exposure is taken out. */
const FRAGMENT = /* glsl */ `
in float vEdge;
uniform float uExposure;
uniform float uShow;
out vec4 color;
void main() {
  float a = uShow * (0.35 + 0.65 * vEdge);
  color = vec4(vec3(1.0, 0.56, 0.16) * a / uExposure, a);
}`;

/** Rings of light in the air: the way of a lesson. */
export class Rings {
  readonly group = new THREE.Group();
  readonly meshes: THREE.Mesh[];
  private list: readonly Ring[] = [];

  constructor(shared: Shared) {
    const g = new THREE.TorusGeometry(1, 0.001, 8, 72);
    // From the surface back to the middle line of the tube.
    const [p, n] = [g.getAttribute('position'), g.getAttribute('normal')];
    for (let k = 0; k < p.count; k++) {
      p.setXYZ(k, p.getX(k) - n.getX(k) * 0.001, p.getY(k) - n.getY(k) * 0.001, 0);
    }
    this.meshes = Array.from({ length: MOST }, () => {
      const m = new THREE.Mesh(
        g,
        new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3,
          vertexShader: VERTEX,
          fragmentShader: FRAGMENT,
          uniforms: { ...pick(shared, 'uExposure'), uRadius: { value: 1 }, uShow: { value: 1 } },
          transparent: true,
          // Clouds have to know how far away it is.
          depthWrite: true,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor,
        }),
      );
      m.frustumCulled = false;
      m.visible = false;
      return m;
    });
    this.group.add(...this.meshes);
  }

  show(list: readonly Ring[]): void {
    this.list = list;
  }

  /** `place` tells where a point of the earth lies from the camera. */
  update(place: (g: Geo) => THREE.Vector3): void {
    this.meshes.forEach((m, k) => {
      const r = this.list[k];
      m.visible = !!r;
      if (!r) return;
      m.position.copy(place(r.at));
      m.rotation.y = -r.course;
      const { uRadius, uShow } = (m.material as THREE.ShaderMaterial).uniforms;
      uRadius!.value = r.radius;
      // Those that come later are only hinted at.
      uShow!.value = k ? 0.35 / k : 1;
    });
  }

  dispose(): void {
    this.meshes[0]!.geometry.dispose();
    for (const m of this.meshes) (m.material as THREE.Material).dispose();
  }
}
