import * as THREE from 'three';
import type { Files } from '../../platform/data.ts';
import { GLSL_CLOUD_SHADOW, GLSL_LIGHT, GLSL_SKY } from '../glsl.ts';
import { GLSL_LAMPS } from '../lamps/light.ts';
import { loadModel, loadPicture } from '../model-file.ts';
import { GLSL_AROUND } from './shaders.ts';

/** What is known about a head or an outfit besides its shape. Colors are linear. */
interface Extras {
  /** Usual color of the skin. */
  tone: [number, number, number];
  /** Where the neck turns. */
  pivot?: [number, number, number];
  /** Corners that are always drawn; behind them comes what can be left out. */
  always: number;
}
interface Piece {
  shape: THREE.BufferGeometry;
  picture: THREE.Texture;
  extras: Extras;
}

/** Middle of each seat, m to the right. Heads are stored in the middle of the aircraft. */
const SEATS = [-0.255, 0.25] as const;

const VERTEX = /* glsl */ `
in vec4 aTint;
in vec4 aInfo;
/** Turn of the head about the neck, and where the neck is. */
uniform float uTurn;
uniform vec3 uNeck;
uniform mat4 uSunView;
uniform float uOver;
${GLSL_CLOUD_SHADOW}
${GLSL_LAMPS}
flat out float vCloud;
flat out vec3 vLamps;
flat out float vPlain;
out vec3 vPlace;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vSun;
out vec3 vColor;
out vec2 vAt;
void main() {
  // The neck twists: the closer to the head, the more of the turn.
  float a = -uTurn * aInfo.y / 255.0;
  vec2 cs = vec2(cos(a), sin(a));
  vec3 p = position - uNeck;
  p.xz = vec2(p.x * cs.x + p.z * cs.y, p.z * cs.x - p.x * cs.y);
  p += uNeck;
  vec3 n = vec3(normal.x * cs.x + normal.z * cs.y, normal.y, normal.z * cs.x - normal.x * cs.y);
  vPlace = p;
  vPlain = 1.0 - aTint.a;
  vColor = aTint.rgb;
  vAt = uv;
  vNormal = mat3(modelMatrix) * n;
  vSun = (uSunView * vec4(p + n * 0.012, 1.0)).xyz;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vWorld = w.xyz;
  vCloud = cloudShadow(modelMatrix[3].xyz);
  vLamps = lampLight(modelMatrix[3].xyz, uOver);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAGMENT = /* glsl */ `
precision highp sampler2DShadow;
flat in float vCloud;
flat in vec3 vLamps;
flat in float vPlain;
in vec3 vPlace;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vSun;
in vec3 vColor;
in vec2 vAt;
out vec4 color;
uniform sampler2D uPicture;
uniform sampler2DShadow uShadow;
uniform mat4 modelMatrix;
/** Color that turns the skin of an outfit into that of the head, and whether this is an outfit. */
uniform vec4 uSkin;
uniform float uPanel;
uniform vec3 uSunDir;
${GLSL_SKY}
${GLSL_LIGHT}
${GLSL_AROUND}
void main() {
  vec3 base = vColor;
  float shine = 0.02;
  if (vPlain < 0.5) {
    vec4 c = texture(uPicture, vAt);
    if (uSkin.w > 0.5) base = c.rgb * mix(vec3(1.0), uSkin.rgb, clamp((1.0 - c.a) * 2.0, 0.0, 1.0));
    else {
      // Hair is cut out of its picture.
      if (c.a < 0.45) discard;
      base = c.rgb;
    }
  } else shine = 0.10;
  vec3 dir = normalize(vWorld);
  vec3 n = normalize(vNormal);
  float sun = texture(uShadow, vSun) * vCloud * 0.55;
  vec3 soft = (mix(groundLight() * 0.9, uAmbientUp, 0.5 + 0.5 * n.y) + vLamps * 0.7) * 0.55;
  // Skin and cloth let some light around the edge of the shade.
  float lit = max((dot(n, uSunDir) + 0.18) / 1.18, 0.0);
  vec3 to = vec3(vPlace.x * 0.6, 0.08, 1.98) - vPlace;
  vec3 own = transpose(mat3(modelMatrix)) * n;
  vec3 panel = vec3(1.0, 0.36, 0.17) * 0.05 * uPanel * max(dot(own, normalize(to)) + 0.1, 0.0) / (0.10 + dot(to, to));
  vec3 c = base * (uSunColor * lit * sun + soft + panel);
  float edge = pow(1.0 - max(dot(n, -dir), 0.0), 4.0);
  c += around(reflect(dir, n)) * shine * (0.4 + 2.0 * edge) * 0.6;
  color = vec4(c, 1.0);
}`;

/** Loads one file with its picture. */
async function piece(files: Files, name: string): Promise<Piece> {
  const [{ shape, extras }, picture] = await Promise.all([
    loadModel<Extras>(files(`people/${name}.glb`)),
    loadPicture(files(`people/${name}.webp`)),
  ]);
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.generateMipmaps = true;
  picture.minFilter = THREE.LinearMipmapLinearFilter;
  return { shape: shape('person'), picture, extras };
}

/** The two people in front, seen through the windows. They are not drawn from the seat. */
export class People {
  readonly group = new THREE.Group();
  /** Where they look, rad, right positive, and the light of the panel. */
  private readonly turns = SEATS.map(() => ({ value: 0 }));
  private readonly panel = { value: 0 };
  private readonly seated: (THREE.Object3D | null)[] = [null, null];
  private readonly asked = [0, 0];
  /** Called for every new shape, so that it is drawn at its time. */
  onShape: (m: THREE.Mesh) => void = () => {};

  constructor(private readonly light: Record<string, THREE.IUniform>) {}

  /** Puts somebody on a seat, 0 left. Whoever sat there stays until the new files are here. */
  async seat(
    k: 0 | 1,
    who: { head: string; outfit: string; glasses: boolean },
    files: Files,
  ): Promise<void> {
    const mine = ++this.asked[k]!;
    const [head, body] = await Promise.all([piece(files, who.head), piece(files, who.outfit)]);
    if (mine !== this.asked[k]) {
      for (const p of [head, body]) [p.shape, p.picture].forEach((d) => d.dispose());
      return;
    }
    const place = new THREE.Group();
    const [r, g, b] = head.extras.tone.map((v, i) => v / Math.max(0.01, body.extras.tone[i]!));
    const neck = new THREE.Vector3(...(head.extras.pivot ?? [0, 0, 0]));
    const mesh = (p: Piece, isBody: boolean) => {
      const m = new THREE.Mesh(
        p.shape,
        new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3,
          vertexShader: VERTEX,
          fragmentShader: FRAGMENT,
          uniforms: {
            ...this.light,
            uPicture: { value: p.picture },
            uSkin: { value: new THREE.Vector4(r, g, b, isBody ? 1 : 0) },
            uTurn: isBody ? { value: 0 } : this.turns[k]!,
            uNeck: { value: isBody ? new THREE.Vector3() : neck },
            uPanel: this.panel,
          },
        }),
      );
      m.frustumCulled = false;
      this.onShape(m);
      place.add(m);
      return m;
    };
    const all = (g: THREE.BufferGeometry) => g.getIndex()?.count ?? 0;
    // An outfit holds both poses, one after the other; a head has its glasses at the end.
    mesh(body, true).geometry.setDrawRange(
      k ? body.extras.always : 0,
      k ? all(body.shape) - body.extras.always : body.extras.always,
    );
    const face = mesh(head, false);
    face.geometry.setDrawRange(0, who.glasses ? all(head.shape) : head.extras.always);
    face.position.x = SEATS[k];
    this.leave(k);
    this.seated[k] = place;
    this.group.add(place);
  }

  private leave(k: 0 | 1): void {
    const old = this.seated[k];
    if (!old) return;
    this.group.remove(old);
    for (const m of old.children as THREE.Mesh[]) {
      m.geometry.dispose();
      const material = m.material as THREE.ShaderMaterial;
      (material.uniforms['uPicture']!.value as THREE.Texture).dispose();
      material.dispose();
    }
    this.seated[k] = null;
  }

  update(looks: readonly [number, number], panel: number, inside: boolean): void {
    this.group.visible = !inside;
    this.panel.value = panel;
    looks.forEach((v, k) => (this.turns[k]!.value = v));
  }

  dispose(): void {
    this.leave(0);
    this.leave(1);
  }
}
