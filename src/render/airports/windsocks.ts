import * as THREE from 'three';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { AIR_KEYS, LIGHT_KEYS, pick, SHADOW_KEYS, type Shared } from '../shared.ts';
import { GLSL_LAND } from '../terrain/land-shadow.ts';

/** Length of the cloth and its openings at the pole and at the end, m. */
const LONG = 3.5;
const WIDE = [0.46, 0.2] as const;
/** Pieces along and around, and stripes. */
const ALONG = 15;
const AROUND = 12;

const VERTEX = /* glsl */ `
in vec3 aSock;
uniform vec4 uAir;
uniform vec2 uAirWay;
uniform sampler2D uNoise;
uniform float uTime;
uniform vec2 uLandEye;
uniform vec2 uLandMeter;
out vec3 vPos;
out vec3 vSide;
out vec2 vLand;
out float vAlong;

void main() {
  // position.x runs along the cloth from 0 to 1, y is the angle around it.
  vec3 pole = (modelMatrix * vec4(aSock, 1.0)).xyz;
  float luck = fract(aSock.x * 0.317 + aSock.z * 0.713);
  float gust = texture(uNoise, (pole.xz + uAirWay) * 0.0013).x - 0.5;
  float speed = uAir.z * max(0.0, 1.0 + 0.9 * gust);
  // It lifts at 3 knots and stands straight out at 15.
  float full = smoothstep(0.6, 7.7, speed);
  float swing = 0.24 * gust + 0.07 * sin(uTime * 0.7 + luck * 40.0);
  float c = cos(swing);
  float s = sin(swing);
  vec3 way = normalize(vec3(uAir.x * c - uAir.y * s, 0.0, uAir.x * s + uAir.y * c) + vec3(1e-4, 0.0, 0.0));
  vec3 side = vec3(-way.z, 0.0, way.x);
  // Summed along the cloth: the end hangs more than the piece at the ring, and waves run toward it.
  vec3 at = vec3(0.0);
  vec3 dir = way;
  const int STEPS = ${ALONG};
  float piece = ${LONG.toFixed(2)} / float(STEPS);
  float t = position.x * float(STEPS);
  for (int k = 0; k <= STEPS; k++) {
    float x = (float(k) + 0.5) / float(STEPS);
    float hang = mix(1.45, 0.06, full) * smoothstep(-0.12, mix(0.22, 0.9, full), x);
    float wave = sin(uTime * (3.0 + speed * 0.9) - x * 7.0 + luck * 60.0) * 0.16 * x * min(1.0, speed / 6.0);
    float flap = sin(uTime * (2.3 + speed * 0.7) - x * 5.0 + luck * 20.0) * 0.12 * x * min(1.0, speed / 6.0);
    dir = normalize(way * cos(hang + wave) - vec3(0.0, sin(hang + wave), 0.0) + side * flap);
    float part = clamp(t - float(k), 0.0, 1.0);
    at += dir * piece * part;
    if (part < 1.0) break;
  }
  vec3 up = normalize(cross(side, dir));
  // Without wind the cloth falls together.
  float open = mix(mix(0.45, 1.0, full), 1.0, 1.0 - smoothstep(0.0, 0.25, position.x));
  float r = mix(${WIDE[0].toFixed(2)}, ${WIDE[1].toFixed(2)}, position.x) * 0.5;
  vSide = side * cos(position.y) * r + up * sin(position.y) * r * open;
  vPos = pole + way * 0.22 + at + vSide * 2.0;
  vAlong = position.x;
  vLand = uLandEye + vPos.xz * uLandMeter;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

const FRAGMENT = /* glsl */ `
in vec3 vPos;
in vec3 vSide;
in vec2 vLand;
in float vAlong;
out vec4 color;
${GLSL_SKY}
${GLSL_CLOUD_SHADOW}
${GLSL_LIGHT}
${GLSL_LAND}
void main() {
  vec3 n = normalize(vSide);
  bool inner = dot(n, vPos) > 0.0;
  if (inner) n = -n;
  vec2 land = landLight(vLand);
  float sun = land.x * cloudShadow(vPos);
  float stripe = vAlong * 5.0;
  float w = max(fwidth(stripe), 1e-4);
  float white = clamp((0.5 - abs(mod(stripe - 0.5, 2.0) - 1.0)) / w + 0.5, 0.0, 1.0);
  vec3 c = mix(vec3(0.80, 0.17, 0.025), vec3(0.78, 0.78, 0.74), white);
  // Thin cloth: part of the light of the other side comes through.
  float facing = dot(n, uSunDir);
  vec3 lit = uSunColor * (max(facing, 0.0) + 0.35 * max(-facing, 0.0)) * sun + ambient(n) * land.y;
  // It has a lamp of its own at night.
  lit += lampLight(vPos, 6.0) * 0.6 + beamLight(vPos, n) + vec3(1.0, 0.86, 0.66) * uLampPower * 0.25;
  color = vec4(c * lit * (inner ? 0.62 : 1.0), 1.0);
}`;

/** The cloth of the windsocks: it turns, lifts and flutters with the wind near the ground. */
export class Windsocks {
  readonly material: THREE.ShaderMaterial;
  private readonly shape = new THREE.BufferGeometry();

  constructor(shared: Shared, ground: Record<string, THREE.IUniform>) {
    const points: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= ALONG; i++) {
      for (let j = 0; j <= AROUND; j++) {
        points.push(i / ALONG, (j / AROUND) * 2 * Math.PI, 0);
        if (i === ALONG || j === AROUND) continue;
        const a = i * (AROUND + 1) + j;
        const b = a + AROUND + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    this.shape.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    this.shape.setIndex(index);
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        ...pick(shared, 'uSky', 'uGray', ...AIR_KEYS, ...SHADOW_KEYS, ...LIGHT_KEYS),
        ...ground,
      },
      side: THREE.DoubleSide,
    });
  }

  /** The socks of one airport, by the place of their rings in the axes of the airport. */
  of(places: readonly (readonly [number, number, number])[]): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', this.shape.getAttribute('position'));
    g.setIndex(this.shape.getIndex());
    g.setAttribute(
      'aSock',
      new THREE.InstancedBufferAttribute(Float32Array.from(places.flat()), 3),
    );
    g.instanceCount = places.length;
    const box = new THREE.Box3();
    for (const p of places) box.expandByPoint(new THREE.Vector3(...p));
    g.boundingSphere = box.expandByScalar(5).getBoundingSphere(new THREE.Sphere());
    return new THREE.Mesh(g, this.material);
  }

  dispose(): void {
    this.shape.dispose();
    this.material.dispose();
  }
}
