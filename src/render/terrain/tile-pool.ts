import * as THREE from 'three';
import { CELLS, HEIGHT_SIDE, KINDS_SIDE } from '../../world/tiles.ts';
import type { TileResult } from '../../world/tile-worker.ts';

const PICTURE = 512;
const LEVELS = 8;

/** Texture arrays with one layer per loaded tile: heights, surface and picture. */
export class TilePool {
  readonly heights: THREE.ExternalTexture;
  readonly surface: THREE.ExternalTexture;
  readonly picture: THREE.ExternalTexture;
  readonly kinds: THREE.ExternalTexture;
  readonly bytes: number;
  private readonly gl: WebGL2RenderingContext;
  private readonly format: number;
  private readonly free: number[];

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    readonly layers: number,
    readonly packed: boolean,
  ) {
    const gl = (this.gl = renderer.getContext() as WebGL2RenderingContext);
    this.free = Array.from({ length: layers }, (_, i) => layers - 1 - i);
    this.format = packed
      ? gl.getExtension('WEBGL_compressed_texture_s3tc_srgb')!.COMPRESSED_SRGB_S3TC_DXT1_EXT
      : gl.SRGB8_ALPHA8;
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    const make = (levels: number, format: number, size: number, smooth: boolean) => {
      const t = gl.createTexture();
      renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, format, size, size, layers);
      const set = (k: number, v: number) => gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
      set(gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      set(gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      set(gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
      const min = levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : smooth ? gl.LINEAR : gl.NEAREST;
      set(gl.TEXTURE_MIN_FILTER, min);
      if (levels > 1 && aniso) set(aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      return new THREE.ExternalTexture(t);
    };
    this.heights = make(1, gl.R32F, HEIGHT_SIDE, false);
    this.surface = make(1, gl.RGBA8, CELLS, true);
    this.picture = make(LEVELS, this.format, PICTURE, true);
    this.kinds = make(1, gl.RGBA8, KINDS_SIDE, true);
    const picture = PICTURE * PICTURE * (packed ? 0.5 : 4) * 1.333;
    this.bytes = layers * (picture + HEIGHT_SIDE ** 2 * 4 + CELLS ** 2 * 4 + KINDS_SIDE ** 2 * 4);
  }

  get available(): number {
    return this.free.length;
  }

  release(layer: number): void {
    this.free.push(layer);
  }

  upload(tile: TileResult): number {
    const layer = this.free.pop();
    if (layer === undefined) throw new Error('No free tile layer');
    const { gl } = this;
    const { state } = this.renderer;
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    const a = gl.TEXTURE_2D_ARRAY;
    state.bindTexture(a, this.heights.sourceTexture as WebGLTexture);
    const h = HEIGHT_SIDE;
    gl.texSubImage3D(a, 0, 0, 0, layer, h, h, 1, gl.RED, gl.FLOAT, tile.heights);
    state.bindTexture(a, this.surface.sourceTexture as WebGLTexture);
    gl.texSubImage3D(a, 0, 0, 0, layer, CELLS, CELLS, 1, gl.RGBA, gl.UNSIGNED_BYTE, tile.surface);
    state.bindTexture(a, this.kinds.sourceTexture as WebGLTexture);
    const k = KINDS_SIDE;
    gl.texSubImage3D(a, 0, 0, 0, layer, k, k, 1, gl.RGBA, gl.UNSIGNED_BYTE, tile.kinds);
    state.bindTexture(a, this.picture.sourceTexture as WebGLTexture);
    tile.levels.forEach((data, level) => {
      const s = PICTURE >> level;
      if (this.packed) {
        gl.compressedTexSubImage3D(a, level, 0, 0, layer, s, s, 1, this.format, data);
      } else {
        gl.texSubImage3D(a, level, 0, 0, layer, s, s, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
      }
    });
    return layer;
  }

  dispose(): void {
    for (const t of [this.heights, this.surface, this.picture, this.kinds]) {
      this.gl.deleteTexture(t.sourceTexture as WebGLTexture);
    }
  }
}
