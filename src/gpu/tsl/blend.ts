// Premultiplied blend modes, chosen at run time by an index: editing a layer's blend mode or
// opacity is a uniform write, never a recompile.
import { Fn, max, select } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { BLEND_MODES, type BlendMode } from '../../layers/types.ts';

// A real shader function: a select's branches regenerate their inputs, so inlined blends would
// grow the stack composite exponentially with the layer count (5 MB of WGSL for 4 layers).
const blendFn = Fn(
  ([acc, src, mode]: [Node<'vec3'>, Node<'vec4'>, Node<'int'>]) => {
    const color = src.rgb;
    const clear = src.a.saturate().oneMinus();
    const results: Readonly<Record<BlendMode, Node<'vec3'>>> = {
      normal: acc.mul(clear).add(color),
      add: acc.add(color),
      screen: acc.add(color.mul(max(acc.oneMinus(), 0))),
      multiply: acc.mul(color.add(clear)),
      lighten: max(acc, color.add(acc.mul(clear))),
    };
    // Unknown indices fall back to 'normal' (the fold starts from it).
    return BLEND_MODES.reduce<Node<'vec3'>>(
      (out, name, index) => select(mode.equal(index), results[name], out),
      results.normal,
    );
  },
  { acc: 'vec3', src: 'vec4', mode: 'int', return: 'vec3' },
);

/**
 * Composites `src` (linear HDR, premultiplied alpha, opacity already applied) over `acc` (linear
 * HDR, opaque). `mode` indexes BLEND_MODES.
 */
export function blendLayer(acc: Node<'vec3'>, src: Node<'vec4'>, mode: Node<'int'>): Node<'vec3'> {
  return blendFn(acc, src, mode);
}
