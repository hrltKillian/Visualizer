// PURE catalog of every layer variant (imports *.params.ts only, never three).
import type { ParamSchema } from '../params/types.ts';
import { COMMON_LAYER_PARAMS } from './common.params.ts';
import type { LayerMeta, VariantId } from './types.ts';

/** Every variant, in UI order. Variants are added here (one import + one entry each). */
export const LAYER_CATALOG: readonly LayerMeta[] = [];

const BY_ID: ReadonlyMap<string, LayerMeta> = new Map(LAYER_CATALOG.map((meta) => [meta.id, meta]));

export function getLayerMeta(id: string): LayerMeta | undefined {
  return BY_ID.get(id);
}

export function isVariantId(id: string): id is VariantId {
  return BY_ID.has(id);
}

/** Common params (with the variant's default blend) followed by the variant's own params. */
export function fullSchema(meta: LayerMeta): ParamSchema {
  return {
    ...COMMON_LAYER_PARAMS,
    blend: { ...COMMON_LAYER_PARAMS.blend, default: meta.render.defaultBlend },
    ...meta.params,
  };
}
