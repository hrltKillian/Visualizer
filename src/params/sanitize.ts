// Total validation of untrusted param data (storage, files, share links): never throws.
import { clamp } from '../core/math.ts';
import { isFeatureId } from '../features/sources.ts';
import { defaultState, isModulatable } from './schema.ts';
import type {
  Modulation,
  ParamDef,
  ParamSchema,
  ParamState,
  ParamValue,
  ValuesOf,
} from './types.ts';

type UnknownRecord = Readonly<Record<string, unknown>>;

function asRecord(raw: unknown): UnknownRecord {
  return typeof raw === 'object' && raw !== null ? (raw as UnknownRecord) : {};
}

function isFiniteNumber(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isFinite(raw);
}

/** Numbers are clamped but not snapped: step is a UI hint, not a constraint. */
function sanitizeValue(def: ParamDef, raw: unknown): ParamValue {
  switch (def.kind) {
    case 'number':
    case 'rate':
      return isFiniteNumber(raw) ? clamp(raw, def.min, def.max) : def.default;
    case 'select':
      return typeof raw === 'string' && def.options.some((option) => option.value === raw)
        ? raw
        : def.default;
    case 'toggle':
      return typeof raw === 'boolean' ? raw : def.default;
  }
}

/** Every schema key gets a valid value; unknown keys are dropped. */
export function sanitizeValues<S extends ParamSchema>(schema: S, raw: unknown): ValuesOf<S> {
  const input = asRecord(raw);
  const values: Record<string, ParamValue> = {};
  for (const [key, def] of Object.entries(schema)) values[key] = sanitizeValue(def, input[key]);
  // Each key was validated against its own def: the cast lives here once.
  return values as ValuesOf<S>;
}

/** undefined when malformed (not an object, or no string source): the caller keeps the default. */
function sanitizeMod(raw: unknown): Modulation | undefined {
  const input = asRecord(raw);
  if (typeof input.source !== 'string') return undefined;
  // A source removed or misspelled stops modulating instead of rejecting the whole state.
  const source = isFeatureId(input.source) ? input.source : 'none';
  const amount = isFiniteNumber(input.amount) ? clamp(input.amount, -1, 1) : 0;
  return { source, amount };
}

export function sanitizeState(schema: ParamSchema, raw: unknown): ParamState {
  const input = asRecord(raw);
  const rawMods = asRecord(input.mods);
  const { mods } = defaultState(schema);
  for (const [key, def] of Object.entries(schema)) {
    const mod = isModulatable(def) ? sanitizeMod(rawMods[key]) : undefined;
    if (mod) mods[key] = mod;
  }
  return { values: sanitizeValues(schema, input.values), mods };
}
