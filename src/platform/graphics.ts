let weak: boolean | null = null;

/**
 * Whether the browser draws with the processor, because there is no graphics card or it may not use it.
 * Moving pictures then take all of its time, and the page would not answer any more.
 */
export function drawsSlowly(): boolean {
  if (weak !== null) return weak;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return (weak = true);
  const names = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(names ? names.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return (weak = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name));
}
