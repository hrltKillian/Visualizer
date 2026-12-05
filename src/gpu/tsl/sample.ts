// Texture reads: layer passes back at output resolution, texel-exact sizes.
import { floor, int, max, textureSize, uv, vec2 } from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';

/** Below this resolution scale a pass is upsampled with Catmull-Rom instead of bilinear. */
export const BICUBIC_BELOW = 0.8;

/** Level-0 size of `texture` in texels (typed here once: @types/three leaves textureSize untyped). */
export function textureSize2D(texture: TextureNode): Node<'uvec2'> {
  return textureSize(texture, int(0)) as unknown as Node<'uvec2'>;
}

/**
 * Samples a layer pass (premultiplied RGBA) at `coord` (0..1). `scale` is the pass resolution
 * scale, known when the graph is built: bilinear (1 tap) at ≥ 0.8, sharper Catmull-Rom (9 taps)
 * below, where bilinear upsampling would look soft.
 */
export function sampleLayer(
  texture: TextureNode,
  scale: number,
  coord: Node<'vec2'> = uv(),
): Node<'vec4'> {
  return scale >= BICUBIC_BELOW ? texture.sample(coord) : catmullRom(texture, coord);
}

/**
 * Catmull-Rom with 9 bilinear taps (the 16-tap kernel's middle taps merged, Jimenez/MJP). Negative
 * lobes can ring below 0, so the result is clamped (premultiplied colour stays valid).
 */
function catmullRom(texture: TextureNode, coord: Node<'vec2'>): Node<'vec4'> {
  const size = vec2(textureSize2D(texture));
  const position = coord.mul(size);
  const center = floor(position.sub(0.5)).add(0.5);
  const f = position.sub(center);
  const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5));
  const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1);
  const w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5));
  const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5));
  const w12 = w1.add(w2);
  const taps = [
    { at: center.sub(1).div(size), weight: w0 },
    { at: center.add(w2.div(w12)).div(size), weight: w12 },
    { at: center.add(2).div(size), weight: w3 },
  ];
  const terms = taps.flatMap((row) =>
    taps.map((column) =>
      texture.sample(vec2(column.at.x, row.at.y)).mul(column.weight.x.mul(row.weight.y)),
    ),
  );
  return max(
    terms.reduce((sum, term) => sum.add(term)),
    0,
  );
}
