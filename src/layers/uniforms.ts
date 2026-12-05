// A layer's param uniforms by key. A missing key is a programming error (a typo, or a rebuild
// param, which has no uniform): failing in create() beats a silently constant shader input.
import type { UniformNode } from 'three/webgpu';
import type { LayerContext } from './types.ts';

export function param(u: LayerContext['u'], key: string): UniformNode<'float'> {
  const node = u[key];
  if (!node) throw new Error(`Layer param '${key}' has no uniform (unknown or rebuild param)`);
  return node;
}
