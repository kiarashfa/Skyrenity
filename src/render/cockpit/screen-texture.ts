import * as THREE from 'three';

type Pen = OffscreenCanvasRenderingContext2D;

/** The present picture of a small canvas as plain pixels. */
function pixelsOf(pen: Pen) {
  const { width, height } = pen.canvas;
  return { data: pen.getImageData(0, 0, width, height).data, width, height };
}

/**
 * A picture for the graphics chip, made from a canvas that the processor draws. The canvas itself is never
 * handed over: the browser would wait each time until the chip has finished its work, 30 ms at night.
 */
export function pictureOf(pen: Pen, flipY: boolean): THREE.DataTexture {
  const { data, width, height } = pixelsOf(pen);
  const t = new THREE.DataTexture(data, width, height);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = flipY;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** A screen in the cabin that is drawn again and again; it is also seen from farther away. */
export function screenOf(pen: Pen, anisotropy: number): THREE.DataTexture {
  const t = pictureOf(pen, true);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  return t;
}

export function redraw(t: THREE.DataTexture, pen: Pen): void {
  t.image = pixelsOf(pen);
  t.needsUpdate = true;
}
