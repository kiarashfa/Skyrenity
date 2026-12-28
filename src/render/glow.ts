import * as THREE from 'three';
import { Fullscreen } from './fullscreen.ts';

/** The first picture has one pixel for this many of the scene along each side, and each next one for twice as many. */
const FIRST = 4;
const LEVELS = 5;

/** Five looks that give each pixel of a picture the same weight. */
const DOWN = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform sampler2D uFrom;
void main() {
  vec2 px = 1.0 / vec2(textureSize(uFrom, 0));
  vec3 c = textureLod(uFrom, vUv, 0.0).rgb * 4.0;
  for (int k = 0; k < 4; k++) c += textureLod(uFrom, vUv + (vec2(float(k & 1), float(k >> 1)) * 2.0 - 1.0) * px, 0.0).rgb;
  color = vec4(c / 8.0, 1.0);
}`;

/** The wider glow, smoothed on its way up, is laid over the tighter one. */
const UP = /* glsl */ `
in vec2 vUv;
out vec4 color;
uniform sampler2D uFrom;
uniform float uShare;
void main() {
  vec2 px = 0.5 / vec2(textureSize(uFrom, 0));
  vec3 c = vec3(0.0);
  c += textureLod(uFrom, vUv + vec2(-2.0, 0.0) * px, 0.0).rgb + textureLod(uFrom, vUv + vec2(2.0, 0.0) * px, 0.0).rgb;
  c += textureLod(uFrom, vUv + vec2(0.0, -2.0) * px, 0.0).rgb + textureLod(uFrom, vUv + vec2(0.0, 2.0) * px, 0.0).rgb;
  c += 2.0 * (textureLod(uFrom, vUv + vec2(-1.0, -1.0) * px, 0.0).rgb + textureLod(uFrom, vUv + vec2(1.0, -1.0) * px, 0.0).rgb);
  c += 2.0 * (textureLod(uFrom, vUv + vec2(-1.0, 1.0) * px, 0.0).rgb + textureLod(uFrom, vUv + vec2(1.0, 1.0) * px, 0.0).rgb);
  color = vec4(c / 12.0 * uShare, 1.0);
}`;

/**
 * Light that scatters in the eye around everything bright: a street of lamps gets a warm shine. The bright parts of the
 * picture are made smaller again and again, then laid over each other from the widest to the tightest.
 */
export class Glow {
  private targets: THREE.WebGLRenderTarget[] = [];
  private readonly from = { value: null as THREE.Texture | null };
  private readonly share = { value: 1 };
  private readonly down = new Fullscreen(DOWN, { uFrom: this.from });
  private readonly up = new Fullscreen(
    UP,
    { uFrom: this.from, uShare: this.share },
    {
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    },
  );

  /** `bright` draws the bright parts of the scene. */
  constructor(private readonly bright: Fullscreen) {}

  draw(renderer: THREE.WebGLRenderer, width: number, height: number): THREE.Texture {
    const [w, h] = [Math.ceil(width / FIRST), Math.ceil(height / FIRST)];
    if (this.targets[0]?.width !== w || this.targets[0].height !== h) {
      for (const t of this.targets) t.dispose();
      this.targets = Array.from(
        { length: LEVELS },
        (_, k) =>
          new THREE.WebGLRenderTarget(Math.max(2, w >> k), Math.max(2, h >> k), {
            type: THREE.UnsignedInt101111Type,
            format: THREE.RGBFormat,
            depthBuffer: false,
          }),
      );
    }
    const { targets } = this;
    this.bright.draw(renderer, targets[0]!);
    for (let k = 1; k < LEVELS; k++) {
      this.from.value = targets[k - 1]!.texture;
      this.down.draw(renderer, targets[k]!);
    }
    for (let k = LEVELS - 1; k > 0; k--) {
      this.from.value = targets[k]!.texture;
      // Wide shine is faint, but it covers much more.
      this.share.value = 0.85;
      this.up.draw(renderer, targets[k - 1]!);
    }
    return targets[0]!.texture;
  }

  dispose(): void {
    for (const t of this.targets) t.dispose();
    this.down.dispose();
    this.up.dispose();
  }
}
