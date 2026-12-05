// Screen-space units. Sizes are authored against a 1080 px short side and every frame is framed by
// its short side, so 16:9, 9:16 and 1:1 (and a 720p or a 2160p export) look the same.
import { min, uv } from 'three/tsl';
import type { Node } from 'three/webgpu';

/** The short side, in pixels, that authored sizes refer to. */
export const REFERENCE_SHORT_SIDE = 1080;

/** Short side of `resolution` (pixels). */
export function shortSide(resolution: Node<'vec2'>): Node<'float'> {
  return min(resolution.x, resolution.y);
}

/** `n` reference pixels (authored for a 1080 px short side) → pixels at `resolution`. */
export function px(resolution: Node<'vec2'>, n: Node<'float'> | number): Node<'float'> {
  return shortSide(resolution).mul(n).div(REFERENCE_SHORT_SIDE);
}

/**
 * Size of one output pixel in centeredUV units (2 / short side): the width of an anti-aliasing
 * smoothstep. In these units one reference pixel is always 2 / 1080.
 */
export function pixelSize(resolution: Node<'vec2'>): Node<'float'> {
  return shortSide(resolution).reciprocal().mul(2);
}

/**
 * Fullscreen uv (0..1) → aspect-safe centred coordinates: origin at the centre, y up, the short
 * side spans [−1, 1] and the long side a little more.
 */
export function centeredUV(resolution: Node<'vec2'>, coord: Node<'vec2'> = uv()): Node<'vec2'> {
  return coord.mul(2).sub(1).mul(resolution).div(shortSide(resolution));
}

/** Short-side units (as centeredUV) → NDC: places 2D geometry from a positionNode/vertexNode. */
export function toNdc(resolution: Node<'vec2'>, p: Node<'vec2'>): Node<'vec2'> {
  return p.mul(shortSide(resolution)).div(resolution);
}
