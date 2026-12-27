import type * as THREE from 'three';

/**
 * Lets go of the pixels in the page's memory as soon as the graphics chip has its copy. Only for
 * textures that never change again.
 */
export function forgetPixels<T extends THREE.Texture>(texture: T): T {
  texture.onUpdate = () => {
    texture.onUpdate = null;
    const image = texture.image as { data?: unknown } | ImageBitmap | null;
    if (image instanceof ImageBitmap) image.close();
    else if (image?.data) image.data = null;
    if (texture.mipmaps) texture.mipmaps.length = 0;
  };
  return texture;
}
