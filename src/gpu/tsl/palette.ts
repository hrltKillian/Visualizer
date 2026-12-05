// The shared palette as a TSL read: one 256×1 LUT (OKLab-interpolated, dark → bright) per frame.
import { abs, fract, vec2 } from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';

/** Entries in the palette LUT. */
export const PALETTE_LUT_SIZE = 256;

/**
 * Palette colour (linear RGB) at gradient position `t` (0 = darkest stop, 1 = brightest).
 * `spread` stretches the gradient (palette lengths per unit of t) and `phase` slides along the
 * palette (shift + drift + the layer's own shift). The LUT is read mirrored (0 → 1 → 0 every 2
 * units), so any phase or spread stays continuous: no seam where the palette wraps.
 */
export function paletteLookup(
  lut: TextureNode,
  t: Node<'float'>,
  phase: Node<'float'>,
  spread: Node<'float'>,
): Node<'vec3'> {
  const position = t.mul(spread).add(phase);
  const mirrored = abs(fract(position.mul(0.5)).mul(2).sub(1)).oneMinus();
  // Texel centres only: the ends of the LUT are exact and clamping never blends in the border.
  const u = mirrored
    .mul(PALETTE_LUT_SIZE - 1)
    .add(0.5)
    .div(PALETTE_LUT_SIZE);
  return lut.sample(vec2(u, 0.5)).rgb;
}
