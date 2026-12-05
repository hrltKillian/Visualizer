// Catalog integrity: every variant is registered and declares well-formed params.
import { describe, expect, it } from 'vitest';
import { isFeatureId } from '../features/sources.ts';
import { isModulatable } from '../params/schema.ts';
import type { ParamDef } from '../params/types.ts';
import { LAYER_CATALOG } from './catalog.ts';
import { COMMON_LAYER_PARAMS } from './common.params.ts';
import { LAYER_REGISTRY } from './registry.ts';

/** What is wrong with a variant param declaration, or null. */
function paramProblem(def: ParamDef): string | null {
  if (
    (def.kind === 'number' || def.kind === 'rate') &&
    !(def.min <= def.default && def.default <= def.max)
  ) {
    return `default ${def.default} outside [${def.min}, ${def.max}]`;
  }
  if (def.kind === 'select' && !def.options.some((option) => option.value === def.default)) {
    return `default '${def.default}' is not an option`;
  }
  if ('mod' in def && def.mod) {
    if (!isModulatable(def)) return 'default modulation on a param that is never modulated';
    if (def.mod.source !== 'none' && !isFeatureId(def.mod.source)) {
      return `unknown modulation source '${def.mod.source}'`;
    }
  }
  return null;
}

describe('LAYER_CATALOG', () => {
  it('the registry implements exactly the catalog, with the same meta objects', () => {
    const ids = LAYER_CATALOG.map((meta) => meta.id);
    expect(new Set(ids).size, 'Duplicate variant ids in LAYER_CATALOG').toBe(ids.length);
    expect([...LAYER_REGISTRY.keys()].sort()).toEqual([...ids].sort());
    for (const meta of LAYER_CATALOG) expect(LAYER_REGISTRY.get(meta.id)?.meta).toBe(meta);
  });

  it('every variant meta is well-formed', () => {
    const offenses = LAYER_CATALOG.flatMap((meta) => [
      ...(meta.id.startsWith(`${meta.type}.`)
        ? []
        : [`${meta.id}: id prefix is not '${meta.type}'`]),
      ...Object.entries(meta.params).flatMap(([key, def]) => {
        const problem = paramProblem(def);
        return [
          ...(key in COMMON_LAYER_PARAMS
            ? [`${meta.id}.${key}: shadows a common layer param`]
            : []),
          ...(problem ? [`${meta.id}.${key}: ${problem}`] : []),
        ];
      }),
    ]);
    expect(offenses, 'Fix the variant *.params.ts declarations').toEqual([]);
  });
});
