// Schema → GPU uniforms: one float uniform per non-structural param, written from its ParamSet.
import { uniform } from 'three/tsl';
import type { UniformNode } from 'three/webgpu';
import { uniformKeys } from '../params/schema.ts';
import type { ParamSchema, ParamSet } from '../params/types.ts';

export interface ParamUniforms {
  /**
   * One float uniform per uniformKeys(schema) entry: number → value, rate → integrated phase,
   * select → option index, toggle → 0/1 (exact small integers in a float).
   */
  readonly nodes: Readonly<Record<string, UniformNode<'float'>>>;
  /** Copies the last evaluate() of `params` into the uniforms. Allocation-free. */
  write(params: ParamSet): void;
}

export function createParamUniforms(schema: ParamSchema): ParamUniforms {
  const slots = uniformKeys(schema).map((key) => ({ key, node: uniform(0) }));
  return {
    nodes: Object.fromEntries(slots.map(({ key, node }) => [key, node])),
    write(params) {
      // Indexed loop: for-of allocates an iterator until the JIT optimises it away.
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i] as (typeof slots)[number];
        slot.node.value = params.get(slot.key);
      }
    },
  };
}
