// The one composition mechanism: layer passes blended per stack, then a permanent 2-slot crossfade.
import { mix, smoothstep, texture, uniform, vec4 } from 'three/tsl';
import type { Node, Texture, TextureNode } from 'three/webgpu';
import { blendLayer } from '../gpu/tsl/blend.ts';
import { sampleLayer } from '../gpu/tsl/sample.ts';

export interface CompositeLayer {
  /** The layer's pass output (linear HDR, premultiplied). */
  texture: TextureNode;
  /** The pass resolution scale: picks bilinear or bicubic upsampling. */
  scale: number;
  /** 0..1 */
  opacity: Node<'float'>;
  /** BLEND_MODES index, held as a whole number in a float uniform. */
  blend: Node<'float'>;
}

/**
 * One stack, bottom → top, over the palette background: opaque linear HDR. Opacity and blend mode
 * are uniforms, so editing them never recompiles.
 */
export function compositeStack(
  layers: readonly CompositeLayer[],
  background: Node<'vec3'>,
): Node<'vec4'> {
  const color = layers.reduce(
    (acc, layer) =>
      blendLayer(
        acc,
        sampleLayer(layer.texture, layer.scale).mul(layer.opacity),
        layer.blend.toInt(),
      ),
    background,
  );
  return vec4(color, 1);
}

export interface Crossfade {
  /** The post chain's input, built once: preset switches never rebuild the output graph. */
  readonly output: Node<'vec4'>;
  /** Shows `a` blended towards `b` by `amount` (0..1, eased on the GPU). */
  set(a: Texture, b: Texture, amount: number): void;
}

/** Two texture slots (initially `empty`) mixed by a uniform: slots are re-pointed, never rebuilt. */
export function createCrossfade(empty: Texture): Crossfade {
  const slotA = texture(empty);
  const slotB = texture(empty);
  const amountNode = uniform(0);
  return {
    output: mix(slotA, slotB, smoothstep(0, 1, amountNode)),
    set(a, b, amount) {
      slotA.value = a;
      slotB.value = b;
      amountNode.value = amount;
    },
  };
}
