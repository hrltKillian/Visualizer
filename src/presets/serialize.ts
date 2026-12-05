// The ONE preset serializer (rule 7): parse = sanitize(migrate(json)), for autosave, library,
// files and share links alike.
import { migrate } from './migrate.ts';
import { DEFAULT_DEPS, isRecord, type PresetDeps, sanitizePreset } from './sanitize.ts';
import {
  type ParsePresetResult,
  PRESET_BUNDLE_FORMAT,
  PRESET_FORMAT,
  type Preset,
} from './types.ts';

export type ParsePresetBundleResult =
  | { ok: true; presets: Preset[] }
  | { ok: false; error: 'newer' | 'invalid' };

const INVALID = { ok: false, error: 'invalid' } as const;
const NEWER = { ok: false, error: 'newer' } as const;

/** JSON text is decoded; anything else is taken as already-decoded JSON (e.g. from storage). */
function decode(input: unknown): unknown {
  if (typeof input !== 'string') return input;
  try {
    return JSON.parse(input);
  } catch {
    return undefined;
  }
}

/** `input`: JSON text or decoded JSON. Never throws. */
export function parsePreset(input: unknown, deps: PresetDeps = DEFAULT_DEPS): ParsePresetResult {
  return parseDecoded(decode(input), deps);
}

function parseDecoded(raw: unknown, deps: PresetDeps): ParsePresetResult {
  // The format tag is the one hard requirement: without it this is not a preset at all.
  if (!isRecord(raw) || raw.format !== PRESET_FORMAT) return INVALID;
  const migrated = migrate(raw);
  return migrated.ok ? { ok: true, preset: sanitizePreset(migrated.value, deps) } : migrated;
}

export function presetToJson(preset: Preset): string {
  return JSON.stringify(preset, null, 2);
}

/**
 * Bad entries are skipped. When none survives, 'newer' if any entry came from a newer version
 * (the actionable reason), else 'invalid'. An empty bundle is valid.
 */
export function parsePresetBundle(
  input: unknown,
  deps: PresetDeps = DEFAULT_DEPS,
): ParsePresetBundleResult {
  const raw = decode(input);
  if (!isRecord(raw) || raw.format !== PRESET_BUNDLE_FORMAT || !Array.isArray(raw.presets)) {
    return INVALID;
  }
  const results = raw.presets.map((entry: unknown) => parseDecoded(entry, deps));
  const presets = results.flatMap((result) => (result.ok ? [result.preset] : []));
  if (presets.length > 0 || results.length === 0) return { ok: true, presets };
  return results.some((result) => !result.ok && result.error === 'newer') ? NEWER : INVALID;
}

export function bundleToJson(presets: readonly Preset[]): string {
  return JSON.stringify({ format: PRESET_BUNDLE_FORMAT, presets }, null, 2);
}
