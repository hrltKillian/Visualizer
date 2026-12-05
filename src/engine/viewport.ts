// Canvas sizing: follows the host element (live) or a fixed export size (locked, letterboxed).
import type { WebGPURenderer } from 'three/webgpu';
import { Vector2 } from 'three/webgpu';
import { effectivePixelRatio } from './quality.ts';
import type { QualityProfile } from './types.ts';

export interface ViewportOptions {
  /** Observed element (#stage); the canvas fills it. */
  host: HTMLElement;
  /** Read on every apply: the renderer and its canvas are recreated on device loss. */
  renderer(): WebGPURenderer;
  profile(): QualityProfile;
  /** New drawing-buffer size, in pixels. */
  onResize(width: number, height: number): void;
}

export interface Viewport {
  /** Re-applies the current size (quality level changed, renderer recreated). */
  refresh(): void;
  /**
   * Export: renders exactly width × height pixels at pixel ratio 1, letterboxed in the host, and
   * ignores host resizes until the returned unlock is called.
   */
  lock(width: number, height: number): () => void;
  dispose(): void;
}

export function createViewport(options: ViewportOptions): Viewport {
  const { host } = options;
  const drawingSize = new Vector2();
  let cssWidth = host.clientWidth;
  let cssHeight = host.clientHeight;
  let locked: { width: number; height: number } | null = null;
  let frameRequest = 0;

  function apply(): void {
    frameRequest = 0;
    const renderer = options.renderer();
    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    if (locked) {
      renderer.setPixelRatio(1);
      renderer.setSize(locked.width, locked.height, false);
    } else {
      if (cssWidth === 0 || cssHeight === 0) return;
      const ratio = effectivePixelRatio(devicePixelRatio, cssWidth, cssHeight, options.profile());
      renderer.setPixelRatio(ratio);
      renderer.setSize(cssWidth, cssHeight, false);
    }
    // Letterbox only while locked: the drawing buffer then has the export's aspect.
    canvas.style.objectFit = locked ? 'contain' : '';
    renderer.getDrawingBufferSize(drawingSize);
    options.onResize(drawingSize.x, drawingSize.y);
  }

  // Many resize notifications per frame (dragging, fullscreen) coalesce into one apply.
  function schedule(): void {
    if (frameRequest === 0) frameRequest = requestAnimationFrame(apply);
  }

  const observer = new ResizeObserver((entries) => {
    const entry = entries.at(-1);
    if (!entry) return;
    cssWidth = entry.contentRect.width;
    cssHeight = entry.contentRect.height;
    if (!locked) schedule();
  });
  observer.observe(host);
  // Sized at once: stacks prepared before the first frame are built at the real size.
  apply();

  return {
    refresh: apply,
    lock(width, height) {
      const lock = { width, height };
      locked = lock;
      apply();
      return () => {
        // A stale unlock (a newer lock replaced this one) must not release the newer lock.
        if (locked !== lock) return;
        locked = null;
        apply();
      };
    },
    dispose() {
      observer.disconnect();
      if (frameRequest !== 0) cancelAnimationFrame(frameRequest);
    },
  };
}
