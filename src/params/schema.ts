// Schema helpers: everything about a param set is derived from its declaration (DRY).
import type {
  ModulatableParam,
  Modulation,
  ParamDef,
  ParamSchema,
  ParamState,
  ParamValue,
  ValuesOf,
} from './types.ts';

/** Identity helper that keeps the literal types of a schema (so ValuesOf<typeof S> is precise). */
export function defineSchema<const S extends ParamSchema>(schema: S): S {
  return schema;
}

/** Select options from an `as const` id list, keeping the literal value type. */
export function selectOptions<const T extends string>(
  ids: readonly T[],
  labels: Readonly<Record<T, string>>,
): readonly { value: T; label: string }[] {
  return ids.map((value) => ({ value, label: labels[value] }));
}

/** Structural params (counts, segments) rebuild the layer instead of feeding a uniform. */
function isRebuild(def: ParamDef): boolean {
  return 'rebuild' in def && def.rebuild === true;
}

/** Numbers and rates take an audio modulation, unless structural. */
export function isModulatable(def: ParamDef): def is ModulatableParam {
  return (def.kind === 'number' || def.kind === 'rate') && !isRebuild(def);
}

export function defaultValues<S extends ParamSchema>(schema: S): ValuesOf<S> {
  const values: Record<string, ParamValue> = {};
  for (const [key, def] of Object.entries(schema)) values[key] = def.default;
  // Each key holds its own def's default: the cast lives here once, not at every caller.
  return values as ValuesOf<S>;
}

/** Default values plus the curated modulations (copied: states never alias the schema). */
export function defaultState(schema: ParamSchema): ParamState {
  const mods: Record<string, Modulation> = {};
  for (const [key, def] of Object.entries(schema)) {
    if (isModulatable(def) && def.mod) mods[key] = { ...def.mod };
  }
  return { values: defaultValues(schema), mods };
}

/** Stable JSON of the structural values: equal keys mean the layer needs no rebuild. */
export function structuralKey(
  schema: ParamSchema,
  values: Readonly<Record<string, ParamValue>>,
): string {
  const keys = Object.entries(schema)
    .filter(([, def]) => isRebuild(def))
    .map(([key]) => key)
    .sort();
  const structural: Record<string, ParamValue | undefined> = {};
  for (const key of keys) structural[key] = values[key];
  return JSON.stringify(structural);
}

/** Params that live in a GPU uniform (every non-structural one), in declaration order. */
export function uniformKeys(schema: ParamSchema): string[] {
  return Object.entries(schema)
    .filter(([, def]) => !isRebuild(def))
    .map(([key]) => key);
}
