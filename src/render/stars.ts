import * as THREE from 'three';
import { pick, type Shared } from './shared.ts';

/** Bytes of one star in the file: right ascension, declination, brightness, color. */
const ENTRY = 6;

/**
 * Reads the list of stars: a count, then for each star right ascension and declination (16 bits each),
 * its magnitude and its color index (8 bits each), the brightest first.
 */
export function readStars(file: ArrayBuffer): { places: Float32Array; looks: Float32Array } {
  const v = new DataView(file);
  const n = v.getUint32(0, true);
  if (file.byteLength !== 4 + n * ENTRY) throw new Error('The list of stars is damaged.');
  const places = new Float32Array(n * 3);
  const looks = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) {
    const at = 4 + k * ENTRY;
    const ra = (v.getUint16(at, true) / 65536) * 2 * Math.PI;
    const dec = (v.getInt16(at + 2, true) / 32767) * (Math.PI / 2);
    places.set([Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)], k * 3);
    looks.set([v.getUint8(at + 4) / 25 - 2, v.getUint8(at + 5) / 100 - 0.5], k * 2);
  }
  return { places, looks };
}

const VERTEX = /* glsl */ `
in vec2 aLook;
uniform mat3 uToLocal;
uniform float uEye;
uniform float uTime;
uniform vec4 uHaze;
uniform float uPixels;
out vec3 vColor;
void main() {
  vec3 dir = uToLocal * position;
  // Real stars differ in light by a factor of four hundred, more than any screen can show.
  float light = 9.0e-5 * uEye * pow(10.0, -0.28 * aLook.x);
  // Through the thick air near the horizon stars get faint and restless.
  float way = 1.0 / (max(dir.y, 0.0) + 0.04);
  vec3 left = exp(-(vec3(0.046, 0.108, 0.26) + uHaze.x * 1400.0 * uHaze.z) * way);
  float restless = min(0.45, 0.05 * way);
  light *= 1.0 + restless * sin(uTime * (7.0 + fract(position.x * 91.7) * 9.0) + position.y * 700.0);
  float warm = clamp((aLook.y + 0.3) / 1.9, 0.0, 1.0);
  vec3 tint = mix(vec3(0.70, 0.83, 1.15), vec3(1.15, 0.80, 0.52), warm);
  vColor = tint * left * light;
  float strength = max(vColor.r, max(vColor.g, vColor.b));
  bool gone = dir.y < -0.05 || strength < 0.012;
  gl_Position = gone ? vec4(0.0, 0.0, -2.0, 1.0) : projectionMatrix * viewMatrix * vec4(dir * 1.0e5, 1.0);
  // Never smaller than this, or stars would flicker while the picture turns.
  gl_PointSize = uPixels * (2.4 + 1.6 * smoothstep(1.0, 12.0, strength));
}`;

const FRAGMENT = /* glsl */ `
in vec3 vColor;
out vec4 color;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot(p, p);
  if (r > 1.0) discard;
  color = vec4(vColor * exp(-r * 3.2) * (1.0 - r), 1.0);
}`;

/** The stars that the eye can see, each in its place, brightness and color. */
export class Stars {
  readonly points: THREE.Points;
  private readonly toLocal = { value: new THREE.Matrix3() };
  private readonly pixels = { value: 1 };
  private readonly eye: { value: number };

  constructor(shared: Shared, file: ArrayBuffer) {
    const { places, looks } = readStars(file);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(places, 3));
    g.setAttribute('aLook', new THREE.BufferAttribute(looks, 2));
    this.eye = shared.uEye;
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: {
          ...pick(shared, 'uEye', 'uTime', 'uHaze'),
          uToLocal: this.toLocal,
          uPixels: this.pixels,
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        depthWrite: false,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
      }),
    );
    this.points.frustumCulled = false;
  }

  /** `height` is that of the picture in pixels. By day nothing is drawn at all. */
  update(stars: THREE.Matrix3, height: number, always = false): void {
    this.toLocal.value.copy(stars);
    this.pixels.value = Math.max(1, height / 1000);
    this.points.visible = always || this.eye.value > 300;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
