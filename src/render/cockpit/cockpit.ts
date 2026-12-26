import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { LIGHT_KEYS, pick, type Shared } from '../shared.ts';
import { buildCockpit } from './build.ts';

const VERTEX = /* glsl */ `
in vec3 color;
in vec2 surface;
uniform mat4 uNear;
uniform mat4 uSunView;
out vec3 vLocal;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vNormalLocal;
out vec3 vColor;
out vec2 vSurface;
out vec3 vSun;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vLocal = position;
  vWorld = w.xyz;
  vNormalLocal = normal;
  vNormal = mat3(modelMatrix) * normal;
  vColor = color;
  vSurface = surface;
  vSun = (uSunView * vec4(position + normal * 0.004, 1.0)).xyz * 0.5 + 0.5;
  gl_Position = uNear * viewMatrix * w;
}`;

const FRAGMENT = /* glsl */ `
precision highp sampler2DShadow;
in vec3 vLocal;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vNormalLocal;
in vec3 vColor;
in vec2 vSurface;
in vec3 vSun;
out vec4 color;
uniform sampler2D uNoise;
uniform sampler2DShadow uShadow;
uniform vec3 uSunDir;
uniform float uSunOnRoof;
${GLSL_SKY}
${GLSL_LIGHT}
/** Light through the windows by direction: open ahead and to the sides, closed by roof and floor. */
float opening(vec3 n) {
  float ahead = max(-n.z, 0.0);
  float side = abs(n.x);
  return 0.62 + 0.42 * ahead + 0.36 * side + 0.22 * n.y;
}
void main() {
  vec3 n = normalize(vNormal);
  vec3 dir = normalize(vWorld);
  if (dot(n, dir) > 0.0) n = -n;
  // Fine grain on every surface, taken from the side it faces most.
  vec3 a = abs(vNormalLocal);
  vec2 uv = a.z > a.x && a.z > a.y ? vLocal.xy : (a.y > a.x ? vLocal.xz : vLocal.yz);
  vec4 g = texture(uNoise, uv * 9.0);
  vec4 w = texture(uNoise, uv * 1.3);
  n = normalize(n + (g.xyz - 0.5) * 0.10);
  float rough = clamp(vSurface.x + (w.x - 0.5) * 0.25, 0.12, 1.0);
  vec3 base = vColor * (0.82 + 0.36 * w.y);
  float shadow = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(float(k & 1) - 0.5, float(k >> 1) - 0.5) * 0.0011;
    shadow += texture(uShadow, vec3(vSun.xy + o, vSun.z));
  }
  shadow *= 0.25 * uSunOnRoof;
  vec3 h = normalize(uSunDir - dir);
  float nl = max(dot(n, uSunDir), 0.0);
  float nh = max(dot(n, h), 0.0);
  float nv = max(dot(n, -dir), 0.02);
  float r2 = rough * rough;
  float dd = nh * nh * (r2 * r2 - 1.0) + 1.0;
  float shine = r2 * r2 / (3.14159 * dd * dd) / (4.0 * mix(r2, 1.0, nl) * mix(r2, 1.0, nv) + 1e-3);
  float edge = 0.04 + 0.96 * pow(1.0 - max(dot(h, -dir), 0.0), 5.0);
  vec3 soft = ambient(n) * vSurface.y * opening(normalize(vNormalLocal));
  vec3 r = reflect(dir, n);
  float gloss = (0.04 + 0.5 * pow(1.0 - nv, 5.0)) * (1.0 - rough);
  vec3 c = base * (soft + uSunColor * nl * shadow) + uSunColor * shadow * nl * shine * edge * 0.6
    + skyColor(r) * gloss * vSurface.y * 0.7;
  color = vec4(c, 1.0);
}`;

const GLASS = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec3 vLocal;
out vec4 color;
uniform sampler2D uNoise;
uniform vec3 uSunDir;
${GLSL_SKY}
${GLSL_LIGHT}
void main() {
  vec3 dir = normalize(vWorld);
  vec3 n = normalize(vNormal);
  float f = pow(1.0 - abs(dot(n, dir)), 5.0);
  vec4 dust = texture(uNoise, vLocal.xy * 3.0);
  vec4 fine = texture(uNoise, vLocal.yx * 11.0);
  float sun = pow(max(dot(dir, uSunDir), 0.0), 24.0);
  float mark = smoothstep(0.62, 0.9, dust.x * 0.5 + fine.y * 0.5);
  vec3 c = skyColor(reflect(dir, n)) * f * 0.35 + uSunColor * sun * (0.012 + mark * 0.05);
  color = vec4(c, clamp(f * 0.35 + mark * 0.02, 0.0, 1.0));
}`;

const SHADOW_SIZE = 1024;

/** The cabin around the pilot: solid parts, glass, and the shadow the sun throws inside. */
export class Cockpit {
  readonly group = new THREE.Group();
  readonly solid: THREE.Mesh[] = [];
  readonly glass: THREE.Mesh;
  readonly triangles: number;
  private readonly near = { value: new THREE.Matrix4() };
  private readonly sunView = { value: new THREE.Matrix4() };
  private readonly sunOn = { value: 1 };
  private readonly shadow: THREE.WebGLRenderTarget;
  private readonly shadowScene = new THREE.Scene();
  private readonly shadowCamera = new THREE.OrthographicCamera(-1.15, 1.15, 1.15, -1.15, 0.1, 6);
  private readonly lastSun = new THREE.Vector3(9, 9, 9);

  constructor(
    private readonly shared: Shared,
    private readonly reversed: boolean,
  ) {
    const depth = new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE, THREE.FloatType);
    depth.compareFunction = reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    this.shadow = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, { depthTexture: depth });
    const uniforms = {
      ...pick(shared, 'uSky', 'uNoise', 'uSunDir', ...LIGHT_KEYS),
      uNear: this.near,
      uSunView: this.sunView,
      uShadow: { value: depth },
      uSunOnRoof: this.sunOn,
    };
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms,
      side: THREE.DoubleSide,
    });
    const parts = buildCockpit();
    for (const g of parts) {
      const m = new THREE.Mesh(g, material);
      m.frustumCulled = false;
      this.solid.push(m);
      this.group.add(m);
    }
    this.triangles = parts.reduce((n, g) => n + (g.index!.count ?? 0) / 3, 0);

    const pane = new THREE.PlaneGeometry(1.1, 0.62, 24, 12);
    const p = pane.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setZ(i, -0.35 * p.getX(i) ** 2);
    pane.computeVertexNormals();
    pane.rotateX(-0.75).translate(0.3, 0.06, -0.62);
    this.glass = new THREE.Mesh(
      pane,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERTEX.replace('in vec3 color;\nin vec2 surface;', '')
          .replace('vColor = color;', 'vColor = vec3(0.0);')
          .replace('vSurface = surface;', 'vSurface = vec2(0.0);'),
        fragmentShader: GLASS,
        uniforms,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.glass.frustumCulled = false;
    this.group.add(this.glass);

    // Everything that throws a shadow, in one piece, plus the skin of the aircraft.
    const cast = mergeGeometries(
      parts.map((g) => {
        const c = g.clone();
        for (const k of Object.keys(c.attributes)) if (k !== 'position') c.deleteAttribute(k);
        return c;
      }),
    );
    const caster = new THREE.Mesh(
      cast,
      new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }),
    );
    caster.frustumCulled = false;
    this.shadowScene.add(caster);
  }

  /** The cabin uses its own near plane when depth is not reversed. */
  setProjection(m: THREE.Matrix4): void {
    this.near.value.copy(m);
  }

  /** Redraws the shadow when the sun has moved inside the cabin. */
  updateShadow(renderer: THREE.WebGLRenderer): boolean {
    const back = this.group.quaternion.clone().invert();
    const sun = this.shared.uSunDir.value.clone().applyQuaternion(back);
    if (sun.angleTo(this.lastSun) < 0.012) return false;
    this.lastSun.copy(sun);
    const c = this.shadowCamera;
    c.position.set(0.3, -0.25, -0.2).addScaledVector(sun, 3);
    c.up.set(0, Math.abs(sun.y) > 0.95 ? 0 : 1, Math.abs(sun.y) > 0.95 ? 1 : 0);
    c.lookAt(0.3, -0.25, -0.2);
    c.updateMatrixWorld();
    renderer.setRenderTarget(this.shadow);
    renderer.clear(true, true, false);
    renderer.render(this.shadowScene, c);
    this.sunView.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    if (this.reversed) {
      // Depth already runs from 0 to 1 here, so undo the shift that the shader adds.
      const m = new THREE.Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, -1, 0, 0, 0, 1);
      this.sunView.value.premultiply(m);
    }
    return true;
  }

  dispose(): void {
    this.shadow.dispose();
    for (const m of this.solid) m.geometry.dispose();
  }
}
