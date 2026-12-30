import * as THREE from 'three';
import { type Livery, LIVERY_HEIGHT, LIVERY_LEVELS, LIVERY_WIDTH } from './livery.ts';
import type { LiveryJob, LiveryPicture } from './livery-worker.ts';

/** The pictures of all liveries on the graphics chip, one layer each. A worker draws them. */
export class LiveryPictures {
  readonly texture: THREE.ExternalTexture;
  readonly bytes: number;
  private readonly gl: WebGL2RenderingContext;
  private readonly format: number;
  private readonly scale: number;
  private readonly arrived: LiveryPicture[] = [];
  private worker: Worker | null;
  private left: number;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    liveries: readonly Livery[],
    private readonly packed: boolean,
    /** Address of the font for the titles. */
    letters: string,
  ) {
    const gl = (this.gl = renderer.getContext() as WebGL2RenderingContext);
    this.format = packed
      ? gl.getExtension('WEBGL_compressed_texture_s3tc_srgb')!.COMPRESSED_SRGB_S3TC_DXT1_EXT
      : gl.SRGB8_ALPHA8;
    // Plain pixels take eight times the room, so they come at half the size.
    this.scale = packed ? 1 : 0.5;
    this.left = liveries.length;
    const [w, h] = [LIVERY_WIDTH * this.scale, LIVERY_HEIGHT * this.scale];
    const t = gl.createTexture();
    const a = gl.TEXTURE_2D_ARRAY;
    renderer.state.bindTexture(a, t);
    gl.texStorage3D(a, LIVERY_LEVELS, this.format, w, h, Math.max(1, liveries.length));
    gl.texParameteri(a, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(a, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(a, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(a, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) gl.texParameteri(a, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    this.texture = new THREE.ExternalTexture(t);
    this.bytes = liveries.length * w * h * (packed ? 0.5 : 4) * 1.333;
    this.worker = null;
    if (!liveries.length) return;
    this.worker = new Worker(new URL('./livery-worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<LiveryPicture>) => this.arrived.push(e.data);
    // Aircraft without paint are better than a flight that never begins.
    this.worker.onerror = () => (this.left = 0);
    const job: LiveryJob = {
      font: new URL(letters, location.href).href,
      packed,
      scale: this.scale,
      liveries: liveries.map((livery, layer) => ({ layer, livery })),
    };
    this.worker.postMessage(job);
  }

  /** All of them are on the chip. */
  get settled(): boolean {
    return this.left <= 0;
  }

  /** Brings one finished picture to the chip; call it once a frame. */
  update(): void {
    const one = this.arrived.shift();
    if (!one) return;
    const { gl } = this;
    const { state } = this.renderer;
    const a = gl.TEXTURE_2D_ARRAY;
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    state.bindTexture(a, this.texture.sourceTexture as WebGLTexture);
    one.levels.forEach((data, level) => {
      const w = (LIVERY_WIDTH * this.scale) >> level;
      const h = (LIVERY_HEIGHT * this.scale) >> level;
      if (this.packed) {
        gl.compressedTexSubImage3D(a, level, 0, 0, one.layer, w, h, 1, this.format, data);
      } else {
        gl.texSubImage3D(a, level, 0, 0, one.layer, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
      }
    });
    if (--this.left === 0) this.stop();
  }

  private stop(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  dispose(): void {
    this.stop();
    this.gl.deleteTexture(this.texture.sourceTexture as WebGLTexture);
  }
}
