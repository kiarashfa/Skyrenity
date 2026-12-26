import * as THREE from 'three';
import type { SunShadow } from '../sun-shadow.ts';

/** Shadow of the own aircraft on the ground, and the sky that it hides from the ground below it. */
export const GLSL_AIRCRAFT_SHADOW = /* glsl */ `
precision highp sampler2DShadow;
uniform sampler2DShadow uCraftShadow;
uniform mat4 uCraftSun;
/** Place of the aircraft from the camera; softness of the shadow's edge, 0 without a shadow. */
uniform vec4 uCraftAt;
/** Direction to the nose, level; share of the sky the aircraft hides. */
uniform vec4 uCraftAhead;
float aircraftShadow(vec3 p) {
  if (uCraftAt.w == 0.0) return 1.0;
  vec3 q = (uCraftSun * vec4(p, 1.0)).xyz;
  vec2 off = abs(q.xy - 0.5);
  if (max(off.x, off.y) > 0.5) return 1.0;
  q.z = clamp(q.z, 0.0, 1.0);
  float turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
  float light = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = turn + float(i) * 2.39996;
    light += texture(uCraftShadow, q + vec3(cos(a), sin(a), 0.0) * uCraftAt.w * sqrt((float(i) + 0.5) / 8.0));
  }
  return light * 0.125;
}
float aircraftCover(vec3 p) {
  if (uCraftAhead.w == 0.0) return 1.0;
  vec2 d = p.xz - uCraftAt.xz;
  if (dot(d, d) > 90.0) return 1.0;
  vec2 q = vec2(dot(d, uCraftAhead.xz), dot(d, vec2(-uCraftAhead.z, uCraftAhead.x)));
  vec2 body = (q + vec2(0.9, 0.0)) / vec2(3.0, 0.75);
  vec2 wing = (q - vec2(0.0, 0.0)) / vec2(0.9, 4.2);
  return 1.0 - uCraftAhead.w * min(0.75, 0.62 * exp(-dot(body, body)) + 0.3 * exp(-dot(wing, wing)));
}
`;

/** The aircraft's shadow as the ground shader needs it. */
export class AircraftShadow {
  readonly uniforms = {
    uCraftShadow: { value: null as THREE.DepthTexture | null },
    uCraftSun: { value: new THREE.Matrix4() },
    uCraftAt: { value: new THREE.Vector4() },
    uCraftAhead: { value: new THREE.Vector4() },
  };

  constructor(private readonly shadow: SunShadow) {
    this.uniforms.uCraftShadow.value = shadow.depth;
  }

  /** True while the aircraft is low enough and the sun high enough for a shadow that can be seen. */
  static shows(height: number, sunHeight: number): boolean {
    return height < 300 && sunHeight > 0.02;
  }

  /** `group` is the aircraft in the picture, `height` its height over the ground. */
  update(group: THREE.Object3D, height: number, sunHeight: number): void {
    const { uCraftSun, uCraftAt, uCraftAhead } = this.uniforms;
    const { x, y, z } = group.position;
    let soft = 0;
    if (AircraftShadow.shows(height, sunHeight)) {
      // The sun is half a degree wide, so edges blur with the way the light still travels.
      const blur = (Math.max(0, height) / sunHeight) * 0.0046 + 0.012;
      soft = Math.min(0.06, blur / (2 * this.shadow.reach));
      uCraftSun.value
        .copy(group.children[0]!.matrixWorld)
        .invert()
        .premultiply(this.shadow.matrix.value);
    }
    uCraftAt.value.set(x, y, z, soft);
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(group.quaternion);
    const level = Math.hypot(ahead.x, ahead.z) || 1;
    uCraftAhead.value.set(
      ahead.x / level,
      0,
      ahead.z / level,
      Math.exp(-Math.max(0, height - 1) / 1.6),
    );
    if (uCraftAhead.value.w < 0.02) uCraftAhead.value.w = 0;
  }
}
