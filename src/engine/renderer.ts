// The one WebGPURenderer setup (WebGL2 fallback is automatic, or forced with ?webgl).
import { AgXToneMapping, HalfFloatType, WebGPURenderer } from 'three/webgpu';
import type { Backend } from './types.ts';

export interface RendererOptions {
  forceWebGL?: boolean;
}

/**
 * Renders into `canvas`. alpha: true makes targets clear to alpha 0 (layer passes stay
 * premultiplied over transparent black instead of opaque black). Pass precision comes from
 * outputBufferType: the `type` option of pass() is ignored in r187.
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  { forceWebGL = false }: RendererOptions = {},
): Promise<WebGPURenderer> {
  const renderer = new WebGPURenderer({
    canvas,
    alpha: true,
    antialias: false,
    forceWebGL,
    outputBufferType: HalfFloatType,
  });
  await renderer.init();
  renderer.toneMapping = AgXToneMapping;
  return renderer;
}

export function backendOf(renderer: WebGPURenderer): Backend {
  return 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';
}
