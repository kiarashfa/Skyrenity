import * as THREE from 'three';
import type { Strike } from '../../world/storm.ts';

const MOST = 160;

const VERTEX = /* glsl */ `
in vec3 aFrom;
in vec4 aTo;
uniform vec3 uFoot;
uniform float uPixel;
void main() {
  vec3 a = uFoot + aFrom;
  vec3 b = uFoot + aTo.xyz;
  vec3 p = mix(a, b, position.y);
  float wide = max(1.4 * aTo.w, length(p) * uPixel * (0.7 + 1.3 * aTo.w));
  p += normalize(cross(b - a, p)) * position.x * wide;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAGMENT = /* glsl */ `
out vec4 color;
uniform float uLight;
void main() { color = vec4(vec3(0.80, 0.86, 1.0) * uLight, 1.0); }`;

/** The channel of one flash that reaches the ground, with its branches. */
export class Bolt {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly from = new Float32Array(MOST * 3);
  private readonly to = new Float32Array(MOST * 4);
  private readonly u = {
    uFoot: { value: new THREE.Vector3() },
    uPixel: { value: 0.001 },
    uLight: { value: 0 },
  };
  private count = 0;
  private drawn = -1;
  private readonly place = new THREE.Vector3();

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    const quad = [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(quad, 3));
    g.setAttribute('aFrom', new THREE.InstancedBufferAttribute(this.from, 3));
    g.setAttribute('aTo', new THREE.InstancedBufferAttribute(this.to, 4));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: this.u,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** `eye` in local axes; `light` in the units of the picture. A new `number` makes a new channel. */
  update(
    strike: Strike | null,
    number: number,
    eye: THREE.Vector3,
    cloudM: number,
    light: number,
    pixel: number,
  ): void {
    if (strike?.bolt && number !== this.drawn) {
      this.drawn = number;
      this.place.set(eye.x + strike.x, 0, eye.z + strike.z);
      this.grow(strike.seed, cloudM);
    }
    this.mesh.visible = !!strike?.bolt && light > 0.02;
    this.u.uFoot.value.copy(this.place).sub(eye);
    this.u.uLight.value = light;
    this.u.uPixel.value = pixel;
  }

  private grow(seed: number, top: number): void {
    let s = Math.floor(seed * 2 ** 32) >>> 0;
    const random = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
    this.count = 0;
    const add = (a: THREE.Vector3, b: THREE.Vector3, w: number) => {
      if (this.count >= MOST) return;
      this.from.set([a.x, a.y, a.z], this.count * 3);
      this.to.set([b.x, b.y, b.z, w], this.count * 4);
      this.count++;
    };
    const run = (start: THREE.Vector3, floor: number, lean: number, w: number, depth: number) => {
      const p = start.clone();
      const aim = random() * 2 * Math.PI;
      while (p.y > floor && this.count < MOST) {
        const q = p.clone();
        const step = 26 + 34 * random();
        q.y = Math.max(floor, q.y - step);
        q.x += (random() - 0.5) * step * 1.3 + Math.sin(aim) * lean * step;
        q.z += (random() - 0.5) * step * 1.3 + Math.cos(aim) * lean * step;
        add(p, q, w);
        if (depth < 2 && random() < 0.13) {
          run(q, Math.max(0, q.y - top * (0.15 + 0.35 * random())), 0.9, w * 0.4, depth + 1);
        }
        p.copy(q);
      }
    };
    // Up into the cloud, so that its upper end is never seen.
    run(new THREE.Vector3(0, top + 120, 0), -40, 0.25, 1, 0);
    const g = this.mesh.geometry;
    g.instanceCount = this.count;
    g.getAttribute('aFrom').needsUpdate = true;
    g.getAttribute('aTo').needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
